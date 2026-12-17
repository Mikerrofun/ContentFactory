// Вердикт считает код, а не модель (ValidationPlan §3.1): правила и пороги едины
// с фронтендом через изоморфный модуль src/shared/lib/validation/verdict.ts.
import {
  computeChecksVerdict,
  computeSingleCheckerVerdict,
  type ValidationVerdict,
} from "@/shared/lib/validation/verdict";
import { computeCheckerScore } from "./score";
import type { CheckerEntry, CheckerIssue } from "./types";
import type { ValidationSummary } from "../synthesizer/types";

export type { ValidationVerdict };

// Вердикт по ЖИВЫМ заключениям чекеров (без учёта синтезатора).
// Пустой вход или упавший чекер (error != null / score == null) -> null.
export function computeVerdict(checks: CheckerEntry[]): ValidationVerdict | null {
  return computeChecksVerdict(checks);
}

// Локальный вердикт одного чекера (для карточки чекера и отчёта).
export function computeCheckerVerdict(check: CheckerEntry): ValidationVerdict | null {
  return computeSingleCheckerVerdict(check);
}

// Финальный вердикт прогона после синтезатора:
// - если summary отработал без деградации (!summary.degraded), пересчитываем score и вердикт
//   по фактическим summary.issues (отсеянные галлюцинации в dropped[] и пониженный синтезатором
//   стилевой severity реально влияют на ValidationRun.verdict);
// - при summary === null или summary.degraded === true откатываемся к computeVerdict(checks).
export function computeFinalVerdict(
  checks: CheckerEntry[],
  summary: ValidationSummary | null | undefined,
): ValidationVerdict | null {
  if (checks.length === 0) return null;
  if (checks.some((c) => c.error !== null || c.score === null)) return null;
  if (!summary || summary.degraded) return computeVerdict(checks);

  const recomputed = checks.map((check) => {
    const effectiveIssues: CheckerIssue[] = summary.issues
      .filter((si) => si.checkers.includes(check.checkerId))
      .map((si) => ({
        quote: si.quote,
        paragraph: si.paragraph,
        ...(si.claimId ? { claimId: si.claimId } : {}),
        reason: si.reason,
        severity: si.severity,
      }));
    return {
      checkerId: check.checkerId,
      score: computeCheckerScore(check.checkerId, effectiveIssues),
      issues: effectiveIssues,
      error: null,
    };
  });

  return computeChecksVerdict(recomputed);
}
