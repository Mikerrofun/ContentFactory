// Контракты cleaner-шага (G2): diff-блоки, применение, guard, зависимости.
import type { EvalMetrics, JudgeScores } from "@/features/retrieval/eval/types";
import type { ChatFn, ChatMessage } from "../../../BodyGeneration/lib/chat-types";

// Смысловая часть ответа EvalKit по бандлу: метрики + reasoning судьи по шкалам.
// Модель/cost/error cleaner-у не передаются — это не про чистку бандла.
export interface EvalContext {
  metrics: EvalMetrics;
  reasoning: Record<keyof JudgeScores, string>;
}

// Fail-fast без EvalKit: контекст отсутствует или метрики/reasoning пустые → явный throw
// до первого LLM-вызова (cleaner «вслепую» не чистит).
export function assertEvalContext(ctx: EvalContext | null | undefined): asserts ctx is EvalContext {
  if (!ctx || !ctx.metrics || !ctx.reasoning) {
    throw new Error("cleaner: отсутствует EvalKit-контекст (метрики/reasoning) — генерация невозможна без eval");
  }
}

// Один SEARCH/REPLACE блок (формат Aider).
export interface DiffBlock {
  search: string; // дословный кусок оригинала
  replace: string; // на что заменить (пусто = удалить)
}

// Результат применения блоков к оригиналу.
export interface ApplyResult {
  text: string; // промпт после применения блоков
  rejected: number; // сколько блоков не найдено/отклонено
  applied: DiffBlock[]; // реально применённые блоки
  rejectedBlocks: DiffBlock[]; // ненайденные/отклонённые блоки (для адресного stateful-ретрая)
}

// Результат проверки guard.
export interface GuardResult {
  ok: boolean;
  reason?: string; // текст ошибки для следующего diff-запроса
}

// Результат cleaner: ok=false → откат (prompt не пишем, cleanPrompt = assembled).
// v3: блоки правок + доля потери по секции 01 (floor до целого %, см. cleanerLossRatio)
// + версия промпт-файла + maxTokens (для UI, не в БД).
export interface CleanerResult {
  text: string;
  ok: boolean;
  blocks?: DiffBlock[]; // применённые SEARCH/REPLACE блоки (что поменял)
  percent?: number; // доля потери длины секции 01 (0..1, floor до %); только при ok
  version?: string; // fileVersion микропромпта cleaner
  maxTokens?: number; // лимит вывода cleaner
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  goodCost?: number;
  error?: string | null;
}

export interface CleanerDeps {
  // Готовый собранный промпт в памяти (из runGeneration) — если передан, loadPromptDraft не вызывается.
  assembledPrompt?: string;
  // Читает уже записанный promptDraft из GeneratedPost (fallback, если assembledPrompt не передан).
  loadPromptDraft?: (generatedPostId: string) => Promise<string>;
  loadCleanerPrompt?: () => Promise<{ text: string; version: string }>;
  chat: ChatFn;
}

export type CleanerFn = (
  generatedPostId: string,
  chat: ChatFn,
  evalContext: EvalContext,
  deps?: Partial<CleanerDeps>,
  anchorContext?: string,
) => Promise<CleanerResult>;

// Разделение тела секции 01 на неизменяемый префикс с якорем и редактируемую часть бандла.
export interface SplitBundleBody {
  anchorPrefix: string; // от начала секции 01 до "=== КОНЕЦ ЯКОРЯ ===" включительно ("" если маркера нет)
  editableBundle: string; // всё после маркера конца якоря (то, что можно чистить)
}

export interface CleanerMessageInput {
  anchorContext?: string; // read-only контекст якоря (тема + текст якоря)
  bundleBody: string; // редактируемая часть бандла (без якоря; при stateful-ретрае — уже обновлённая)
  evalContext: EvalContext;
  cleanerPrompt: string;
  error: string | null;
  lastDiff: string | null;
  rejectedBlocks?: DiffBlock[]; // несовпавшие блоки при stateful-ретрае (уже применённые не передаём)
}

export type BuildCleanerMessages = (input: CleanerMessageInput) => ChatMessage[];
