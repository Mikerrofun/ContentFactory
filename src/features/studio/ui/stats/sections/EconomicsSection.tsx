"use client";
// Секция #economics (подробные режимы Cron и Dev):
// KPI-ряд + Donut долей расходов по 8 шагам (с раскрытием 7 подэтапов validation) +
// структура потерь (goodOnGenerated / retryWaste / failedRun + reworkCost) + тренд с маркерами ревизий.
import { useState } from "react";
import { formatDuration, formatInt, formatPct, formatUsd } from "../../../lib/format";
import type {
  PromptRevisionEventItem,
  StatsEconomicsData,
  StatsMode,
} from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { SpendTrendChart } from "../charts/SpendTrendChart";
import { CHART_COLORS } from "../charts/chart-theme";

function KpiTile({
  label,
  value,
  hint,
  accentClass,
}: {
  label: string;
  value: string;
  hint: string;
  accentClass?: string;
}) {
  return (
    <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <p className="text-[10px] font-semibold uppercase leading-snug tracking-[0.13em] text-ink-3">
        {label}
      </p>
      <p
        className={`mt-2 font-display text-[28px] font-semibold leading-none tracking-tight tabular-nums ${accentClass ?? "text-ink"}`}
      >
        {value}
      </p>
      <p className="mt-2 text-[11px] leading-snug text-ink-3">{hint}</p>
    </article>
  );
}

export function EconomicsSection({
  economics,
  mode,
  periodLabel,
  revisionMarkers,
}: {
  economics: StatsEconomicsData;
  mode: StatsMode;
  periodLabel: string;
  revisionMarkers: ReadonlyArray<PromptRevisionEventItem>;
}) {
  const [stepScope, setStepScope] = useState<"pipeline" | "validation">("pipeline");

  const activeSteps =
    stepScope === "pipeline" ? economics.pipelineSteps : economics.validationSubSteps;
  const activeStepTotal = activeSteps.reduce((sum, s) => sum + s.cost, 0);

  const stageSlices: DonutSlice[] = activeSteps.map((s) => ({
    id: s.step,
    label: s.label,
    value: s.cost,
    sharePct: s.sharePct,
    formattedValue: formatUsd(s.cost, 3),
    sublabel:
      s.runs > 0
        ? `ср. ${formatUsd(s.avgCost, 4)} · ${s.runs}×${s.wastedCost > 0 ? ` · потери ${formatUsd(s.wastedCost, 3)}` : ""}`
        : "не запускался",
  }));

  const lossSlices: DonutSlice[] = [
    {
      id: "goodOnGenerated",
      label: "Полезные расходы (успешные)",
      value: economics.goodOnGeneratedCost,
      sharePct: economics.goodOnGeneratedPct,
      formattedValue: formatUsd(economics.goodOnGeneratedCost, 3),
      sublabel: "Чистая стоимость принятых вызовов в готовых постах",
      color: CHART_COLORS.primary,
    },
    {
      id: "retryWaste",
      label: "Потери на ретраях (в успешных)",
      value: economics.retryWasteCost,
      sharePct: economics.retryWastePct,
      formattedValue: formatUsd(economics.retryWasteCost, 3),
      sublabel: "Сгоревшие попытки, отклонённые гварды, обрезки",
      color: CHART_COLORS.warning,
    },
    {
      id: "failedRun",
      label: "Сгоревшие прогоны (failed)",
      value: economics.failedRunCost,
      sharePct: economics.failedRunPct,
      formattedValue: formatUsd(economics.failedRunCost, 3),
      sublabel: `${economics.failedRuns} упавших прогонов целиком`,
      color: CHART_COLORS.error,
    },
  ];

  const avgDurLabel =
    economics.durationMs.avg !== null ? formatDuration(economics.durationMs.avg / 1000) : "—";
  const p50Label =
    economics.durationMs.p50 !== null ? formatDuration(economics.durationMs.p50 / 1000) : "—";
  const p95Label =
    economics.durationMs.p95 !== null ? formatDuration(economics.durationMs.p95 / 1000) : "—";

  return (
    <section id="economics" className="scroll-mt-28 space-y-5">
      <SectionTitle
        title="Экономика и структура потерь"
        subtitle="Тройная стоимость (good / retry waste / failed), доли бюджета по 8 этапам и динамика с маркерами правок промптов."
      />

      {/* Hero KPI + 4 плитки */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <article className="rounded-2xl bg-primary p-5 text-on-primary shadow-[var(--shadow-card)] sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-on-primary/70">
                Расходы за {periodLabel}
              </p>
              <p className="mt-2.5 font-display text-5xl font-semibold italic leading-none tracking-tight tabular-nums sm:text-[56px]">
                {formatUsd(economics.totalCost, 2)}
              </p>
            </div>
            <div className="rounded-xl bg-on-primary/12 px-3 py-2 text-right text-xs tabular-nums">
              <p className="text-[10px] uppercase tracking-[0.1em] text-on-primary/70">
                Good / Wasted
              </p>
              <p className="mt-0.5 font-semibold">
                {formatUsd(economics.goodCost, 2)} / {formatUsd(economics.wastedCost, 2)}
              </p>
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-on-primary/15 pt-4 sm:grid-cols-3">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                Прогонов
              </dt>
              <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums">
                {formatInt(economics.totalRuns)}
              </dd>
              <dd className="mt-1 text-[11px] text-on-primary/70">
                {formatInt(economics.generatedRuns)} готовых · {formatInt(economics.failedRuns)} упало
              </dd>
            </div>

            {mode === "cron" ? (
              <>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Прогноз недели
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums">
                    {economics.weeklyForecastUsd !== null
                      ? formatUsd(economics.weeklyForecastUsd, 2)
                      : "—"}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">×21 прогон</dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Прогноз месяца
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums">
                    {economics.monthlyForecastUsd !== null
                      ? formatUsd(economics.monthlyForecastUsd, 2)
                      : "—"}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">×90 прогонов</dd>
                </div>
              </>
            ) : (
              <>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Переделка (Rework)
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums">
                    {formatUsd(economics.reworkCost, 2)}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">
                    {formatPct(economics.reworkSharePct, 1)} · val + regen
                  </dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Зомби-прогоны
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums">
                    {formatInt(economics.zombieRuns)}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">закрыто zombie-guard</dd>
                </div>
              </>
            )}
          </dl>
        </article>

        <div className="grid grid-cols-2 gap-3">
          <KpiTile
            label="Цена успешного поста"
            value={economics.avgSuccessCost !== null ? formatUsd(economics.avgSuccessCost, 3) : "—"}
            hint="без упавших прогонов"
          />
          <KpiTile
            label="Эффективная цена"
            value={economics.effectiveCost !== null ? formatUsd(economics.effectiveCost, 3) : "—"}
            hint="весь бюджет / готовые посты"
          />
          <KpiTile
            label="Success Rate"
            value={formatPct(economics.successRatePct, 1)}
            hint={`${economics.failedRuns} сбоев из ${economics.totalRuns}`}
            accentClass={economics.successRatePct >= 80 ? "text-success" : "text-warning"}
          />
          <KpiTile
            label="Скорость (avg)"
            value={avgDurLabel}
            hint={`p50 ${p50Label} · p95 ${p95Label}`}
          />
        </div>
      </div>

      {/* 2 Donut-диаграммы: доли расходов по этапам + структура потерь */}
      <div className="grid gap-3 lg:grid-cols-2">
        <StudioCard>
          <StudioCardHeader
            title="Доли расходов по этапам (%)"
            subtitle={
              stepScope === "pipeline"
                ? "Распределение бюджета по 7 шагам пайплайна + валидация"
                : "Детализация 7 подэтапов автономной валидации"
            }
            right={
              <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStepScope("pipeline")}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    stepScope === "pipeline"
                      ? "bg-surface text-ink shadow-xs"
                      : "text-ink-3 hover:text-ink"
                  }`}
                >
                  8 этапов
                </button>
                <button
                  type="button"
                  onClick={() => setStepScope("validation")}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    stepScope === "validation"
                      ? "bg-surface text-ink shadow-xs"
                      : "text-ink-3 hover:text-ink"
                  }`}
                >
                  Validation ×7
                </button>
              </div>
            }
          />
          <div className="p-4">
            <DonutBreakdownChart
              slices={stageSlices}
              centerLabel={stepScope === "pipeline" ? "Бюджет" : "Validation"}
              centerValue={formatUsd(activeStepTotal, 2)}
            />
          </div>
        </StudioCard>

        <StudioCard>
          <StudioCardHeader
            title="Структура потерь и переделки"
            subtitle="Точное разложение бюджета: полезные vs ретраи vs сгоревшие прогоны"
          />
          <div className="space-y-4 p-4">
            <DonutBreakdownChart
              slices={lossSlices}
              centerLabel="Потери"
              centerValue={formatPct(economics.retryWastePct + economics.failedRunPct, 1)}
            />

            <div className="rounded-xl border border-line bg-surface-2/60 p-3">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-ink">
                  Доля переделки (Rework: Validation + Regeneration)
                </span>
                <span className="font-semibold tabular-nums text-ink">
                  {formatPct(economics.reworkSharePct, 1)} · {formatUsd(economics.reworkCost, 3)}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface">
                <div
                  className="h-full rounded-full bg-plum"
                  style={{ width: `${Math.min(100, economics.reworkSharePct)}%` }}
                />
              </div>
            </div>
          </div>
        </StudioCard>
      </div>

      {/* Тренд по дням/неделям с вертикальными маркерами PromptRevision */}
      <StudioCard>
        <StudioCardHeader
          title="Тренд расходов, прогонов и скорости"
          subtitle={
            economics.trendGranularity === "week"
              ? "Группировка по неделям · фиолетовый пунктир — даты изменений промптов"
              : "Группировка по дням (UTC) · фиолетовый пунктир — даты изменений промптов"
          }
        />
        <div className="space-y-3 p-4">
          <SpendTrendChart
            trend={economics.trend}
            revisionMarkers={revisionMarkers}
            granularity={economics.trendGranularity}
          />
          {revisionMarkers.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
              <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-plum">
                Ревизии за период:
              </span>
              {revisionMarkers.slice(0, 8).map((ev) => (
                <span
                  key={ev.id}
                  title={ev.comment ?? `${ev.registry} · ${ev.changeSource}`}
                  className="inline-flex items-center gap-1 rounded-full bg-plum-soft px-2.5 py-0.5 text-[11px] font-medium text-plum"
                >
                  <span>{ev.dateKey.slice(5)}</span>
                  <span className="opacity-70">·</span>
                  <span className="max-w-[140px] truncate">{ev.name}</span>
                  <span>v{ev.version}</span>
                </span>
              ))}
              {revisionMarkers.length > 8 ? (
                <span className="text-[11px] text-ink-3">+{revisionMarkers.length - 8} ещё</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </StudioCard>
    </section>
  );
}
