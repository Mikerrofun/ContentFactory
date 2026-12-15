// Шаг ai_tells: тонкая обёртка над общим раннером чекеров — без третьей части system.
// Специфика шага — только вход (пост + паспорт + метаданные, БЕЗ бандла) и билдер
// user-сообщения; validate-retry и гигиена цитат/claimId живут в run-checker.ts.
// Падение после ретраев — исключение наверх (пустого заключения шаг не отдаёт).
import { runChecker, toCheckerEntry } from "../run-checker";
import { loadAiTellsPrompt } from "./input";
import { buildAiTellsMessages } from "./prompt";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, CheckerResult } from "../types";
import type { AiTellsInput, AiTellsDeps } from "./types";

export const AI_TELLS_CHECKER_ID = "ai_tells";

export async function checkAiTells(
  input: AiTellsInput,
  chat: ChatFn,
  deps: AiTellsDeps = {},
  round = 1,
): Promise<CheckerResult> {
  const claimIds = new Set(input.passport.claims.map((c) => c.id));
  return runChecker(
    {
      checkerId: AI_TELLS_CHECKER_ID,
      round,
      text: input.text,
      claimIds,
      loadCheckerPrompt: deps.loadCheckerPrompt ?? loadAiTellsPrompt,
      buildMessages: (lastError) => buildAiTellsMessages(input, lastError),
    },
    chat,
    deps,
  );
}

// Заключение ai_tells -> строка ValidationRun.checks[].
export function aiTellsEntry(round: number, result: CheckerResult): CheckerEntry {
  return toCheckerEntry({ checkerId: AI_TELLS_CHECKER_ID, round }, result);
}
