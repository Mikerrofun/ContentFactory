// Шаг voice_tone: тонкая обёртка над общим раннером чекеров — без третьей части system.
// Специфика шага — только вход (пост + паспорт + метаданные, БЕЗ бандла) и билдер
// user-сообщения; validate-retry и гигиена цитат/claimId живут в run-checker.ts.
// Падение после ретраев — исключение наверх (пустого заключения шаг не отдаёт).
import { runChecker, toCheckerEntry } from "../run-checker";
import { loadVoiceTonePrompt } from "./input";
import { buildVoiceToneMessages } from "./prompt";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, CheckerResult } from "../types";
import type { VoiceToneInput, VoiceToneDeps } from "./types";

export const VOICE_TONE_CHECKER_ID = "voice_tone";

export async function checkVoiceTone(
  input: VoiceToneInput,
  chat: ChatFn,
  deps: VoiceToneDeps = {},
  round = 1,
): Promise<CheckerResult> {
  const claimIds = new Set(input.passport.claims.map((c) => c.id));
  return runChecker(
    {
      checkerId: VOICE_TONE_CHECKER_ID,
      round,
      text: input.text,
      claimIds,
      loadCheckerPrompt: deps.loadCheckerPrompt ?? loadVoiceTonePrompt,
      buildMessages: (lastError) => buildVoiceToneMessages(input, lastError),
    },
    chat,
    deps,
  );
}

// Заключение voice_tone -> строка ValidationRun.checks[].
export function voiceToneEntry(round: number, result: CheckerResult): CheckerEntry {
  return toCheckerEntry({ checkerId: VOICE_TONE_CHECKER_ID, round }, result);
}
