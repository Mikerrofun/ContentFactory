import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";
import type { StepCost, TrendPoint } from "../../model/stats.types";
import { formatDuration, formatUsd } from "../../lib/format";

function TrendChart({ points }: { points: TrendPoint[] }) {
  const maxSpend = Math.max(...points.map((point) => point.spendUsd), 0.01);
  return (
    <div className="flex min-h-48 flex-1 items-stretch gap-2 px-4 pb-4 pt-5 sm:gap-3">
      {points.map((point) => {
        const heightPct = Math.max(Math.round((point.spendUsd / maxSpend) * 100), 6);
        return (
          <div key={point.label} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
            <span className="text-[10px] font-medium tabular-nums text-ink-2 sm:text-[11px]">
              {formatUsd(point.spendUsd)}
            </span>
            <div className="relative w-full flex-1">
              <div
                className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-12 rounded-t-lg bg-primary/85"
                style={{ height: `${heightPct}%` }}
                title={`${point.label}: ${formatUsd(point.spendUsd)} · ${point.runs} прогонов · ср. ${formatDuration(point.avgDurationSec)}`}
              />
            </div>
            <span className="truncate text-[11px] font-medium text-ink-2">{point.label}</span>
            <span className="text-[10px] tabular-nums text-ink-3">{point.runs} пр.</span>
          </div>
        );
      })}
    </div>
  );
}

function StepBreakdown({ steps }: { steps: StepCost[] }) {
  const maxShare = Math.max(...steps.map((step) => step.sharePct), 1);
  return (
    <ul className="divide-y divide-line">
      {steps.map((step) => (
        <li key={step.id} className="px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate text-ink-2">{step.label}</span>
            <span className="shrink-0 tabular-nums text-ink-3">
              {formatUsd(step.avgUsd, 3)}
              <span className="ml-2 inline-block w-9 text-right font-semibold text-ink">{step.sharePct}%</span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.round((step.sharePct / maxShare) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function SpendSection({
  trend,
  stepCosts,
  periodLabel,
  updatedLabel,
}: {
  trend: TrendPoint[];
  stepCosts: StepCost[];
  periodLabel: string;
  updatedLabel: string;
}) {
  return (
    <section>
      <SectionTitle
        title="Экономика и скорость"
        subtitle="Динамика расходов по периодам и разбивка по 8 шагам пайплайна."
      />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <StudioCard className="flex flex-col">
          <StudioCardHeader
            title={`Расходы по ${periodLabel === "7 дней" ? "дням" : periodLabel === "30 дней" ? "неделям" : "месяцам"}`}
            subtitle={`Столбец — расходы, подпись — число прогонов · обновлено ${updatedLabel}`}
          />
          <TrendChart points={trend} />
        </StudioCard>

        <StudioCard>
          <StudioCardHeader
            title="Доля шагов пайплайна"
            subtitle="Средняя цена шага на один прогон и его доля в бюджете"
          />
          <StepBreakdown steps={stepCosts} />
        </StudioCard>
      </div>
    </section>
  );
}
