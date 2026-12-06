// G2. cleaner как агент с diff: input → diff → applicator → guard (с ретраями).
// Промпт НЕ собираем заново — читаем promptDraft из БД. Микропромпт — из БД.
// chat уже = chatWithFallback (withRetry + fallback внутри); здесь без доп. ретрая.
// При исчерпании попыток guard — откат: { text: assembled, ok: false } (prompt не пишем).
import { CLEANER_MAX_ATTEMPTS } from "../../config/generation.config";
import { applyDiffBlocks } from "./applicator";
import { parseDiffBlocks } from "./diff";
import { checkGuard } from "./guard";
import { loadCleanerPrompt, loadPromptDraft } from "./input";
import { buildCleanerMessages } from "./prompt";
import type { CleanerDeps, CleanerResult } from "./types";

export async function cleanPrompt(
  generatedPostId: string,
  chat: CleanerDeps["chat"],
  deps: Partial<CleanerDeps> = {},
): Promise<CleanerResult> {
  const loadDraft = deps.loadPromptDraft ?? loadPromptDraft;
  const loadMicro = deps.loadCleanerPrompt ?? loadCleanerPrompt;

  const [assembled, cleanerPrompt] = await Promise.all([loadDraft(generatedPostId), loadMicro()]);

  let lastError: string | null = null;
  let lastDiff: string | null = null;

  for (let attempt = 1; attempt <= CLEANER_MAX_ATTEMPTS; attempt += 1) {
    const messages = buildCleanerMessages({ assembled, cleanerPrompt, error: lastError, lastDiff });
    const llm = await chat(messages);
    const raw = llm.text;

    const blocks = parseDiffBlocks(raw);
    const { text, rejected } = applyDiffBlocks(assembled, blocks);
    const guard = checkGuard(assembled, text, rejected, blocks.length);

    if (guard.ok) return { text, ok: true };

    lastError = guard.reason ?? "очистка не прошла guard";
    lastDiff = raw;
  }

  // Исчерпаны ретраи — откат на оригинальный assembled-промпт (сигнал ошибки: ok=false).
  return { text: assembled, ok: false };
}