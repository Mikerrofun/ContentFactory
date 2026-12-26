import { TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import type { StatsKpi } from "../../model/stats.types";
import { formatPct, formatSignedPct, formatUsd } from "../../lib/format";

function KpiTile({
  label,
  value,
  hint,
  delta,
  deltaPositiveIsGood = false,
}: {
  label: string;
  value: string;
  hint: string;
  delta?: number;
  deltaPositiveIsGood?: boolean;
}) {
  const deltaGood = delta === undefined ? null : delta > 0 === deltaPositiveIsGood;
  const DeltaIcon = delta !== undefined && delta > 0 ? TrendingUp : TrendingDown;
  return (
    <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <p className="text-[10px] font-semibold uppercase leading-snug tracking-[0.12em] text-ink-3">{label}</p>
      <p className="mt-2 font-display text-[26px] font-semibold leading-none tracking-tight text-ink tabular-nums">
        {value}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[11px] leading-snug text-ink-3">{hint}</p>
        {delta !== undefined ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
              deltaGood ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
            )}
            title="Изменение к предыдущему периоду"
          >
            <DeltaIcon size={11} strokeWidth={2.2} aria-hidden="true" />
            {formatSignedPct(delta)}
          </span>
        ) : null}
      </div>
    </article>
  );
}

export function KpiRow({ kpi, periodLabel }: { kpi: StatsKpi; periodLabel: string }) {
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <article className="rounded-2xl bg-primary p-5 text-on-primary shadow-[var(--shadow-card)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-on-primary/70">
              Расходы за {periodLabel}
            </p>
            <p className="mt-3 font-display text-5xl font-semibold italic leading-none tracking-tight tabular-nums sm:text-6xl">
              {formatUsd(kpi.totalSpendUsd)}
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1 rounded-full bg-on-primary/12 px-2.5 py-1 text-xs font-semibold tabular-nums"
            title="Изменение расходов к предыдущему периоду"
          >
            <TrendingUp size={12} strokeWidth={2.2} aria-hidden="true" />
            {formatSignedPct(kpi.spendDeltaPct)}
          </span>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-on-primary/15 pt-4 sm:grid-cols-3">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">Прогонов</dt>
            <dd className="mt-1 font-display text-xl font-semibold leading-none tabular-nums">{kpi.totalRuns}</dd>
            <dd className="mt-1 text-[11px] text-on-primary/65">{kpi.generatedPosts} готовых постов</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
              Прогноз недели
            </dt>
            <dd className="mt-1 font-display text-xl font-semibold leading-none tabular-nums">
              {formatUsd(kpi.weeklyForecastUsd)}
            </dd>
            <dd className="mt-1 text-[11px] text-on-primary/65">×21 прогон</dd>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-on-primary/65">
              Прогноз месяца
            </dt>
            <dd className="mt-1 font-display text-xl font-semibold leading-none tabular-nums">
              {formatUsd(kpi.monthlyForecastUsd)}
            </dd>
            <dd className="mt-1 text-[11px] text-on-primary/65">×84–90 прогонов</dd>
          </div>
        </dl>
      </article>

      <div className="grid grid-cols-2 gap-3">
        <KpiTile
          label="Цена успешного поста"
          value={formatUsd(kpi.avgSuccessCostUsd, 3)}
          hint="расходы успешных / готовые"
        />
        <KpiTile
          label="Эффективная цена"
          value={formatUsd(kpi.effectiveCostUsd, 3)}
          hint="все расходы, включая падения"
          delta={kpi.effectiveCostDeltaPct}
          deltaPositiveIsGood={false}
        />
        <KpiTile
          label="Success Rate"
          value={formatPct(kpi.successRatePct, 1)}
          hint={`${kpi.failedRuns} упало из ${kpi.totalRuns}`}
        />
        <KpiTile
          label="Длительность"
          value={`${Math.round(kpi.avgDurationSec / 60)} мин`}
          hint={`p95 · ${Math.round(kpi.p95DurationSec / 60)} мин`}
        />
      </div>
    </div>
  );
}
