// Шаг compliance: тонкая обёртка над общим раннером чекеров.
// Специфика шага — только вход (пост + паспорт, БЕЗ бандла) и третья часть system
// (полный GUARDRAILS); validate-retry и гигиена цитат/claimId живут в run-checker.ts.
// Падение после ретраев — исключение наверх (пустого заключения шаг не отдаёт).
import { runChecker, toCheckerEntry } from "../run-checker";
import { loadCompliancePrompt, loadGuardrails } from "./input";
import { buildComplianceMessages } from "./prompt";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, CheckerResult } from "../types";
import type { ComplianceDeps, ComplianceInput } from "./types";

export const COMPLIANCE_CHECKER_ID = "compliance";

export async function checkCompliance(
  input: ComplianceInput,
  chat: ChatFn,
  deps: ComplianceDeps = {},
  round = 1,
): Promise<CheckerResult> {
  const claimIds = new Set(input.passport.claims.map((c) => c.id));
  return runChecker(
    {
      checkerId: COMPLIANCE_CHECKER_ID,
      round,
      text: input.text,
      claimIds,
      loadCheckerPrompt: deps.loadCheckerPrompt ?? loadCompliancePrompt,
      loadExtraSystem: deps.loadGuardrails ?? loadGuardrails,
      buildMessages: (lastError) => buildComplianceMessages(input, lastError),
    },
    chat,
    deps,
  );
}

// Заключение compliance -> строка ValidationRun.checks[].
export function complianceEntry(round: number, result: CheckerResult): CheckerEntry {
  return toCheckerEntry({ checkerId: COMPLIANCE_CHECKER_ID, round }, result);
}
