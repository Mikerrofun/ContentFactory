import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";
import type { ReliabilityStats } from "../../model/stats.types";
import { formatMs, formatPct, formatScore } from "../../lib/format";

function FunnelCard({ reliability }: { reliability: ReliabilityStats }) {
  const total = Math.max(reliability.funnel[0]?.count ?? 1, 1);
  const generated = reliability.funnel.find((row) => row.id === "generated")?.count ?? 0;
  return (
    <StudioCard>
      <StudioCardHeader
        title="Воронка статусов"
        subtitle="Сколько прогонов доходит до готового поста"
        right={
          <span className="rounded-md bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success tabular-nums">
            {formatPct((generated / total) * 100, 1)}
          </span>
        }
      />
      <ul className="space-y-3 px-4 py-4">
        {reliability.funnel.map((row) => {
          const width = Math.max(Math.round((row.count / total) * 100), 2);
          const tone =
            row.id === "failed" ? "bg-error/75" : row.id === "generated" ? "bg-primary" : "bg-line-strong";
          return (
            <li key={row.id}>
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className={row.id === "failed" ? "text-error" : "text-ink-2"}>{row.label}</span>
                <span className="font-semibold text-ink tabular-nums">{row.count}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </StudioCard>
  );
}

function FailuresCard({ reliability }: { reliability: ReliabilityStats }) {
  return (
    <StudioCard>
      <StudioCardHeader
        title="Карта падений по шагам"
        subtitle="Префикс [lastStep] из PipelineRun.error"
        right={
          <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
            fallback {formatPct(reliability.fallbackPct, 1)}
          </span>
        }
      />
      <ul className="space-y-3 px-4 py-4">
        {reliability.failuresByStep.map((row) => (
          <li key={row.step}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="font-mono text-[11px] text-ink-2">{row.step}</span>
              <span className="shrink-0 tabular-nums text-ink-3">
                {row.count} <span className="ml-1.5 font-semibold text-ink">{row.sharePct}%</span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-error/70" style={{ width: `${row.sharePct}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function PostProcessingCard({ reliability }: { reliability: ReliabilityStats }) {
  const { regeneration: regen, punctuation: punct } = reliability;
  const groups: { title: string; items: { label: string; value: string }[] }[] = [
    {
      title: "Regeneration",
      items: [
        { label: "done", value: String(regen.done) },
        { label: "skipped", value: String(regen.skipped) },
        { label: "failed", value: String(regen.failed) },
      ],
    },
    {
      title: "Punctuation",
      items: [
        { label: "done", value: String(punct.done) },
        { label: "clean", value: String(punct.clean) },
        { label: "failed", value: String(punct.failed) },
      ],
    },
  ];
  return (
    <StudioCard>
      <StudioCardHeader title="Пост-обработка" subtitle="Исходы перегенерации и пунктуации" />
      <div className="space-y-4 px-4 py-4">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">{group.title}</p>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              {group.items.map((item) => (
                <div key={item.label} className="rounded-xl border border-line bg-surface-2/50 px-2.5 py-2">
                  <dt className="font-mono text-[10px] uppercase tracking-wide text-ink-3">{item.label}</dt>
                  <dd className="mt-0.5 font-display text-xl font-semibold leading-none text-ink tabular-nums">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-3 text-xs">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">surgical</dt>
            <dd className="font-medium text-ink tabular-nums">{formatPct(regen.surgicalPct)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">Δ anti</dt>
            <dd className="font-medium text-ink tabular-nums">{formatScore(regen.avgAntiDelta)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">ср. score</dt>
            <dd className="font-medium text-ink tabular-nums">{formatScore(punct.avgScore)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">ошибок</dt>
            <dd className="font-medium text-ink tabular-nums">{formatScore(punct.avgErrors)}</dd>
          </div>
          <div className="col-span-2 flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">ср. длительность</dt>
            <dd className="font-medium text-ink tabular-nums">{formatMs(punct.avgDurationMs)}</dd>
          </div>
        </dl>
      </div>
    </StudioCard>
  );
}

function LastErrorsCard({ reliability }: { reliability: ReliabilityStats }) {
  return (
    <StudioCard className="lg:col-span-3">
      <StudioCardHeader title="Последние падения" subtitle="Свежие ошибки прогонов с текстом из БД" />
      <ul className="divide-y divide-line">
        {reliability.lastErrors.map((error) => (
          <li key={error.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
            <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-error-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-error">
              {error.step}
            </span>
            <p className="min-w-0 flex-1 text-xs leading-relaxed text-ink-2">{error.message}</p>
            <span className="shrink-0 font-mono text-[11px] text-ink-3">{error.runId}</span>
            <span className="shrink-0 text-[11px] text-ink-3">{error.ago}</span>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

export function ReliabilitySection({ reliability }: { reliability: ReliabilityStats }) {
  return (
    <section>
      <SectionTitle
        title="Надёжность и падения"
        subtitle="Воронка статусов, карта ошибок по шагам и исходы пост-обработки."
      />
      <div className="grid gap-3 lg:grid-cols-3">
        <FunnelCard reliability={reliability} />
        <FailuresCard reliability={reliability} />
        <PostProcessingCard reliability={reliability} />
        <LastErrorsCard reliability={reliability} />
      </div>
    </section>
  );
}
