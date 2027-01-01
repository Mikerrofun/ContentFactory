"use client";
// Секция #economics (подробные режимы Cron и Dev):
// KPI-ряд + Donut и ранжированный рейтинг этапов в центах (8 этапов / Validation ×7) +
// плотная структура потерь и переделки (Validation vs Regeneration) + тренд с маркерами ревизий.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  formatCents,
  formatDuration,
  formatInt,
  formatMs,
  formatPct,
  formatUsd,
} from "../../../lib/format";
import type {
  PromptRevisionEventItem,
  StatsEconomicsData,
  StatsMode,
} from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { SpendTrendChart } from "../charts/SpendTrendChart";
import { CHART_COLORS, SERIES_PALETTE } from "../charts/chart-theme";

const SHORT_STAGE_LABELS: Record<string, string> = {
  eval: "Eval · Оценка бандла",
  cleaned: "Cleaner · Чистка",
  drafts: "Drafts · 3 черновика",
  judge: "Judge · Судья",
  validation: "Validation · Валидация",
  regeneration: "Regeneration · Редактура",
  punctuation: "Punctuation · Пунктуация",
  title: "Title · Заголовок",
};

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
        className={`mt-2 font-sans text-[26px] font-semibold leading-none tracking-tight tabular-nums ${accentClass ?? "text-ink"}`}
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
  const stageContentRef = useRef<HTMLDivElement | null>(null);
  const [stageHeight, setStageHeight] = useState<number | "auto">("auto");

  useEffect(() => {
    const el = stageContentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const next = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight);
      if (next > 0) {
        setStageHeight((prev) => (prev === next ? prev : next));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rawSteps =
    stepScope === "pipeline" ? economics.pipelineSteps : economics.validationSubSteps;
  const rankedSteps = [...rawSteps].sort((a, b) => b.cost - a.cost || b.runs - a.runs);
  const activeStepTotal = rankedSteps.reduce((sum, s) => sum + s.cost, 0);

  const stageSlices: DonutSlice[] = rankedSteps.map((s, idx) => ({
    id: s.step,
    label: SHORT_STAGE_LABELS[s.step] ?? s.label,
    value: s.cost,
    sharePct: s.sharePct,
    formattedValue: formatCents(s.cost),
    secondaryValue: formatUsd(s.cost),
    sublabel:
      s.runs > 0
        ? `ср. ${formatCents(s.avgCost)} / прогон · ${s.runs}×`
        : "не запускался",
    color: SERIES_PALETTE[idx % SERIES_PALETTE.length],
  }));

  const lossSlices: DonutSlice[] = [
    {
      id: "goodOnGenerated",
      label: "Полезные (успешные)",
      value: economics.goodOnGeneratedCost,
      sharePct: economics.goodOnGeneratedPct,
      formattedValue: formatCents(economics.goodOnGeneratedCost),
      secondaryValue: formatUsd(economics.goodOnGeneratedCost),
      sublabel: "Принятые вызовы в готовых постах",
      color: CHART_COLORS.primary,
    },
    {
      id: "retryWaste",
      label: "Потери на ретраях",
      value: economics.retryWasteCost,
      sharePct: economics.retryWastePct,
      formattedValue: formatCents(economics.retryWasteCost),
      secondaryValue: formatUsd(economics.retryWasteCost),
      sublabel: "Повторы, гварды и обрезки в успешных",
      color: CHART_COLORS.warning,
    },
    {
      id: "failedRun",
      label: "Сгоревшие прогоны",
      value: economics.failedRunCost,
      sharePct: economics.failedRunPct,
      formattedValue: formatCents(economics.failedRunCost),
      secondaryValue: formatUsd(economics.failedRunCost),
      sublabel: `${economics.failedRuns} упавших прогонов целиком`,
      color: CHART_COLORS.error,
    },
  ];

  const validationSharePct =
    economics.totalCost > 0 ? (economics.validationCost / economics.totalCost) * 100 : 0;
  const regenerationSharePct =
    economics.totalCost > 0 ? (economics.regenerationCost / economics.totalCost) * 100 : 0;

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
        subtitle="Тройная стоимость (good / retry waste / failed), рейтинг этапов в центах и динамика с ревизиями промптов."
      />

      {/* Hero KPI + 4 плитки */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <article className="rounded-2xl bg-primary p-5 text-on-primary shadow-[var(--shadow-card)] sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-on-primary/70">
                Расходы за {periodLabel}
              </p>
              <p className="mt-2.5 font-sans text-4xl font-semibold leading-none tracking-tight tabular-nums sm:text-[48px]">
                {formatUsd(economics.totalCost)}
              </p>
            </div>
            <div className="rounded-xl bg-on-primary/12 px-3 py-2 text-right text-xs tabular-nums">
              <p className="text-[10px] uppercase tracking-[0.1em] text-on-primary/70">
                Good / Wasted
              </p>
              <p className="mt-0.5 font-semibold">
                {formatUsd(economics.goodCost)} / {formatUsd(economics.wastedCost)}
              </p>
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-on-primary/15 pt-4 sm:grid-cols-3">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                Прогонов
              </dt>
              <dd className="mt-1 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums">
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
                  <dd className="mt-1 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums">
                    {economics.weeklyForecastUsd !== null
                      ? formatUsd(economics.weeklyForecastUsd)
                      : "—"}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">×21 прогон</dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Прогноз месяца
                  </dt>
                  <dd className="mt-1 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums">
                    {economics.monthlyForecastUsd !== null
                      ? formatUsd(economics.monthlyForecastUsd)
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
                  <dd className="mt-1 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums">
                    {formatUsd(economics.reworkCost)}
                  </dd>
                  <dd className="mt-1 text-[11px] text-on-primary/70">
                    {formatPct(economics.reworkSharePct, 1)} · {formatCents(economics.reworkCost)}
                  </dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
                    Зомби-прогоны
                  </dt>
                  <dd className="mt-1 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums">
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
            value={economics.avgSuccessCost !== null ? formatUsd(economics.avgSuccessCost) : "—"}
            hint={
              economics.avgSuccessCost !== null
                ? `${formatCents(economics.avgSuccessCost)} · без упавших`
                : "нет готовых постов"
            }
          />
          <KpiTile
            label="Эффективная цена"
            value={economics.effectiveCost !== null ? formatUsd(economics.effectiveCost) : "—"}
            hint={
              economics.effectiveCost !== null
                ? `${formatCents(economics.effectiveCost)} · с учётом потерь`
                : "весь бюджет / готовые"
            }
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

      {/* 2 карточки: рейтинг этапов по центам + плотная структура потерь и переделки */}
      <div className="grid gap-3 lg:grid-cols-2">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Доли расходов по этапам"
            subtitle={
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={stepScope}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16, ease: "easeOut" }}
                  className="inline-block"
                >
                  {stepScope === "pipeline"
                    ? "Рейтинг 8 этапов по убыванию стоимости (¢ и $)"
                    : "Рейтинг 7 подэтапов валидации по убыванию стоимости"}
                </motion.span>
              </AnimatePresence>
            }
            right={
              <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStepScope("pipeline")}
                  className={`relative rounded-md px-2.5 py-1 font-medium transition-colors ${
                    stepScope === "pipeline" ? "text-ink" : "text-ink-3 hover:text-ink"
                  }`}
                >
                  {stepScope === "pipeline" ? (
                    <motion.span
                      layoutId="economics-step-scope-pill"
                      transition={{ type: "spring", stiffness: 520, damping: 36 }}
                      className="absolute inset-0 rounded-md bg-surface shadow-xs"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="relative z-10">8 этапов</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStepScope("validation")}
                  className={`relative rounded-md px-2.5 py-1 font-medium transition-colors ${
                    stepScope === "validation" ? "text-ink" : "text-ink-3 hover:text-ink"
                  }`}
                >
                  {stepScope === "validation" ? (
                    <motion.span
                      layoutId="economics-step-scope-pill"
                      transition={{ type: "spring", stiffness: 520, damping: 36 }}
                      className="absolute inset-0 rounded-md bg-surface shadow-xs"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="relative z-10">Validation ×7</span>
                </button>
              </div>
            }
          />
          <div className="flex flex-1 flex-col justify-center">
            <motion.div
              initial={false}
              animate={{ height: stageHeight }}
              transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden"
            >
              <div ref={stageContentRef} className="p-4">
                <DonutBreakdownChart
                  slices={stageSlices}
                  centerLabel={stepScope === "pipeline" ? "Бюджет" : "Validation"}
                  centerValue={
                    activeStepTotal > 0 && activeStepTotal < 1
                      ? formatCents(activeStepTotal)
                      : formatUsd(activeStepTotal)
                  }
                  customLegend={
                    <div className="relative">
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.ol
                          key={stepScope}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                          className="space-y-1.5"
                        >
                          {rankedSteps.map((step, idx) => {
                            const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
                            const label = SHORT_STAGE_LABELS[step.step] ?? step.label;
                            return (
                              <motion.li
                                key={step.step}
                                initial={{ opacity: 0, x: 8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{
                                  duration: 0.22,
                                  delay: Math.min(idx * 0.025, 0.18),
                                  ease: [0.22, 1, 0.36, 1],
                                }}
                                className="rounded-xl border border-line/70 bg-surface-2/40 px-2.5 py-1.5 transition-colors hover:bg-surface-2/80"
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span className="inline-flex h-4 w-5 shrink-0 items-center justify-center rounded bg-surface font-mono text-[10px] font-semibold text-ink-3 tabular-nums">
                                      #{idx + 1}
                                    </span>
                                    <span
                                      aria-hidden="true"
                                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                                      style={{ backgroundColor: color }}
                                    />
                                    <span className="font-medium leading-snug text-ink">{label}</span>
                                  </div>
                                  <div className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                                    <span className="text-[11px] text-ink-3">
                                      {formatPct(step.sharePct, 1)}
                                    </span>
                                    <span className="font-semibold text-ink">
                                      {formatCents(step.cost)}
                                    </span>
                                    <span className="text-[11px] text-ink-3">
                                      {formatUsd(step.cost)}
                                    </span>
                                  </div>
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-7 text-[10px] text-ink-3 tabular-nums">
                                  {step.runs > 0 ? (
                                    <>
                                      <span>ср. {formatCents(step.avgCost)} / прогон</span>
                                      <span>·</span>
                                      <span>{step.runs}×</span>
                                      {step.avgDurationMs !== null ? (
                                        <>
                                          <span>·</span>
                                          <span>{formatMs(step.avgDurationMs)}</span>
                                        </>
                                      ) : null}
                                      {step.wastedCost > 0 ? (
                                        <span className="rounded-full bg-warning-soft px-1.5 py-0.5 font-semibold text-warning">
                                          потери {formatCents(step.wastedCost)}
                                        </span>
                                      ) : null}
                                    </>
                                  ) : (
                                    <span>не запускался за период</span>
                                  )}
                                </div>
                              </motion.li>
                            );
                          })}
                        </motion.ol>
                      </AnimatePresence>
                    </div>
                  }
                />
              </div>
            </motion.div>
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Структура потерь и переделки"
            subtitle="Разложение бюджета и стоимость переделки на 1 готовый пост"
          />
          <div className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex flex-1 flex-col justify-center">
              <DonutBreakdownChart
                slices={lossSlices}
                centerLabel="Потери"
                centerValue={formatPct(economics.retryWastePct + economics.failedRunPct, 1)}
              />
            </div>

            <div className="mt-auto space-y-3 rounded-xl border border-line bg-surface-2/55 p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold text-ink">Переделка (Rework)</span>
                <span className="font-semibold tabular-nums text-ink">
                  {formatPct(economics.reworkSharePct, 1)}{" "}
                  <span className="font-medium text-ink-2">
                    · {formatCents(economics.reworkCost)} ({formatUsd(economics.reworkCost)})
                  </span>
                </span>
              </div>

              {/* 2-сегментная полоса: Validation + Regeneration */}
              <div className="flex h-2.5 overflow-hidden rounded-full bg-surface">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, validationSharePct)}%` }}
                  transition={{ duration: 0.45, ease: "easeOut" }}
                  className="h-full bg-info"
                  title={`Validation: ${formatCents(economics.validationCost)} (${formatPct(validationSharePct, 1)})`}
                />
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100 - Math.min(100, validationSharePct), regenerationSharePct)}%` }}
                  transition={{ duration: 0.45, ease: "easeOut", delay: 0.05 }}
                  className="h-full bg-plum"
                  title={`Regeneration: ${formatCents(economics.regenerationCost)} (${formatPct(regenerationSharePct, 1)})`}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                <div className="flex items-center justify-between gap-1.5 rounded-lg bg-surface px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <span className="h-2 w-2 rounded-full bg-info" aria-hidden="true" />
                    Validation
                  </span>
                  <span className="font-semibold text-ink">
                    {formatCents(economics.validationCost)}{" "}
                    <span className="font-normal text-ink-3">
                      ({formatPct(validationSharePct, 1)})
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1.5 rounded-lg bg-surface px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <span className="h-2 w-2 rounded-full bg-plum" aria-hidden="true" />
                    Regeneration
                  </span>
                  <span className="font-semibold text-ink">
                    {formatCents(economics.regenerationCost)}{" "}
                    <span className="font-normal text-ink-3">
                      ({formatPct(regenerationSharePct, 1)})
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-[11px] tabular-nums">
                <span className="text-ink-3">На 1 готовый пост:</span>
                {economics.avgSuccessCost !== null && economics.effectiveCost !== null ? (
                  <span className="text-ink-2">
                    чистая{" "}
                    <strong className="font-semibold text-ink">
                      {formatCents(economics.avgSuccessCost)}
                    </strong>{" "}
                    <span className="text-ink-3">({formatUsd(economics.avgSuccessCost)})</span>
                    <span className="mx-1.5 text-ink-3">vs</span>
                    эффективная{" "}
                    <strong className="font-semibold text-primary">
                      {formatCents(economics.effectiveCost)}
                    </strong>{" "}
                    <span className="text-ink-3">({formatUsd(economics.effectiveCost)})</span>
                  </span>
                ) : (
                  <span className="text-ink-3">нет готовых постов</span>
                )}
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
              ? "По неделям · фиолетовый пунктир — даты изменений промптов"
              : "По дням (UTC) · фиолетовый пунктир — даты изменений промптов"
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
