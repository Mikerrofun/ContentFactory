import { ChevronRight } from "lucide-react";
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
  voice_tone: "Тон и разговорность формулировок",
  ai_tells: "Признаки машинного письма",
  structure: "Структурная целостность хода мысли",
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
          className="group mx-4 overflow-hidden rounded-xl border border-line bg-surface shadow-sm"
        >
          <summary className="cursor-pointer px-4 py-3 transition-colors hover:bg-primary-softer/50">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <ChevronRight size={14} strokeWidth={2} className="chev shrink-0 text-ink-3" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-ink">
                  {CHECKER_LABELS[check.checkerId] ?? check.checkerId}
                </h3>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-ink-2">цена: {formatCost(check.cost)}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
              <Badge tone="neutral">{check.checkerId}</Badge>
              <Badge tone="blue" className="text-[12px] font-semibold">score {check.score.toFixed(2)}</Badge>
              {verdict ? <Badge tone={VERDICT_TONE[verdict]}>итог {verdict}</Badge> : null}
              <span className="break-all text-[11px] leading-relaxed text-ink-3">
                модель: {check.model ?? "не указана"}
              </span>
            </div>
          </summary>

          <div className="space-y-3 border-t border-line p-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                `попыток: ${check.attempts ?? "—"}`,
                `отброшено цитат: ${check.droppedQuotes ?? "—"}`,
                `round ${check.round}`,
                ...(check.promptVersion ? [`промпт v${check.promptVersion}`] : []),
                `найдено замечаний: ${check.issues.length}`,
              ].map((item) => (
                <span
                  key={item}
                  className="rounded-md bg-surface-2 px-2 py-1 text-[11px] tabular-nums text-ink-2"
                >
                  {item}
                </span>
              ))}
            </div>

            {check.issues.length === 0 ? (
              <div className="px-1 text-xs text-ink-3">находок нет</div>
            ) : (
              check.issues.map((issue, issueIndex) => (
                <article
                  key={`${issue.claimId ?? "issue"}-${issueIndex}`}
                  className="rounded-xl border border-line bg-surface-2/40 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={SEVERITY_TONE[issue.severity]} className="uppercase">
                      {issue.severity}
                    </Badge>
                    {issue.claimId ? <Badge tone="neutral">{issue.claimId}</Badge> : null}
                    <blockquote className="min-w-0 break-words border-l-2 border-primary/40 pl-3 font-display text-sm italic leading-relaxed text-ink">
                      «{issue.quote}»
                    </blockquote>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-2">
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
