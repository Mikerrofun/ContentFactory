import { ChevronRight } from "lucide-react";
import type { CheckerConclusionView, ValidationVerdict } from "../../model/types";
import { formatCost, VALIDATION_STEP_LABELS } from "../../config";
import { Badge } from "../common/Badge";

const VERDICT_TONE: Record<ValidationVerdict, "green" | "amber" | "red"> = {
  pass: "green",
  warn: "amber",
  fail: "red",
};

const HARD_CHECKERS = new Set(["groundedness", "compliance", "ai_tells"]);
const VERDICT_FAIL_BELOW = 0.3;
const VERDICT_WARN_BELOW = 0.7;

export function computeSingleCheckerVerdict(check: CheckerConclusionView): ValidationVerdict | null {
  if (check.score == null) return null;
  if (check.score < VERDICT_FAIL_BELOW) return "fail";
  if (HARD_CHECKERS.has(check.checkerId) && check.issues?.some((i) => i.severity === "high")) return "fail";
  if (check.score < VERDICT_WARN_BELOW) return "warn";
  if (check.issues?.some((i) => i.severity === "medium")) return "warn";
  return "pass";
}

export { VERDICT_TONE };

const SEVERITY_TONE = {
  high: "red",
  medium: "amber",
  low: "green",
} as const;

export function checkerLabel(checkerId: string): string {
  return VALIDATION_STEP_LABELS[checkerId as keyof typeof VALIDATION_STEP_LABELS] ?? checkerId;
}

// Содержимое заключения чекера: score, мета-чипы и находки. Используется и в старом
// блоке Validation (внутри <details>), и в живой ленте подэтапов.
export function CheckerDetails({
  check,
}: {
  check: CheckerConclusionView;
}) {
  const issues = check.issues ?? [];
  const localVerdict = computeSingleCheckerVerdict(check);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="blue" className="text-[12px] font-semibold">
          score {typeof check.score === "number" ? check.score.toFixed(2) : "—"}
        </Badge>
        {localVerdict ? <Badge tone={VERDICT_TONE[localVerdict]}>итог {localVerdict}</Badge> : null}
        <span className="break-all text-[11px] leading-relaxed text-ink-3">
          модель: {check.model ?? "не указана"}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          `попыток: ${check.attempts ?? "—"}`,
          `отброшено цитат: ${check.droppedQuotes ?? "—"}`,
          `round ${check.round}`,
          ...(check.promptVersion ? [`промпт v${check.promptVersion}`] : []),
          `найдено замечаний: ${issues.length}`,
        ].map((item) => (
          <span
            key={item}
            className="rounded-md bg-surface-2 px-2 py-1 text-[11px] tabular-nums text-ink-2"
          >
            {item}
          </span>
        ))}
      </div>

      {issues.length === 0 ? (
        <div className="px-1 text-xs text-ink-3">находок нет</div>
      ) : (
        issues.map((issue, issueIndex) => (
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
  );
}

export function CheckerCard({
  check,
}: {
  check: CheckerConclusionView;
}) {
  const localVerdict = computeSingleCheckerVerdict(check);
  return (
    <details className="group mx-4 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <summary className="cursor-pointer px-4 py-3 transition-colors hover:bg-primary-softer/50">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ChevronRight size={14} strokeWidth={2} className="chev shrink-0 text-ink-3" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ink">{checkerLabel(check.checkerId)}</h3>
          </div>
          <span className="shrink-0 text-xs tabular-nums text-ink-2">цена: {formatCost(check.cost)}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
          <Badge tone="neutral">{check.checkerId}</Badge>
          <Badge tone="blue" className="text-[12px] font-semibold">
            score {typeof check.score === "number" ? check.score.toFixed(2) : "—"}
          </Badge>
          {localVerdict ? <Badge tone={VERDICT_TONE[localVerdict]}>итог {localVerdict}</Badge> : null}
          <span className="break-all text-[11px] leading-relaxed text-ink-3">
            модель: {check.model ?? "не указана"}
          </span>
        </div>
      </summary>

      <div className="border-t border-line p-3">
        <CheckerDetails check={check} />
      </div>
    </details>
  );
}

export function ValidationChecksBlock({
  checks,
}: {
  checks: CheckerConclusionView[];
}) {
  if (checks.length === 0) return null;

  return (
    <div className="space-y-2">
      {checks.map((check, checkIndex) => (
        <CheckerCard
          key={`${check.checkerId}-${check.round}-${checkIndex}`}
          check={check}
        />
      ))}
    </div>
  );
}
