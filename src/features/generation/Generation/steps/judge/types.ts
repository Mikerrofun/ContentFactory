// Контракты judge-шага (G4/G5). Чистые структуры — без БД/сети.
import type { Draft } from "../../types/generation-flow.types";
import type { ChatFn } from "../../../BodyGeneration/lib/chat-types";

export const WINNER_PROBLEM_CATEGORIES = [
  "liveliness",
  "ai_pattern",
  "phrasing",
  "structure",
  "overload",
  "ending",
  "tone",
  "other",
] as const;

export type WinnerProblemCategory = (typeof WINNER_PROBLEM_CATEGORIES)[number];

export interface WinnerSpecificProblem {
  where: string;
  quote: string;
  category: WinnerProblemCategory;
  issue: string;
}

export interface WinnerProblemsSummary {
  specific: WinnerSpecificProblem[];
  general_notes: string[];
}

export interface WinnerSummaryResult {
  summary: WinnerProblemsSummary | null;
  cost: number;
  goodCost: number;
  model: string | null;
  fallback: boolean;
  attempts: number;
  error: string | null;
}

// Запись шага сравнения (G5) для DraftJudgeStep.
export interface JudgeStepRecord {
  step: number;
  leftLabel: string;
  rightLabel: string;
  // Заполняется только на шаге 4 (тай-брейк на троих): порядок показа драфтов модели.
  thirdLabel?: string | null;
  winnerLabel: string;
  justification: string;
  // Стоимость LLM-вызова шага (USD; free → 0).
  cost?: number;
  goodCost?: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
}

// Вход одного judge-вызова (сравнение двух драфтов).
export interface JudgeStepInput {
  basePrompt: string;
  rules: string;
  left: Draft;
  right: Draft;
  // Слот самообучения (на будущее); сейчас пустой.
  preferences?: string;
}

// Вход тай-брейка (шаг 4 при цикле 1 : 1 : 1). Прошлые justification не передаются.
export interface JudgeTiebreakerInput {
  tiebreakerPrompt: string;
  rules: string;
  drafts: readonly [Draft, Draft, Draft];
  preferences?: string;
}

// Результат judge-шага (G4+G5): победитель + все шаги + версия правил + стоимость.
export interface JudgeResult {
  winner: Draft;
  steps: JudgeStepRecord[];
  promptFileVersion: string;
  cost: number;
  goodCost?: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  winnerProblemsSummary?: WinnerProblemsSummary | null;
  summaryCost?: number;
  summaryGoodCost?: number;
  summaryModel?: string | null;
  summaryFallback?: boolean;
  summaryAttempts?: number;
  summaryError?: string | null;
}

// DI-зависимости judge.
export interface JudgeDeps {
  loadRules?: () => Promise<{ rules: string; version: string }>;
  loadBasePrompt?: () => Promise<string>;
  loadTiebreakerPrompt?: () => Promise<string>;
  loadSummaryPrompt?: () => Promise<string>;
  chat?: ChatFn;
  chatSummary?: ChatFn;
  createDraftJudge?: (meta: {
    generatedPostId: string;
    promptFileVersion: string;
    drafts: Draft[];
  }) => Promise<string>;
  saveStep?: (draftJudgeId: string, step: JudgeStepRecord) => Promise<void>;
  setWinner?: (
    draftJudgeId: string,
    winnerLabel: string,
    meta?: {
      winnerAngleId?: string | null;
      winnerInstruction?: string | null;
      winnerProblemsSummary?: WinnerProblemsSummary | null;
    },
  ) => Promise<void>;
  saveWinnerSummary?: (
    draftJudgeId: string,
    summary: WinnerProblemsSummary | null,
  ) => Promise<void>;
}