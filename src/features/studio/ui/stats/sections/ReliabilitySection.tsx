"use client";
// Секция #reliability: воронка статусов, строго раздельные ошибки Pipeline vs Validation по ErrorCode,
// лента последних 10 сбоев (с переходом в /dev для dev-роли), радар моделей и пост-обработка (Regeneration + Punctuation).
import Link from "next/link";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { ERROR_CATALOG } from "@/shared/lib/error-codes";
import { formatInt, formatMs, formatPct, formatScore } from "../../../lib/format";
import type {
  ErrorStreamSummary,
  StatsModelRadarData,
  StatsReliabilityData,
} from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { ErrorCodesBarChart } from "../charts/ErrorCodesBarChart";
import { CHART_COLORS } from "../charts/chart-theme";
import { ModelRadarSection } from "./ModelRadarSection";

function ErrorStreamCard({
  title,
  subtitle,
  stream,
}: {
  title: string;
  subtitle: string;
  stream: ErrorStreamSummary;
}) {
  return (
    <StudioCard className="flex h-full flex-col">
      <StudioCardHeader
        title={title}
        subtitle={subtitle}
        right={
          <div className="flex items-center gap-1.5 text-[11px] tabular-nums">
            <span className="rounded-full bg-error-soft px-2 py-0.5 font-semibold text-error">
              fatal {stream.fatal}
            </span>
            <span className="rounded-full bg-warning-soft px-2 py-0.5 font-semibold text-warning">
              retry {stream.nonFatal}
            </span>
          </div>
        }
      />

      <div className="flex-1 space-y-4 p-4">
        <ErrorCodesBarChart items={stream.byCode} />

        {stream.byStep.length > 0 ? (
          <div className="border-t border-line pt-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3">
              Шаг × Код ошибки
            </p>
            <ul className="space-y-2">
              {stream.byStep.slice(0, 6).map((row) => (
                <li
                  key={row.step}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-medium text-ink">
                    {row.label}{" "}
                    <span className="text-[11px] text-ink-3 tabular-nums">
                      ({row.total}: {row.fatal}F / {row.nonFatal}R)
                    </span>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {row.topCodes.map((c) => (
                      <span
                        key={c.code}
                        title={ERROR_CATALOG[c.code]?.label}
                        className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2 ring-1 ring-line"
                      >
                        {c.code} ×{c.count}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </StudioCard>
  );
}

export function ReliabilitySection({
  reliability,
  modelRadar,
  isDev,
}: {
  reliability: StatsReliabilityData;
  modelRadar: StatsModelRadarData;
  isDev: boolean;
}) {
  const regenModeSlices: DonutSlice[] = [
    {
      id: "surgical",
      label: "Surgical (точечная)",
      value: reliability.regeneration.surgical,
      sharePct: reliability.regeneration.surgicalPct,
      formattedValue: `${reliability.regeneration.surgical}×`,
      color: CHART_COLORS.primary,
    },
    {
      id: "deep",
      label: "Deep (глубокая)",
      value: reliability.regeneration.deep,
      sharePct:
        reliability.regeneration.surgical + reliability.regeneration.deep > 0
          ? Number((100 - reliability.regeneration.surgicalPct).toFixed(1))
          : 0,
      formattedValue: `${reliability.regeneration.deep}×`,
      color: CHART_COLORS.plum,
    },
  ];

  return (
    <section id="reliability" className="scroll-mt-28 space-y-5">
      <SectionTitle
        title="Надёжность, ошибки и радар моделей"
        subtitle="Сбои пайплайна и автономной валидации разделены по ErrorCode."
      />

      {/* Воронка статусов + сводные метрики ретраев */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {reliability.funnel.map((item) => (
          <article
            key={item.id}
            className="rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)]"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
              {item.label}
            </p>
            <p
              className={`mt-1.5 font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums ${
                item.id === "failed" || item.id === "zombie"
                  ? item.count > 0
                    ? "text-error"
                    : "text-ink-3"
                  : "text-ink"
              }`}
            >
              {formatInt(item.count)}
            </p>
          </article>
        ))}

        <article className="rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
            Доля фоллбеков
          </p>
          <p className="mt-1.5 font-sans text-2xl font-semibold leading-none tracking-tight text-ink tabular-nums">
            {formatPct(reliability.fallbackRatePct, 1)}
          </p>
          <p className="mt-1 text-[10px] text-ink-3">по всем шагам</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
            Ср. попыток / шаг
          </p>
          <p className="mt-1.5 font-sans text-2xl font-semibold leading-none tracking-tight text-ink tabular-nums">
            {reliability.avgAttemptsPerStep.toFixed(2).replace(".", ",")}
          </p>
          <p className="mt-1 text-[10px] text-ink-3">идеал = 1,00</p>
        </article>
      </div>

      {/* Раздельные ошибки: Pipeline vs Validation */}
      <div className="grid gap-3 lg:grid-cols-2">
        <ErrorStreamCard
          title="Ошибки пайплайна (PipelineRun)"
          subtitle="7 собственных шагов конвейера + таймауты"
          stream={reliability.pipelineErrors}
        />
        <ErrorStreamCard
          title="Ошибки валидации (ValidationRun)"
          subtitle="Аналитик, 5 ×2-чекеров и синтезатор"
          stream={reliability.validationErrors}
        />
      </div>

      {/* Радар моделей */}
      <ModelRadarSection modelRadar={modelRadar} />

      {/* Пост-обработка: Regeneration + Punctuation */}
      <div className="grid gap-3 lg:grid-cols-2">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Перегенерация (Regeneration)"
            subtitle={`Всего ${reliability.regeneration.total}: выполнено ${reliability.regeneration.done} · пропущено ${reliability.regeneration.skipped} · сбой ${reliability.regeneration.failed}`}
          />
          <div className="flex flex-1 flex-col justify-between gap-4 p-4">
            <DonutBreakdownChart
              slices={regenModeSlices}
              centerLabel="Surgical"
              centerValue={formatPct(reliability.regeneration.surgicalPct, 0)}
              height={175}
              emptyLabel="Перегенераций с выбором режима пока нет"
            />
            <dl className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs tabular-nums">
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Δ анти-маркеров</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.regeneration.avgAntiDelta !== null
                    ? `${reliability.regeneration.avgAntiDelta > 0 ? "+" : ""}${reliability.regeneration.avgAntiDelta.toFixed(1).replace(".", ",")}`
                    : "—"}
                </dd>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Edit Ratio</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.regeneration.avgEditRatioPct !== null
                    ? formatPct(reliability.regeneration.avgEditRatioPct, 1)
                    : "—"}
                </dd>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Полный бандл</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.regeneration.usedFullBundle}×
                </dd>
              </div>
            </dl>
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Пунктуация и орфография (Punctuation)"
            subtitle={`Всего ${reliability.punctuation.total} запусков`}
          />
          <div className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex flex-1 flex-col justify-center gap-3">
              <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                <div className="rounded-xl border border-line bg-success-soft/50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-success">
                    Clean (без правок)
                  </p>
                  <p className="mt-1 font-sans text-2xl font-semibold tracking-tight text-ink">
                    {reliability.punctuation.clean}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-primary-soft/60 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-primary">
                    Done (исправлено)
                  </p>
                  <p className="mt-1 font-sans text-2xl font-semibold tracking-tight text-ink">
                    {reliability.punctuation.done}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-error-soft/60 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-error">
                    Failed
                  </p>
                  <p className="mt-1 font-sans text-2xl font-semibold tracking-tight text-ink">
                    {reliability.punctuation.failed}
                  </p>
                </div>
              </div>

              {reliability.punctuation.total > 0 ? (() => {
                const total = reliability.punctuation.total;
                const cleanPct = (reliability.punctuation.clean / total) * 100;
                const donePct = (reliability.punctuation.done / total) * 100;
                const failedPct = (reliability.punctuation.failed / total) * 100;
                return (
                  <div className="space-y-1.5 rounded-xl bg-surface-2/45 px-3 py-2.5 text-[11px] tabular-nums">
                    <div className="flex items-center justify-between gap-2 text-ink-2">
                      <span>Распределение исходов</span>
                      <span className="font-semibold text-ink">
                        {formatPct(cleanPct, 0)} без правок
                        {donePct > 0 ? ` · ${formatPct(donePct, 0)} правки` : ""}
                        {failedPct > 0 ? ` · ${formatPct(failedPct, 0)} сбой` : ""}
                      </span>
                    </div>
                    <div className="flex h-2 overflow-hidden rounded-full bg-surface">
                      {cleanPct > 0 ? (
                        <div className="h-full bg-success transition-all" style={{ width: `${cleanPct}%` }} />
                      ) : null}
                      {donePct > 0 ? (
                        <div className="h-full bg-primary transition-all" style={{ width: `${donePct}%` }} />
                      ) : null}
                      {failedPct > 0 ? (
                        <div className="h-full bg-error transition-all" style={{ width: `${failedPct}%` }} />
                      ) : null}
                    </div>
                  </div>
                );
              })() : null}
            </div>

            <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs tabular-nums">
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Средний score</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.punctuation.avgScore !== null
                    ? formatScore(reliability.punctuation.avgScore)
                    : "—"}
                </dd>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Ср. ошибок</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.punctuation.avgErrorCount !== null
                    ? reliability.punctuation.avgErrorCount.toFixed(1).replace(".", ",")
                    : "—"}
                </dd>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-[10px] uppercase tracking-[0.1em] text-ink-3">Ср. скорость</dt>
                <dd className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {reliability.punctuation.avgDurationMs !== null
                    ? formatMs(reliability.punctuation.avgDurationMs)
                    : "—"}
                </dd>
              </div>
            </dl>
          </div>
        </StudioCard>
      </div>

      {/* Лента последних 10 сбоев */}
      <StudioCard>
        <StudioCardHeader
          title="Последние 10 ошибок"
          subtitle="События из PipelineRun и ValidationRun за выбранный срез"
        />
        {reliability.recentErrors.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-ink-3">
            В выбранном срезе ошибок не зафиксировано
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {reliability.recentErrors.map((err, idx) => {
              const meta = ERROR_CATALOG[err.code];
              return (
                <li
                  key={`${err.runId}-${err.stream}-${err.step}-${idx}`}
                  className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AlertTriangle
                        size={13}
                        className={err.fatal ? "text-error" : "text-warning"}
                        aria-hidden="true"
                      />
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          err.stream === "pipeline"
                            ? "bg-info-soft text-info"
                            : "bg-plum-soft text-plum"
                        }`}
                      >
                        {err.stream === "pipeline" ? "Pipeline" : "Validation"} · {err.step}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          err.fatal
                            ? "bg-error-soft text-error"
                            : "bg-warning-soft text-warning"
                        }`}
                      >
                        {meta?.label ?? err.code}
                      </span>
                      {err.model ? (
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                          {err.model}
                        </span>
                      ) : null}
                    </div>
                    <p className="leading-relaxed text-ink-2">{err.message}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-3 tabular-nums">
                    <span>
                      {err.at
                        ? new Intl.DateTimeFormat("ru-RU", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          }).format(new Date(err.at))
                        : ""}
                    </span>
                    {isDev ? (
                      <Link
                        href={`/dev?runId=${encodeURIComponent(err.runId)}`}
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 font-medium text-ink transition-colors hover:border-primary/50 hover:text-primary"
                      >
                        Dev
                        <ExternalLink size={10} aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </StudioCard>
    </section>
  );
}
