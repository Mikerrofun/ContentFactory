// G2. cleaner: чистит дубли/противоречия в инструкциях собранного промпта.
// Промпт НЕ собираем заново — читаем уже записанный GeneratedPost.promptDraft из БД.
// Микропромпт чистильщика — из PromptGenerationsFiles (CLEANER_PROMPT_FILE).
// withRetry — внутри chatWithFallback; ошибку (пустой ответ) передаём в следующий user-message.
import { prisma } from "@/db/prisma";
import { withRetry } from "@/shared/lib/net/with-retry";
import { CLEANER_MAX_ATTEMPTS, CLEANER_PROMPT_FILE } from "../../config/generation.config";
import { buildCleanerMessages } from "./prompt";
import type { CleanerDeps } from "./types";

async function loadPromptDraft(generatedPostId: string): Promise<string> {
  const row = await prisma.generatedPost.findUnique({
    where: { id: generatedPostId },
    select: { promptDraft: true },
  });
  if (!row?.promptDraft) throw new Error(`GeneratedPost ${generatedPostId} не содержит promptDraft`);
  return row.promptDraft;
}

async function loadCleanerPrompt(): Promise<string> {
  const row = await prisma.promptGenerationsFiles.findUnique({
    where: { name: CLEANER_PROMPT_FILE },
    select: { text: true },
  });
  if (!row) throw new Error(`Промпт-файл ${CLEANER_PROMPT_FILE} не найден в БД`);
  return row.text;
}

export async function cleanPrompt(
  generatedPostId: string,
  chat: CleanerDeps["chat"],
  deps: Partial<CleanerDeps> = {},
): Promise<string> {
  const loadDraft = deps.loadPromptDraft ?? loadPromptDraft;
  const loadMicro = deps.loadCleanerPrompt ?? loadCleanerPrompt;

  const [assembled, cleanerPrompt] = await Promise.all([loadDraft(generatedPostId), loadMicro()]);

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= CLEANER_MAX_ATTEMPTS; attempt += 1) {
    const messages = buildCleanerMessages({ assembled, cleanerPrompt, error: lastError });
    const llm = await withRetry(() => chat(messages), { attempts: 3, backoffMs: 1500 });
    const clean = llm.text.trim();
    if (clean.length > 0) return clean;
    lastError = "Очищенный промпт пустой. Верни непустой очищенный промпт без обёрток.";
  }
  throw new Error("cleaner: не удалось получить непустой очищенный промпт");
}