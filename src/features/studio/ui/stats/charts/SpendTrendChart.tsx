"use client";
// Комбинированный график тренда (ComposedChart): стек расходов (goodCost + wastedCost),
// линия числа прогонов или средней длительности + вертикальные маркеры ревизий промптов.
import { useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDuration, formatUsd } from "../../../lib/format";
import type { PromptRevisionEventItem, TrendPointItem } from "../../../model/stats.types";
import { AXIS_TICK_STYLE, CHART_COLORS, ChartTooltipCard, ChartTooltipRow } from "./chart-theme";

type OverlayMetric = "runs" | "duration";

export function SpendTrendChart({
  trend,
  revisionMarkers = [],
  compact = false,
  granularity = "day",
}: {
  trend: ReadonlyArray<TrendPointItem>;
  revisionMarkers?: ReadonlyArray<PromptRevisionEventItem>;
  compact?: boolean;
  granularity?: "day" | "week";
}) {
  const [overlay, setOverlay] = useState<OverlayMetric>("runs");

  // Группируем ревизии по дате графика, чтобы показывать вертикальные референс-линии и детали в тултипе.
  const markersByDate = useMemo(() => {
    const map = new Map<string, PromptRevisionEventItem[]>();
    if (trend.length === 0 || revisionMarkers.length === 0) return map;
    const validDates = new Set(trend.map((t) => t.dateKey));
    for (const ev of revisionMarkers) {
      if (!validDates.has(ev.dateKey)) continue;
      const list = map.get(ev.dateKey) ?? [];
      list.push(ev);
      map.set(ev.dateKey, list);
    }
    return map;
  }, [trend, revisionMarkers]);

  if (trend.length === 0) {
    return (
      <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        Нет точек тренда за выбранный период
      </div>
    );
  }

  const labelByDate = new Map(trend.map((t) => [t.dateKey, t.label]));
  const markerLines = [...markersByDate.entries()].map(([dateKey, events]) => ({
    dateKey,
    label: labelByDate.get(dateKey) ?? dateKey,
    events,
  }));

  return (
    <div className="space-y-3">
      {!compact ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-primary" />
              Полезные расходы ($)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-warning" />
              Потери на ретраях/сбоях ($)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full bg-info" />
              {overlay === "runs" ? "Прогоны" : "Ср. время (сек)"}
            </span>
            {markerLines.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-plum">
                <span className="h-3 w-px border-l border-dashed border-plum" />
                Правки промптов ({markerLines.length})
              </span>
            ) : null}
          </div>

          <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setOverlay("runs")}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                overlay === "runs" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
              }`}
            >
              Прогоны
            </button>
            <button
              type="button"
              onClick={() => setOverlay("duration")}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                overlay === "duration" ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
              }`}
            >
              Скорость
            </button>
          </div>
        </div>
      ) : null}

      <div style={{ height: compact ? 200 : 270 }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={[...trend]} margin={{ top: 10, right: 8, left: -12, bottom: 2 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={AXIS_TICK_STYLE}
              axisLine={{ stroke: "var(--line)" }}
              tickLine={false}
            />
            <YAxis
              yAxisId="cost"
              tick={AXIS_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => `$${v < 1 ? v.toFixed(2) : v.toFixed(1)}`}
            />
            {!compact ? (
              <YAxis
                yAxisId="right"
                orientation="right"
                tick={AXIS_TICK_STYLE}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
                tickFormatter={(v: number) => (overlay === "runs" ? String(v) : `${Math.round(v / 60)}м`)}
              />
            ) : null}
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const point = payload[0].payload as TrendPointItem;
                const revEvents = markersByDate.get(point.dateKey) ?? [];
                return (
                  <ChartTooltipCard
                    title={`${granularity === "week" ? "Неделя " : ""}${point.dateKey}`}
                  >
                    <ChartTooltipRow
                      color={CHART_COLORS.primary}
                      label="Полезные (good)"
                      value={formatUsd(point.goodCost, 3)}
                    />
                    <ChartTooltipRow
                      color={CHART_COLORS.warning}
                      label="Потери (wasted)"
                      value={formatUsd(point.wastedCost, 3)}
                    />
                    <ChartTooltipRow label="Всего за период" value={formatUsd(point.totalCost, 3)} />
                    <ChartTooltipRow
                      color={CHART_COLORS.info}
                      label="Прогоны (успех / сбой)"
                      value={`${point.runs} (${point.generatedRuns} / ${point.failedRuns})`}
                    />
                    {point.avgDurationSec !== null ? (
                      <ChartTooltipRow
                        label="Ср. время"
                        value={formatDuration(point.avgDurationSec)}
                      />
                    ) : null}
                    {revEvents.length > 0 ? (
                      <div className="mt-1.5 border-t border-line pt-1.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-plum">
                          Правки промптов ({revEvents.length})
                        </p>
                        <ul className="mt-1 space-y-0.5 text-[11px] text-ink-2">
                          {revEvents.slice(0, 3).map((ev) => (
                            <li key={ev.id} className="truncate">
                              {ev.name} v{ev.version}
                              {ev.switchEvents.length > 0 ? " (откат)" : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </ChartTooltipCard>
                );
              }}
            />

            {markerLines.map((m) => (
              <ReferenceLine
                key={m.dateKey}
                yAxisId="cost"
                x={m.label}
                stroke={CHART_COLORS.plum}
                strokeDasharray="4 4"
                strokeWidth={1.5}
              />
            ))}

            <Bar
              yAxisId="cost"
              dataKey="goodCost"
              stackId="spend"
              fill={CHART_COLORS.primary}
              radius={[0, 0, 0, 0]}
              maxBarSize={28}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
            <Bar
              yAxisId="cost"
              dataKey="wastedCost"
              stackId="spend"
              fill={CHART_COLORS.warning}
              radius={[4, 4, 0, 0]}
              maxBarSize={28}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
            {!compact ? (
              <Line
                yAxisId="right"
                type="monotone"
                dataKey={overlay === "runs" ? "runs" : "avgDurationSec"}
                stroke={CHART_COLORS.info}
                strokeWidth={2}
                dot={{ r: 3, fill: CHART_COLORS.info, strokeWidth: 0 }}
                activeDot={{ r: 5 }}
                connectNulls
                isAnimationActive
                animationDuration={400}
                animationEasing="ease-out"
              />
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
