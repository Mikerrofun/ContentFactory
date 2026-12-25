import { PILLAR_LABELS, type QualityStats } from "../../model/stats.types";
import { formatPct, formatScore, formatUsd } from "../../lib/format";
import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";

function VerdictsCard({ quality }: { quality: QualityStats }) {
  const { verdicts, byPillar } = quality;
  return (
    <StudioCard>
      <StudioCardHeader
        title="Вердикты валидации"
        subtitle={`pass / warn / fail по ${verdicts.total} проверкам`}
      />
      <div className="px-4 py-4">
        <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-2">
          <div className="bg-success" style={{ width: `${verdicts.passPct}%` }} />
          <div className="bg-warning" style={{ width: `${verdicts.warnPct}%` }} />
          <div className="bg-error" style={{ width: `${verdicts.failPct}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" /> pass {formatPct(verdicts.passPct)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-warning" /> warn{" "}
            {formatPct(verdicts.warnPct)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-error" /> fail {formatPct(verdicts.failPct)}
          </span>
        </div>

        <ul className="mt-5 space-y-3">
          {byPillar.map((row) => (
            <li key={row.pillar}>
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-ink-2" title={PILLAR_LABELS[row.pillar]}>
                  {PILLAR_LABELS[row.pillar]}
                </span>
                <span className="shrink-0 font-semibold text-ink tabular-nums">{row.passPct}%</span>
              </div>
              <div className="mt-1.5 flex h-1.5 gap-px overflow-hidden rounded-full bg-surface-2">
                <div className="bg-success/85" style={{ width: `${row.passPct}%` }} />
                <div className="bg-warning/80" style={{ width: `${row.warnPct}%` }} />
                <div className="bg-error/80" style={{ width: `${row.failPct}%` }} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </StudioCard>
  );
}

function CheckersCard({ quality }: { quality: QualityStats }) {
  return (
    <StudioCard>
      <StudioCardHeader title="Профиль 5 чекеров" subtitle="Средний score и доля согласия обоих чекеров" />
      <ul className="space-y-3.5 px-4 py-4">
        {quality.checkers.map((checker) => (
          <li key={checker.id}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-ink-2">{checker.label}</span>
              <span className="shrink-0 tabular-nums text-ink-3">
                согласие {checker.agreedPct}%
                <span className="ml-2 inline-block w-9 text-right font-semibold text-ink">
                  {formatScore(checker.avgScore)}
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.round(checker.avgScore * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function IssuesCard({ quality }: { quality: QualityStats }) {
  const maxCount = Math.max(...quality.topIssues.map((issue) => issue.count), 1);
  return (
    <StudioCard>
      <StudioCardHeader title="Топ проблем" subtitle="Частые маркеры из ValidationRun.summary.issues" />
      <ul className="space-y-3 px-4 py-4">
        {quality.topIssues.map((issue) => (
          <li key={issue.code}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-2">
                  {issue.code}
                </span>
                <span className="truncate text-ink-2" title={issue.label}>
                  {issue.label}
                </span>
              </span>
              <span className="shrink-0 font-semibold text-ink tabular-nums">×{issue.count}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-warning/85"
                style={{ width: `${Math.round((issue.count / maxCount) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function AnglesCard({ quality }: { quality: QualityStats }) {
  return (
    <StudioCard>
      <StudioCardHeader title="Углы DraftJudge" subtitle="Win-rate 6 углов слепого судьи драфтов" />
      <ul className="space-y-3 px-4 py-4">
        {quality.angles.map((angle) => (
          <li key={angle.id}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="font-mono text-[11px] text-ink-2">{angle.label}</span>
              <span className="shrink-0 tabular-nums text-ink-3">
                {angle.wins} побед
                <span className="ml-2 inline-block w-9 text-right font-semibold text-ink">
                  {angle.winRatePct}%
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-plum/80" style={{ width: `${angle.winRatePct * 3}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function EvalCard({ quality }: { quality: QualityStats }) {
  const rows: { key: keyof QualityStats["eval"]; label: string }[] = [
    { key: "coherence", label: "coherence" },
    { key: "coverage", label: "coverage" },
    { key: "legibility", label: "legibility" },
    { key: "noise", label: "noise (ниже — лучше)" },
    { key: "composite", label: "composite" },
  ];
  return (
    <StudioCard>
      <StudioCardHeader title="Качество контекста (Eval)" subtitle="Средние оценки собранного пакета чанков" />
      <ul className="space-y-3 px-4 py-4">
        {rows.map((row) => {
          const value = quality.eval[row.key];
          return (
            <li key={row.key} className="flex items-center gap-3">
              <span className="w-36 shrink-0 truncate text-xs text-ink-2" title={row.label}>
                {row.label}
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={`h-full rounded-full ${row.key === "composite" ? "bg-primary" : "bg-primary/60"}`}
                  style={{ width: `${Math.round(value * 100)}%` }}
                />
              </div>
              <span className="w-10 shrink-0 text-right text-xs font-semibold text-ink tabular-nums">
                {formatScore(value)}
              </span>
            </li>
          );
        })}
      </ul>
    </StudioCard>
  );
}

function ProfilesCard({ quality }: { quality: QualityStats }) {
  return (
    <StudioCard>
      <StudioCardHeader
        title="Профили моделей"
        subtitle="Сравнение Base · Gemini · ClaudeHub по прогонам за период"
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-ink-3">
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Профиль
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Прогонов
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Success Rate
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Ср. цена
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Ср. длительность
              </th>
              <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                Pass в валидации
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {quality.profiles.map((profile) => (
              <tr key={profile.id}>
                <th scope="row" className="px-4 py-3 font-medium text-ink">
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {profile.label}
                  </span>
                </th>
                <td className="px-3 py-3 text-right tabular-nums text-ink-2">{profile.runs}</td>
                <td className="px-3 py-3 text-right tabular-nums text-ink-2">
                  {formatPct(profile.successRatePct)}
                </td>
                <td className="px-3 py-3 text-right tabular-nums text-ink-2">
                  {formatUsd(profile.avgCostUsd, 3)}
                </td>
                <td className="px-3 py-3 text-right tabular-nums text-ink-2">
                  {Math.round(profile.avgDurationSec / 60)} мин
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">
                  {formatPct(profile.passPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </StudioCard>
  );
}

export function QualitySection({ quality }: { quality: QualityStats }) {
  return (
    <section>
      <SectionTitle
        title="Качество генераций"
        subtitle="Вердикты валидации, профиль чекеров, частые проблемы и поведение судьи драфтов."
      />
      <div className="space-y-3">
        <div className="grid gap-3 lg:grid-cols-3">
          <VerdictsCard quality={quality} />
          <CheckersCard quality={quality} />
          <IssuesCard quality={quality} />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <AnglesCard quality={quality} />
          <EvalCard quality={quality} />
        </div>
        <ProfilesCard quality={quality} />
      </div>
    </section>
  );
}
