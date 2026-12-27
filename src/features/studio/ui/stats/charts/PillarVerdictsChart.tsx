"use client";
// 100% стековая горизонтальная диаграмма вердиктов (pass / warn / fail) по 4 пилларам.
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatPct } from "../../../lib/format";
import { PILLAR_SHORT_LABELS, type PillarVerdictItem } from "../../../model/stats.types";
import { AXIS_TICK_STYLE, CHART_COLORS, ChartTooltipCard, ChartTooltipRow } from "./chart-theme";

export function PillarVerdictsChart({ items }: { items: ReadonlyArray<PillarVerdictItem> }) {
  const hasAny = items.some((i) => i.total > 0);
  if (!hasAny) {
    return (
      <div className="flex h-[180px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
        Нет вердиктов по пилларам за период
      </div>
    );
  }

  const data = items.map((i) => ({
    ...i,
    label: PILLAR_SHORT_LABELS[i.pillar],
  }));

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-success" />
          Pass
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-warning" />
          Warn
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-error" />
          Fail
        </span>
      </div>

      <div className="h-[190px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 4 }}>
            <XAxis
              type="number"
              domain={[0, 100]}
              tick={AXIS_TICK_STYLE}
              axisLine={{ stroke: "var(--line)" }}
              tickLine={false}
              tickFormatter={(v: number) => `${v}%`}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={68}
              tick={{ fontSize: 11, fontWeight: 600, fill: "var(--ink)" }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as (typeof data)[number];
                return (
                  <ChartTooltipCard title={`${row.label} (${row.total} верд.)`}>
                    <ChartTooltipRow
                      color={CHART_COLORS.success}
                      label="Pass"
                      value={`${formatPct(row.passPct, 1)} (${row.pass})`}
                    />
                    <ChartTooltipRow
                      color={CHART_COLORS.warning}
                      label="Warn"
                      value={`${formatPct(row.warnPct, 1)} (${row.warn})`}
                    />
                    <ChartTooltipRow
                      color={CHART_COLORS.error}
                      label="Fail"
                      value={`${formatPct(row.failPct, 1)} (${row.fail})`}
                    />
                  </ChartTooltipCard>
                );
              }}
            />
            <Bar
              dataKey="passPct"
              stackId="v"
              fill={CHART_COLORS.success}
              barSize={20}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
            <Bar
              dataKey="warnPct"
              stackId="v"
              fill={CHART_COLORS.warning}
              barSize={20}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
            <Bar
              dataKey="failPct"
              stackId="v"
              fill={CHART_COLORS.error}
              barSize={20}
              radius={[0, 4, 4, 0]}
              isAnimationActive
              animationDuration={380}
              animationEasing="ease-out"
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
