// Шаг groundedness: тонкая обёртка над общим раннером чекеров.
// Специфика шага — только вход (пост + паспорт + бандл) и билдер user-сообщения;
// validate-retry и гигиена цитат/claimId живут в run-checker.ts. Падение после ретраев —
// исключение наверх (пустого заключения шаг не отдаёт).
import { runChecker, toCheckerEntry } from "../run-checker";
import { loadGroundednessPrompt } from "./input";
import { buildGroundednessMessages } from "./prompt";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, CheckerResult } from "../types";
import type { GroundednessDeps, GroundednessInput } from "./types";

export const GROUNDEDNESS_CHECKER_ID = "groundedness";

export async function checkGroundedness(
  input: GroundednessInput,
  chat: ChatFn,
  deps: GroundednessDeps = {},
  round = 1,
): Promise<CheckerResult> {
  const claimIds = new Set(input.passport.claims.map((c) => c.id));
  return runChecker(
    {
      checkerId: GROUNDEDNESS_CHECKER_ID,
      round,
      text: input.text,
      claimIds,
      loadCheckerPrompt: deps.loadCheckerPrompt ?? loadGroundednessPrompt,
      buildMessages: (lastError) => buildGroundednessMessages(input, lastError),
    },
    chat,
    deps,
  );
}

// Заключение groundedness -> строка ValidationRun.checks[].
export function groundednessEntry(round: number, result: CheckerResult): CheckerEntry {
  return toCheckerEntry({ checkerId: GROUNDEDNESS_CHECKER_ID, round }, result);
}
