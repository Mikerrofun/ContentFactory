"use client";
// Горизонтальная столбчатая диаграмма ошибок (fatal + nonFatal стек) по ErrorCode.
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ERROR_CATALOG } from "@/shared/lib/error-codes";
import { formatPct } from "../../../lib/format";
import type { ErrorCodeBreakdownItem } from "../../../model/stats.types";
import { AXIS_TICK_STYLE, CHART_COLORS, ChartTooltipCard, ChartTooltipRow } from "./chart-theme";

export function ErrorCodesBarChart({
  items,
  emptyLabel = "Ошибок за выбранный период не зафиксировано",
}: {
  items: ReadonlyArray<ErrorCodeBreakdownItem>;
  emptyLabel?: string;
}) {
  if (items.length === 0) {
    return (
      <div className="flex h-[150px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        {emptyLabel}
      </div>
    );
  }

  const data = items.slice(0, 8).map((item) => {
    const meta = ERROR_CATALOG[item.code];
    return {
      ...item,
      label: meta?.label ?? item.code,
      group: meta?.group ?? "other",
      description: meta?.description ?? "",
    };
  });

  const height = Math.max(150, data.length * 36 + 24);

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 20, left: 6, bottom: 4 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" horizontal={false} />
          <XAxis
            type="number"
            allowDecimals={false}
            tick={AXIS_TICK_STYLE}
            axisLine={{ stroke: "var(--line)" }}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={170}
            tick={{ fontSize: 11, fill: "var(--ink-2)" }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as (typeof data)[number];
              return (
                <ChartTooltipCard title={row.label}>
                  <ChartTooltipRow label="Код" value={row.code} />
                  <ChartTooltipRow label="Всего" value={`${row.count} (${formatPct(row.sharePct, 1)})`} />
                  <ChartTooltipRow color={CHART_COLORS.error} label="Фатальные" value={String(row.fatal)} />
                  <ChartTooltipRow
                    color={CHART_COLORS.warning}
                    label="Нефатальные (ретраи)"
                    value={String(row.nonFatal)}
                  />
                  {row.description ? (
                    <p className="pt-1 text-[11px] leading-snug text-ink-3">{row.description}</p>
                  ) : null}
                </ChartTooltipCard>
              );
            }}
          />
          <Bar
            dataKey="fatal"
            stackId="err"
            fill={CHART_COLORS.error}
            barSize={16}
            radius={[0, 0, 0, 0]}
            isAnimationActive
            animationDuration={380}
            animationEasing="ease-out"
          />
          <Bar
            dataKey="nonFatal"
            stackId="err"
            fill={CHART_COLORS.warning}
            barSize={16}
            radius={[0, 4, 4, 0]}
            isAnimationActive
            animationDuration={380}
            animationEasing="ease-out"
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
