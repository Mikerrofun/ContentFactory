import type { BundleResult, Trace } from "@/features/retrieval";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { GeneratedPostMeta, GenerationResult, Pillar, PromptFileRef } from "@/features/generation/BodyGeneration/types/generation.types";
import type { GenerateTitleFn } from "@/features/generation/title/types/title.types";
import type { RunGenerationInput, RunGenerationOutput } from "@/features/generation/Generation";
import type { EvalContext } from "@/features/generation/Generation/steps/cleaner/types";
import type { RunValidationInput, RunValidationOutput, ValidationDeps } from "@/features/validation/Validation/types/validation-flow.types";
import type { RegenerationDeps, RunRegenerationInput, RunRegenerationOutput } from "@/features/regeneration/types/regeneration.types";
import type { PunctuationDeps, RunPunctuationInput, RunPunctuationOutput } from "@/features/punctuation/types/punctuation.types";
import type { DepletionDeps, DepletionInput, DepletionOutput } from "@/features/depletion/types/depletion.types";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { PromptSnapshot } from "@/shared/lib/prompt-cache";
import type { StepCostEntry } from "@/shared/lib/costs";
import type { DepletionOverlay } from "@/shared/types/depletion-overlay";
import type { CreateRunMeta, RunSource, UpdateRunPatch } from "./lib/pipeline-run";
import type { CostStep, PipelineObserver, RunMode } from "./events";

// Из ответа EvalKit в cleaner уходит только смысловая часть: метрики + reasoning.
export function toEvalContext(result: EvalResult | null): EvalContext | null {
  if (!result?.ok || !result.metrics || !result.reasoning) return null;
  return { metrics: result.metrics, reasoning: result.reasoning };
}

export type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
export type { CostStep, PipelineEvent, PipelineObserver, RunMode, RunStep } from "./events";
export type { RunSource } from "./lib/pipeline-run";

export interface PipelineDeps {
  mode?: RunMode;
  source?: RunSource;
  modelProfile?: string | null;
  doubleValidate?: boolean;
  signal?: AbortSignal;
  depletionOverlay?: DepletionOverlay;

  onEvent?: PipelineObserver;
  warmupPromptCache?: () => Promise<PromptSnapshot>;
  pickAnchor?: (pillar: Pillar, alpha?: number, depletionOverlay?: DepletionOverlay) => Promise<string>;
  retrieve?: (input: {
    anchorId: string;
    trace?: boolean;
    signal?: AbortSignal;
    depletionOverlay?: DepletionOverlay;
  }) => Promise<BundleResult>;
  eval?: (result: BundleResult, trace: Trace | null, pipelineRunId?: string | null) => Promise<EvalResult | null>;
  createRun?: (meta: CreateRunMeta) => Promise<string>;
  updateRun?: (id: string, patch: UpdateRunPatch) => Promise<void>;
  recordCost?: (runId: string, step: CostStep, cost: StepCostEntry) => Promise<void>;
  saveBundle?: (pipelineRunId: string, bundle: BundleResult) => Promise<void>;
  chat?: ChatFn;
  runGeneration?: (
    input: RunGenerationInput,
    deps?: import("@/features/generation/Generation/types/generation-flow.types").GenerationDeps,
  ) => Promise<RunGenerationOutput>;
  save?: (meta: GeneratedPostMeta, result: GenerationResult) => Promise<string>;
  runValidation?: (input: RunValidationInput, deps?: ValidationDeps) => Promise<RunValidationOutput>;
  runRegeneration?: (input: RunRegenerationInput, deps?: RegenerationDeps) => Promise<RunRegenerationOutput>;
  runPunctuation?: (input: RunPunctuationInput, deps?: PunctuationDeps) => Promise<RunPunctuationOutput>;
  runDepletion?: (input: DepletionInput, deps?: DepletionDeps) => Promise<DepletionOutput>;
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
  result: GenerationResult;
  validation?: RunValidationOutput;
  regeneration?: RunRegenerationOutput;
  punctuation?: RunPunctuationOutput;
}
