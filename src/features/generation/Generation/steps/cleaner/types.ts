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
// v2: блоки правок + доля потери + версия промпт-файла + maxTokens (для UI, не в БД).
export interface CleanerResult {
  text: string;
  ok: boolean;
  blocks?: DiffBlock[]; // применённые SEARCH/REPLACE блоки (что поменял)
  percent?: number; // доля потери длины (0..1); только при ok
  version?: string; // fileVersion микропромпта cleaner
  maxTokens?: number; // лимит вывода cleaner
}

// Заключение eval (retrieval-judge): метрики + разбор. Прокидывается в промпт cleaner.
export interface EvalContext {
  metrics: { coherence: number; coverage: number; legibility: number; noise: number; composite: number } | null;
  reasoning: Record<string, string> | null;
}

export interface CleanerDeps {
  // Читает уже записанный promptDraft из GeneratedPost (не собирает промпт заново).
  loadPromptDraft?: (generatedPostId: string) => Promise<string>;
  loadCleanerPrompt?: () => Promise<{ text: string; version: string }>;
  // Заключение eval (может прийти промисом — pipeline запускает eval параллельно).
  evalResult?: EvalContext | null | Promise<EvalContext | null>;
  chat: ChatFn;
}

export type CleanerFn = (generatedPostId: string, chat: ChatFn, deps?: Partial<CleanerDeps>) => Promise<CleanerResult>;

export interface CleanerMessageInput {
  assembled: string;
  cleanerPrompt: string;
  error: string | null;
  lastDiff: string | null;
  // Готовый текст заключения eval (или null, если eval не передан).
  evalContext: string | null;
}

export type BuildCleanerMessages = (input: CleanerMessageInput) => ChatMessage[];
