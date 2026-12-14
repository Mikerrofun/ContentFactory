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

export function ValidationChecksBlock({
  checks,
  verdict,
}: {
  checks: CheckerConclusionView[];
  verdict: ValidationVerdict | null;
}) {
  if (checks.length === 0) return null;

  return (
    <div className="space-y-3">
      {checks.map((check, checkIndex) => (
        <section
          key={`${check.checkerId}-${check.round}-${checkIndex}`}
          className="mx-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40"
        >
          <header className="border-b border-slate-800 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium text-slate-100">{check.checkerId}</h3>
              <Badge tone="blue">score {check.score.toFixed(2)}</Badge>
              {verdict ? <Badge tone={VERDICT_TONE[verdict]}>{verdict}</Badge> : null}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-relaxed text-slate-500">
              {check.model ? <span>модель: {check.model}</span> : null}
              <span>цена: {formatCost(check.cost ?? undefined)}</span>
              <span>попыток: {check.attempts ?? "—"}</span>
              <span>отброшено цитат: {check.droppedQuotes ?? "—"}</span>
              {check.promptVersion ? <span>промпт v{check.promptVersion}</span> : null}
            </div>
          </header>

          <div className="space-y-3 p-3">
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
        </section>
      ))}
    </div>
  );
}
