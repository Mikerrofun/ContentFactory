// Единая палитра и стилевые токены графиков Recharts в системе «Editorial Studio»
// (работает на CSS-переменных из globals.css — автоматически адаптируется к светлой и тёмной темам).
import type { ReactNode } from "react";

export const CHART_COLORS = {
  primary: "var(--primary)",
  primaryStrong: "var(--primary-strong)",
  success: "var(--success)",
  warning: "var(--warning)",
  error: "var(--error)",
  info: "var(--info)",
  plum: "var(--plum)",
  ink2: "var(--ink-2)",
  ink3: "var(--ink-3)",
  line: "var(--line)",
  surface: "var(--surface)",
  surface2: "var(--surface-2)",
} as const;

// Контрастная палитра для долей этапов и категорий (до 8 слотов).
export const SERIES_PALETTE = [
  "var(--primary)",
  "var(--info)",
  "var(--plum)",
  "var(--warning)",
  "var(--success)",
  "#c26d3a",
  "#4c7a78",
  "#7a6b5d",
] as const;

export const AXIS_TICK_STYLE = {
  fontSize: 11,
  fill: "var(--ink-3)",
} as const;

export function ChartTooltipCard({
  title,
  children,
}: {
  title?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-[180px] max-w-[280px] rounded-xl border border-line-strong bg-surface/95 px-3 py-2.5 text-xs text-ink shadow-[var(--shadow-lift)] backdrop-blur-md">
      {title ? (
        <p className="mb-1.5 border-b border-line pb-1 font-display text-[13px] font-semibold leading-snug text-ink">
          {title}
        </p>
      ) : null}
      <div className="space-y-1">{children}</div>
    </div>
  );
}

export function ChartTooltipRow({
  color,
  label,
  value,
}: {
  color?: string;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1.5 text-ink-2">
        {color ? (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: color }}
          />
        ) : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums text-ink">{value}</span>
    </div>
  );
}
