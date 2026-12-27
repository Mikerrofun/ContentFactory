"use client";
// Горизонтальная диаграмма рейтинга (для % побед инструкций DraftJudge и Топ-10 маркеров).
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AXIS_TICK_STYLE, CHART_COLORS, ChartTooltipCard, ChartTooltipRow } from "./chart-theme";

export interface RankedBarItem {
  id: string;
  label: string;
  value: number;
  formattedValue: string;
  secondaryLabel?: string;
  detailText?: string;
}

export function RankedHorizontalBarChart({
  items,
  color = CHART_COLORS.primary,
  unitSuffix = "",
  maxDomain,
  yAxisWidth = 128,
  emptyLabel = "Нет данных за выбранный период",
}: {
  items: ReadonlyArray<RankedBarItem>;
  color?: string;
  unitSuffix?: string;
  maxDomain?: number;
  yAxisWidth?: number;
  emptyLabel?: string;
}) {
  if (items.length === 0) {
    return (
      <div className="flex h-[160px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        {emptyLabel}
      </div>
    );
  }

  const height = Math.max(160, items.length * 34 + 24);

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={[...items]} layout="vertical" margin={{ top: 4, right: 20, left: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" horizontal={false} />
          <XAxis
            type="number"
            domain={maxDomain !== undefined ? [0, maxDomain] : undefined}
            tick={AXIS_TICK_STYLE}
            axisLine={{ stroke: "var(--line)" }}
            tickLine={false}
            tickFormatter={(v: number) => `${v}${unitSuffix}`}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={yAxisWidth}
            tick={{ fontSize: 11, fill: "var(--ink-2)" }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as RankedBarItem;
              return (
                <ChartTooltipCard title={row.label}>
                  <ChartTooltipRow color={color} label="Показатель" value={row.formattedValue} />
                  {row.secondaryLabel ? (
                    <ChartTooltipRow label="Дополнительно" value={row.secondaryLabel} />
                  ) : null}
                  {row.detailText ? (
                    <p className="pt-1 text-[11px] leading-relaxed text-ink-2">{row.detailText}</p>
                  ) : null}
                </ChartTooltipCard>
              );
            }}
          />
          <Bar
            dataKey="value"
            fill={color}
            barSize={16}
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
