import type { CheckerConclusionView, ValidationVerdict } from "../../model/types";
import { formatCost } from "../../config";
import { Badge } from "../common/Badge";

const VERDICT_TONE: Record<ValidationVerdict, "green" | "amber" | "red"> = {
  pass: "green",
  warn: "amber",
  fail: "red",
};

const SEVERITY_TONE = {
  high: "red",
  medium: "amber",
  low: "green",
} as const;

const CHECKER_LABELS: Record<string, string> = {
  groundedness: "Сверка фактов с материалами",
  compliance: "Проверка обещаний и ограничений",
};

export function ValidationChecksBlock({
  checks,
  verdict,
}: {
  checks: CheckerConclusionView[];
  verdict: ValidationVerdict | null;
}) {
  if (checks.length === 0) return null;

  return (
    <div className="space-y-2">
      {checks.map((check, checkIndex) => (
        <details
          key={`${check.checkerId}-${check.round}-${checkIndex}`}
          className="mx-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40"
        >
          <summary className="cursor-pointer px-4 py-3 hover:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium text-slate-100">
                  {CHECKER_LABELS[check.checkerId] ?? check.checkerId}
                </h3>
                <Badge tone="neutral">{check.checkerId}</Badge>
                <Badge tone="blue">score {check.score.toFixed(2)}</Badge>
                {verdict ? <Badge tone={VERDICT_TONE[verdict]}>итог {verdict}</Badge> : null}
              </div>
              <span className="font-mono text-xs text-slate-400">цена: {formatCost(check.cost)}</span>
            </div>
            <div className="mt-1.5 break-all text-[11px] leading-relaxed text-slate-500">
              модель: {check.model ?? "не указана"}
            </div>
          </summary>

          <div className="space-y-3 border-t border-slate-800 p-3">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-relaxed text-slate-500">
              <span>попыток: {check.attempts ?? "—"}</span>
              <span>отброшено цитат: {check.droppedQuotes ?? "—"}</span>
              <span>round {check.round}</span>
              {check.promptVersion ? <span>промпт v{check.promptVersion}</span> : null}
              <span>найдено замечаний: {check.issues.length}</span>
            </div>

            {check.issues.length === 0 ? (
              <div className="px-1 text-xs text-slate-500">находок нет</div>
            ) : (
              check.issues.map((issue, issueIndex) => (
                <article
                  key={`${issue.claimId ?? "issue"}-${issueIndex}`}
                  className="rounded-lg border border-slate-800/80 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={SEVERITY_TONE[issue.severity]}>{issue.severity}</Badge>
                    {issue.claimId ? <Badge tone="neutral">{issue.claimId}</Badge> : null}
                    <blockquote className="min-w-0 break-words border-l-2 border-slate-700 pl-3 text-sm leading-relaxed text-slate-200">
                      «{issue.quote}»
                    </blockquote>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-400">
                    {issue.reason}
                  </p>
                </article>
              ))
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
