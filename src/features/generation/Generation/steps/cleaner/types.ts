// Контракты cleaner-шага (G2): diff-блоки, применение, guard, зависимости.
import type { ChatFn, ChatMessage } from "../../../BodyGeneration/lib/chat-types";

// Один SEARCH/REPLACE блок (формат Aider).
export interface DiffBlock {
  search: string; // дословный кусок оригинала
  replace: string; // на что заменить (пусто = удалить)
}

// Результат применения блоков к оригиналу.
export interface ApplyResult {
  text: string; // промпт после применения блоков
  rejected: number; // сколько блоков не найдено/отклонено
}

// Результат проверки guard.
export interface GuardResult {
  ok: boolean;
  reason?: string; // текст ошибки для следующего diff-запроса
}

// Результат cleaner: ok=false → откат (prompt не пишем, cleanPrompt = assembled).
export interface CleanerResult {
  text: string;
  ok: boolean;
}

export interface CleanerDeps {
  // Читает уже записанный promptDraft из GeneratedPost (не собирает промпт заново).
  loadPromptDraft?: (generatedPostId: string) => Promise<string>;
  loadCleanerPrompt?: () => Promise<string>;
  chat: ChatFn;
}

export type CleanerFn = (generatedPostId: string, chat: ChatFn, deps?: Partial<CleanerDeps>) => Promise<CleanerResult>;

export interface CleanerMessageInput {
  assembled: string;
  cleanerPrompt: string;
  error: string | null;
  lastDiff: string | null;
}

export type BuildCleanerMessages = (input: CleanerMessageInput) => ChatMessage[];