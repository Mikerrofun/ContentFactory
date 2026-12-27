"use client";
// Универсальная кольцевая диаграмма (Donut Chart) на Recharts с центральной метрикой,
// интерактивным тултипом и структурированной легендой с % долями.
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { formatPct } from "../../../lib/format";
import { ChartTooltipCard, ChartTooltipRow, SERIES_PALETTE } from "./chart-theme";

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  sharePct: number;
  formattedValue: string;
  sublabel?: string;
  color?: string;
}

export function DonutBreakdownChart({
  slices,
  centerLabel,
  centerValue,
  height = 220,
  emptyLabel = "Нет данных за период",
}: {
  slices: ReadonlyArray<DonutSlice>;
  centerLabel: string;
  centerValue: string;
  height?: number;
  emptyLabel?: string;
}) {
  const nonZero = slices.filter((s) => s.value > 0);

  if (nonZero.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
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
    <div className="grid items-center gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
      <div className="relative mx-auto w-full max-w-[200px]" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius="60%"
              outerRadius="86%"
              paddingAngle={chartData.length > 1 ? 2 : 0}
              stroke="var(--surface)"
              strokeWidth={2}
              isAnimationActive={false}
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
                    <ChartTooltipRow color={item.color} label="Значение" value={item.formattedValue} />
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
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3">
            {centerLabel}
          </span>
          <span className="mt-0.5 font-display text-xl font-semibold leading-tight text-ink tabular-nums">
            {centerValue}
          </span>
        </div>
      </div>

      <ul className="space-y-2">
        {colored.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors hover:bg-surface-2/70"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{item.label}</p>
                {item.sublabel ? <p className="truncate text-[11px] text-ink-3">{item.sublabel}</p> : null}
              </div>
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <span className="font-semibold text-ink">{formatPct(item.sharePct, 1)}</span>
              <span className="ml-2 text-[11px] text-ink-3">{item.formattedValue}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
