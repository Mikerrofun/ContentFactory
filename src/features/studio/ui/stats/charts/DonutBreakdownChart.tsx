"use client";
// Универсальная кольцевая диаграмма (Donut Chart) на Recharts с центральной метрикой,
// интерактивным тултипом и стандартной или кастомной легендой.
import type { ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { formatPct } from "../../../lib/format";
import { ChartTooltipCard, ChartTooltipRow, SERIES_PALETTE } from "./chart-theme";

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  sharePct: number;
  formattedValue: string;
  secondaryValue?: string;
  sublabel?: string;
  color?: string;
}

export function DonutBreakdownChart({
  slices,
  centerLabel,
  centerValue,
  height = 200,
  emptyLabel = "Нет данных за период",
  customLegend,
}: {
  slices: ReadonlyArray<DonutSlice>;
  centerLabel: string;
  centerValue: string;
  height?: number;
  emptyLabel?: string;
  customLegend?: ReactNode;
}) {
  const nonZero = slices.filter((s) => s.value > 0);

  if (nonZero.length === 0) {
    return (
      <div className="flex h-[190px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        {emptyLabel}
      </div>
    );
  }

  const colored = slices.map((slice, idx) => ({
    ...slice,
    color: slice.color ?? SERIES_PALETTE[idx % SERIES_PALETTE.length],
  }));
  const chartData = colored.filter((s) => s.value > 0);

  return (
    <div className="grid items-center gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
      <div className="relative mx-auto w-full max-w-[180px]" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius="62%"
              outerRadius="88%"
              paddingAngle={chartData.length > 1 ? 2 : 0}
              stroke="var(--surface)"
              strokeWidth={2}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            >
              {chartData.map((entry) => (
                <Cell key={entry.id} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const item = payload[0].payload as DonutSlice & { color: string };
                return (
                  <ChartTooltipCard title={item.label}>
                    <ChartTooltipRow
                      color={item.color}
                      label="Значение"
                      value={
                        item.secondaryValue
                          ? `${item.formattedValue} (${item.secondaryValue})`
                          : item.formattedValue
                      }
                    />
                    <ChartTooltipRow label="Доля" value={formatPct(item.sharePct, 1)} />
                    {item.sublabel ? (
                      <p className="pt-1 text-[11px] text-ink-3">{item.sublabel}</p>
                    ) : null}
                  </ChartTooltipCard>
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
          <span className="text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
            {centerLabel}
          </span>
          <span className="mt-0.5 font-sans text-lg font-semibold leading-tight tracking-tight text-ink tabular-nums">
            {centerValue}
          </span>
        </div>
      </div>

      {customLegend ? (
        <div className="min-w-0">{customLegend}</div>
      ) : (
        <ul className="space-y-1.5">
          {colored.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-surface-2/70"
            >
              <div className="flex min-w-0 items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                <div className="min-w-0">
                  <p className="font-medium leading-snug text-ink">{item.label}</p>
                  {item.sublabel ? (
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-3">{item.sublabel}</p>
                  ) : null}
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <span className="font-semibold text-ink">{formatPct(item.sharePct, 1)}</span>
                <p className="text-[11px] text-ink-2">
                  {item.formattedValue}
                  {item.secondaryValue ? (
                    <span className="ml-1 text-ink-3">({item.secondaryValue})</span>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
