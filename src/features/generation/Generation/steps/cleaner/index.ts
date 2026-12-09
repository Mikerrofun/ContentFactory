// G2. cleaner как агент с diff: input → diff → applicator → guard (с ретраями).
// Промпт НЕ собираем заново — читаем promptDraft из БД. Микропромпт — из БД.
// chat уже = chatWithFallback (withRetry + fallback внутри); здесь без доп. ретрая.
// При исчерпании попыток guard — откат: { text: assembled, ok: false } (prompt не пишем).
// v2: возвращаем блоки правок + долю потери + версию промпт-файла + maxTokens (для UI).
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { CLEANER_MAX_TOKENS, cleanerLossRatio } from "../../config/generation.config";
import { applyDiffBlocks } from "./applicator";
import { parseDiffBlocks } from "./diff";
import { checkGuard } from "./guard";
import { loadCleanerPrompt, loadPromptDraft } from "./input";
import { buildCleanerMessages, formatEvalContext } from "./prompt";
import type { CleanerDeps, CleanerResult } from "./types";

export async function cleanPrompt(
  generatedPostId: string,
  chat: CleanerDeps["chat"],
  deps: Partial<CleanerDeps> = {},
): Promise<CleanerResult> {
  const loadDraft = deps.loadPromptDraft ?? loadPromptDraft;
  const loadMicro = deps.loadCleanerPrompt ?? loadCleanerPrompt;

  const [assembled, micro] = await Promise.all([loadDraft(generatedPostId), loadMicro()]);
  const cleanerPrompt = micro.text;
  const version = micro.version;
  const evalResult = await deps.evalResult; // eval может ещё идти (параллельно со сборкой)
  const evalContext = formatEvalContext(evalResult);

  let lastError: string | null = null;
  let lastDiff: string | null = null;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildCleanerMessages({ assembled, cleanerPrompt, error: lastError, lastDiff, evalContext });
    let raw: string;
    try {
      const llm = await chat(messages);
      raw = llm.text;
    } catch (e) {
      // Сбой LLM (пустой ответ/лимит/транспорт) НЕ роняет прогон — это неудачная попытка.
      // После исчерпания попыток cleaner откатится к assembled (ok=false).
      lastError = (e as Error).message.slice(0, 300);
      lastDiff = null;
      continue;
    }

    const blocks = parseDiffBlocks(raw);
    const { text, rejected } = applyDiffBlocks(assembled, blocks);
    const guard = checkGuard(assembled, text, rejected, blocks.length);

    if (guard.ok) {
      return {
        text,
        ok: true,
        blocks,
        percent: cleanerLossRatio(assembled, text),
        version,
        maxTokens: CLEANER_MAX_TOKENS,
      };
    }

    lastError = guard.reason ?? "очистка не прошла guard";
    lastDiff = raw;
  }

  // Исчерпаны ретраи — откат на оригинальный assembled-промпт (сигнал ошибки: ok=false).
  return { text: assembled, ok: false, blocks: [], version, maxTokens: CLEANER_MAX_TOKENS };
}
