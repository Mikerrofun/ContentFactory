// Типы этапа орфографии и пунктуации (Punctuation).
import type { ChatFn } from "@/shared/lib/llm/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

export type PunctuationCategory = "punctuation" | "orthography" | "typography";
export type PunctuationSource = "rule" | "llm";
export type PunctuationEditStatus = "applied" | "rejected";
export type PunctuationStatus = "done" | "clean" | "failed";

export type PunctuationRejectReason =
  | "invalid_paragraph"
  | "empty_find"
  | "noop"
  | "not_found"
  | "ambiguous"
  | "overlap"
  | "word_guard"
  | "dash_added"
  | "number_lock"
  | "orthography_too_far";

export interface RawLlmPunctuationEdit {
  paragraph: string;
  find: string;
  category: "punctuation" | "orthography";
  reason: string;
  replace: string;
}

export interface PunctuationEdit {
  paragraph: string; // "P1".."Pn" | "ALL"
  source: PunctuationSource;
  category: PunctuationCategory;
  status: PunctuationEditStatus;
  find: string;
  replace: string;
  reason: string;
  start?: number;
  end?: number;
  round?: number;
  rejectReason?: PunctuationRejectReason;
  rejectDetail?: string;
}

export interface PunctuationDiffSummary {
  applied: number;
  rejected: number;
  byCategory: Record<PunctuationCategory, number>;
  bySource: Record<PunctuationSource, number>;
}

export interface PunctuationDiff {
  edits: PunctuationEdit[];
  summary: PunctuationDiffSummary;
}

export interface RunPunctuationInput {
  pipelineRunId: string;
  pillar: Pillar;
  text: string;
}

export interface RunPunctuationOutput {
  punctuationRunId: string | null;
  status: PunctuationStatus;
  // Итоговый текст передаётся дальше строго в памяти (в БД не сохраняется).
  correctedText: string | null;
  diff: PunctuationDiff | null;
  errorCount: number;
  score: number | null;
  durationMs: number;
  model: string | null;
  fallback?: boolean;
  promptVersion: string | null;
  cost: number;
  goodCost?: number;
  wastedCost?: number;
  attempts: number;
  error: string | null;
}

export interface PersistPunctuationInput {
  pipelineRunId: string | null;
  pillar: Pillar;
  status: PunctuationStatus;
  diff: PunctuationDiff | null;
  errorCount: number;
  score: number | null;
  durationMs: number;
  model: string | null;
  promptVersion: string | null;
}

export interface PunctuationDeps {
  chat?: ChatFn;
  signal?: AbortSignal;
  // DI-слот загрузки промпта из PromptGenerationsFiles (по умолчанию loadPunctuationPrompt).
  loadPrompt?: () => Promise<{ text: string; version: string }>;
  // DI-слот записи результата в PunctuationRun (по умолчанию savePunctuationRun).
  persist?: (input: PersistPunctuationInput) => Promise<string | null>;
}
