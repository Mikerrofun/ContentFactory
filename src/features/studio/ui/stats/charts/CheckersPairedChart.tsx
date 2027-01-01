"use client";
// Парная столбчатая диаграмма 5 чекеров валидации: средний score (в %) и % согласия x2-ансамбля (agreedByBoth %).
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatPct, formatScore } from "../../../lib/format";
import type { CheckerQualityItem } from "../../../model/stats.types";
import { AXIS_TICK_STYLE, CHART_COLORS, ChartTooltipCard, ChartTooltipRow } from "./chart-theme";

export function CheckersPairedChart({ checkers }: { checkers: ReadonlyArray<CheckerQualityItem> }) {
  const hasAny = checkers.some((c) => c.scoreCount > 0 || c.issuesTotal > 0);
  if (!hasAny) {
    return (
      <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        Нет оценок чекеров за выбранный период
      </div>
    );
  }

  // agreedByBothPct === null означает 0 находок (единогласно чисто), а не 0% согласия —
  // нельзя сводить null к 0, иначе бар визуально выглядит как полное расхождение моделей.
  const data = checkers.map((c) => ({
    ...c,
    scorePct: c.avgScore !== null ? Math.round(c.avgScore * 100) : 0,
    agreedVal: c.agreedByBothPct,
  }));

  const unanimouslyClean = checkers.filter((c) => c.scoreCount > 0 && c.agreedByBothPct === null);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-primary" />
          Средний score (×100%)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-info" />
          Согласие x2-ансамбля (agreedByBoth %)
        </span>
        {unanimouslyClean.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-ink-3">
            <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-success/60 bg-success-soft" />
            Без бара согласия = нет находок (единогласно чисто)
          </span>
        ) : null}
      </div>

      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 4 }} barGap={4}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "var(--ink-2)" }}
              axisLine={{ stroke: "var(--line)" }}
              tickLine={false}
            />
            <YAxis
              domain={[0, 100]}
              tick={AXIS_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => `${v}%`}
            />
            <Tooltip
              cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as (typeof data)[number];
                return (
                  <ChartTooltipCard title={row.label}>
                    <ChartTooltipRow
                      color={CHART_COLORS.primary}
                      label="Средний score"
                      value={row.avgScore !== null ? formatScore(row.avgScore) : "—"}
                    />
                    <ChartTooltipRow
                      color={CHART_COLORS.info}
                      label="Согласие x2 (agreedByBoth)"
                      value={
                        row.agreedByBothPct !== null
                          ? `${formatPct(row.agreedByBothPct, 1)} (${row.agreedByBothCount}/${row.issuesTotal})`
                          : "нет находок · единогласно чисто"
                      }
                    />
                    <ChartTooltipRow label="Отброшено цитат" value={String(row.droppedQuotes)} />
                  </ChartTooltipCard>
                );
              }}
            />
            <Bar
              dataKey="scorePct"
              fill={CHART_COLORS.primary}
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
            <Bar
              dataKey="agreedVal"
              fill={CHART_COLORS.info}
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {unanimouslyClean.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 text-[11px] text-ink-3">
          {unanimouslyClean.map((c) => (
            <span
              key={c.id}
              className="rounded-md border border-dashed border-success/45 bg-success-soft/60 px-2 py-0.5 text-success"
            >
              {c.label}: нет находок · единогласно чисто
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
