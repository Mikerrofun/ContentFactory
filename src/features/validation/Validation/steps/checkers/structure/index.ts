// Шаг structure: тонкая обёртка над общим раннером чекеров — без третьей части system.
// Специфика шага — только вход (пост + полный паспорт + метаданные, БЕЗ бандла) и билдер
// user-сообщения; validate-retry и гигиена цитат/claimId живут в run-checker.ts.
// Падение после ретраев — исключение наверх (пустого заключения шаг не отдаёт).
import { runChecker, toCheckerEntry } from "../run-checker";
import { loadStructurePrompt } from "./input";
import { buildStructureMessages } from "./prompt";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, CheckerResult } from "../types";
import type { StructureInput, StructureDeps } from "./types";

export const STRUCTURE_CHECKER_ID = "structure";

export async function checkStructure(
  input: StructureInput,
  chat: ChatFn,
  deps: StructureDeps = {},
  round = 1,
): Promise<CheckerResult> {
  const claimIds = new Set(input.passport.claims.map((c) => c.id));
  return runChecker(
    {
      checkerId: STRUCTURE_CHECKER_ID,
      round,
      text: input.text,
      claimIds,
      loadCheckerPrompt: deps.loadCheckerPrompt ?? loadStructurePrompt,
      buildMessages: (lastError) => buildStructureMessages(input, lastError),
    },
    chat,
    deps,
  );
}

// Заключение structure -> строка ValidationRun.checks[].
export function structureEntry(round: number, result: CheckerResult): CheckerEntry {
  return toCheckerEntry({ checkerId: STRUCTURE_CHECKER_ID, round }, result);
}
