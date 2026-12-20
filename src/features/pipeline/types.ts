
import type { BundleResult, Trace } from "@/features/retrieval";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { GeneratedPostMeta, GenerationResult, Pillar, PromptFileRef } from "@/features/generation/BodyGeneration/types/generation.types";
import type { GenerateTitleFn } from "@/features/generation/title/types/title.types";
import type { RunGenerationInput, RunGenerationOutput } from "@/features/generation/Generation";
import type { EvalContext } from "@/features/generation/Generation/steps/cleaner/types";
import type { RunValidationInput, RunValidationOutput, ValidationDeps } from "@/features/validation/Validation/types/validation-flow.types";
import type { RegenerationDeps, RunRegenerationInput, RunRegenerationOutput } from "@/features/regeneration/types/regeneration.types";
import type { PunctuationDeps, RunPunctuationInput, RunPunctuationOutput } from "@/features/punctuation/types/punctuation.types";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { CostStep, PipelineObserver, RunMode } from "./events";

// Из ответа EvalKit в cleaner уходит только смысловая часть: метрики + reasoning.
// Модель/cost/reportPath/error — служебные, cleaner-у не нужны.
export function toEvalContext(result: EvalResult | null): EvalContext | null {
  if (!result?.ok || !result.metrics || !result.reasoning) return null;
  return { metrics: result.metrics, reasoning: result.reasoning };
}

export type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
export type { CostStep, PipelineEvent, PipelineObserver, RunMode, RunStep } from "./events";

export interface PipelineDeps {
  // Режим прогона (для события run_start). По умолчанию "exact".
  mode?: RunMode;

  onEvent?: PipelineObserver;
  pickAnchor?: (pillar: Pillar) => Promise<string>;
  retrieve?: (input: { anchorId: string; trace?: boolean }) => Promise<BundleResult>;
  eval?: (result: BundleResult, trace: Trace | null, pipelineRunId?: string | null) => Promise<EvalResult | null>;
  createRun?: (meta: { pillar: Pillar; anchorId: string }) => Promise<string>;
  updateRun?: (
    id: string,
    patch: { status?: "pending" | "retrieved" | "evaluated" | "generated" | "failed"; error?: string | null; topic?: string | null; format?: string | null },
  ) => Promise<void>;
  recordCost?: (runId: string, step: CostStep, cost: number) => Promise<void>;
  saveBundle?: (pipelineRunId: string, bundle: BundleResult) => Promise<void>;
  chat?: ChatFn;
  runGeneration?: (input: RunGenerationInput, deps?: import("@/features/generation/Generation/types/generation-flow.types").GenerationDeps) => Promise<RunGenerationOutput>;
  save?: (meta: GeneratedPostMeta, result: GenerationResult) => Promise<string>;
  // Shadow-валидация после G7 (аналитик): необязательный DI-слот в стиле cache/retrieve.
  runValidation?: (input: RunValidationInput, deps?: ValidationDeps) => Promise<RunValidationOutput>;
  // Этап перегенерации после валидации (1 проход): необязательный DI-слот.
  runRegeneration?: (input: RunRegenerationInput, deps?: RegenerationDeps) => Promise<RunRegenerationOutput>;
  // Этап орфографии и пунктуации (подстраховочный, между regeneration и title): необязательный DI-слот.
  runPunctuation?: (input: RunPunctuationInput, deps?: PunctuationDeps) => Promise<RunPunctuationOutput>;
  // Финальный шаг генерации заголовка по итоговому тексту (после Punctuation).
  generateTitle?: GenerateTitleFn;
  loadTitleFiles?: () => Promise<Map<string, string>>;
  loadTitleRefs?: () => Promise<PromptFileRef[]>;
  savePostTitle?: (generatedPostId: string, title: string) => Promise<void>;
}

export interface PipelineOutput {
  id: string;
  anchorId: string;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  result: GenerationResult;
  // Результат Shadow-валидации (аддитивно, обратно совместимо — потребители игнорируют).
  validation?: RunValidationOutput;
  // Результат этапа перегенерации после валидации.
  regeneration?: RunRegenerationOutput;
  // Результат этапа орфографии и пунктуации.
  punctuation?: RunPunctuationOutput;
}