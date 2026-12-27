"use client";
// Режим «Общий» (кратко): 4 верхних KPI, сравнение контуров Cron / Dev / Calibration
// (Donut долей бюджета + таблица + быстрый переход), компактный тренд и карточка Runway.
import { ArrowUpRight } from "lucide-react";
import { motion } from "motion/react";
import { formatInt, formatPct, formatUsd } from "../../../lib/format";
import {
  PILLAR_SHORT_LABELS,
  type InventorySnapshot,
  type StatsMode,
  type StatsSummaryOverview,
} from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { SpendTrendChart } from "../charts/SpendTrendChart";
import { CHART_COLORS } from "../charts/chart-theme";

const CONTOUR_COLORS: Record<string, string> = {
  cron: CHART_COLORS.primary,
  dev: CHART_COLORS.info,
  calibration: CHART_COLORS.plum,
};

export function SummaryOverviewSection({
  summary,
  inventory,
  periodLabel,
  onSelectMode,
}: {
  summary: StatsSummaryOverview;
  inventory: InventorySnapshot | null;
  periodLabel: string;
  onSelectMode: (mode: StatsMode) => void;
}) {
  const donutSlices: DonutSlice[] = summary.contours.map((c) => ({
    id: c.source,
    label: c.label,
    value: c.totalCost,
    sharePct: c.budgetSharePct,
    formattedValue: formatUsd(c.totalCost),
    sublabel: `${c.runs} прогонов · Success ${formatPct(c.successRatePct, 1)}`,
    color: CONTOUR_COLORS[c.source] ?? CHART_COLORS.primary,
  }));

  return (
    <div className="space-y-7">
      {/* 4 верхних KPI */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl bg-primary p-5 text-on-primary shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-on-primary/70">
            Общие расходы · {periodLabel}
          </p>
          <p className="mt-2.5 font-sans text-4xl font-semibold leading-none tracking-tight tabular-nums">
            {formatUsd(summary.totalCost)}
          </p>
          <p className="mt-2 text-[11px] text-on-primary/70">Все контуры суммарно</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">
            Потери (wasted + failed)
          </p>
          <p className="mt-2.5 font-sans text-3xl font-semibold leading-none tracking-tight text-warning tabular-nums">
            {formatUsd(summary.wastedAndFailedCost)}
          </p>
          <p className="mt-2 text-[11px] text-ink-3">
            {summary.totalCost > 0
              ? `${formatPct((summary.wastedAndFailedCost / summary.totalCost) * 100, 1)} от общего бюджета`
              : "нет потерь"}
          </p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">
            Всего прогонов
          </p>
          <p className="mt-2.5 font-sans text-3xl font-semibold leading-none tracking-tight text-ink tabular-nums">
            {formatInt(summary.totalRuns)}
          </p>
          <p className="mt-2 text-[11px] text-ink-3">
            {formatInt(summary.generatedRuns)} готовых · {formatInt(summary.failedRuns)} сбоев
          </p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">
            Общий Success Rate
          </p>
          <p className="mt-2.5 font-sans text-3xl font-semibold leading-none tracking-tight text-ink tabular-nums">
            {formatPct(summary.successRatePct, 1)}
          </p>
          <p className="mt-2 text-[11px] text-ink-3">Доля завершённых постов</p>
        </article>
      </div>

      {/* Сравнение контуров: Donut + таблица + быстрые переходы */}
      <section>
        <SectionTitle
          title="Распределение бюджета по контурам"
          subtitle="Сравнение Cron, Dev и калибровочных запусков."
          meta={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSelectMode("cron")}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-primary/50 hover:text-primary"
              >
                Cron подробно
                <ArrowUpRight size={12} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSelectMode("dev")}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-primary/50 hover:text-primary"
              >
                Dev подробно
                <ArrowUpRight size={12} aria-hidden="true" />
              </button>
            </div>
          }
        />

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <StudioCard className="flex h-full flex-col">
            <StudioCardHeader
              title="Доли расходов по контурам"
              subtitle="Куда ушёл бюджет за период"
            />
            <div className="flex-1 p-4">
              <DonutBreakdownChart
                slices={donutSlices}
                centerLabel="Всего"
                centerValue={formatUsd(summary.totalCost)}
                emptyLabel="Нет расходов по контурам"
              />
            </div>
          </StudioCard>

          <StudioCard className="flex h-full flex-col">
            <StudioCardHeader
              title="Сводка по контурам"
              subtitle="Прогоны, успешность, бюджет и потери"
            />
            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                    <th className="px-4 py-2.5">Контур</th>
                    <th className="px-3 py-2.5 text-right">Прогоны</th>
                    <th className="px-3 py-2.5 text-right">Success</th>
                    <th className="px-3 py-2.5 text-right">Бюджет</th>
                    <th className="px-3 py-2.5 text-right">Доля</th>
                    <th className="px-4 py-2.5 text-right">Потери</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {summary.contours.map((c) => (
                    <tr key={c.source} className="transition-colors hover:bg-surface-2/60">
                      <td className="px-4 py-3 font-medium text-ink">{c.label}</td>
                      <td className="px-3 py-3 text-right text-ink-2">
                        {c.runs}{" "}
                        <span className="text-[11px] text-ink-3">({c.generatedRuns}✓)</span>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-ink">
                        {c.runs > 0 ? formatPct(c.successRatePct, 1) : "—"}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-ink">
                        {formatUsd(c.totalCost)}
                      </td>
                      <td className="px-3 py-3 text-right text-ink-2">
                        {formatPct(c.budgetSharePct, 1)}
                      </td>
                      <td className="px-4 py-3 text-right text-warning">
                        {formatUsd(c.wastedAndFailedCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </StudioCard>
        </div>
      </section>

      {/* Компактный тренд + краткий запас базы чанков */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Динамика общих трат"
            subtitle={
              summary.trendGranularity === "week"
                ? "По неделям (good + wasted)"
                : "По дням (good + wasted)"
            }
          />
          <div className="flex-1 p-4">
            <SpendTrendChart
              trend={summary.trend}
              compact
              granularity={summary.trendGranularity}
            />
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Запас базы знаний"
            subtitle={
              inventory
                ? `${formatInt(inventory.totalChunks)} чанков · min Runway ${inventory.minRunwayWeeks.toFixed(1).replace(".", ",")} нед.`
                : "Загружается"
            }
          />
          <div className="flex-1 space-y-3 p-4">
            {inventory ? (
              inventory.runway.map((row) => (
                <div key={row.pillar}>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-semibold text-ink">{PILLAR_SHORT_LABELS[row.pillar]}</span>
                    <span className="tabular-nums text-ink-2">
                      {row.freshCount} свежих ·{" "}
                      <strong className="text-ink">
                        {row.runwayWeeks.toFixed(1).replace(".", ",")} нед.
                      </strong>
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{
                        width: `${Math.min(100, Math.round((row.runwayWeeks / 12) * 100))}%`,
                      }}
                      transition={{ duration: 0.4, ease: "easeOut" }}
                      className={`h-full rounded-full ${row.runwayWeeks >= 4 ? "bg-primary" : "bg-warning"}`}
                    />
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-ink-3">Нет данных о запасе чанков.</p>
            )}
          </div>
        </StudioCard>
      </div>
    </div>
  );
}
