// Контракты Generation (G1..G7).
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type {
  AssembledPrompt,
  GenerationInput,
  Pillar,
  PostType,
  PromptSection,
} from "../../BodyGeneration/types/generation.types";
import type { CleanerResult, EvalContext } from "../steps/cleaner/types";
import type { JudgeStepRecord } from "../steps/judge/types";
import type { ChatTempFn } from "../steps/multi/types";
import type { CostStep, PipelineObserver } from "@/features/pipeline/events";
import type { StepCostValue } from "@/shared/lib/costs";
import type { PipelineStepError } from "@/shared/lib/step-errors";
import type { DraftAngle } from "@/features/prompts";

// Подмножество enum GeneratedPostStatus в schema.prisma (значение "titled" в БД оставлено без миграции).
export type GeneratedPostStatus =
  | "pending"
  | "assembled"
  | "cleaned"
  | "drafted"
  | "judged"
  | "done"
  | "failed";


export interface Draft {
  label: "1" | "2" | "3";
  text: string;
  temperature: number;
  instruction: string;
  angleId: string;
  pillars: string[];
  model: string;
  fallback: boolean;
}


export interface FlowState {
  pipelineRunId: string | null;
  generatedPostId: string | null;
  input: GenerationInput;
  bundle: BundleResult;
  assembledPrompt?: string;
  cleanPrompt?: string;
  drafts?: Draft[];
  winner?: Draft;
}


export interface RunGenerationInput {
  pipelineRunId: string | null;
  pillar: Pillar;
  anchorId: string;
  topic: string | null;
  format: string | null;
  description: string;
  bundle: BundleResult;
  trace?: boolean;
  // Смысловая часть ответа EvalKit (метрики + reasoning) — обязательна для cleaner (G2).
  // Без неё runGeneration падает явно до G2 (fail-fast, см. assertEvalContext).
  evalContext: EvalContext;
}


export interface RunGenerationOutput {
  generatedPostId: string;
  body: string;
  model: string;
  fallback: boolean;
}


export interface GenerationDeps {
  chat?: ChatFn;
  chatTemp?: ChatTempFn;

  chatCleaner?: ChatFn;

  signal?: AbortSignal;
  onEvent?: PipelineObserver;
  onStepError?: (error: PipelineStepError) => void;
  recordCost?: (step: CostStep, cost: StepCostValue) => Promise<void>;
  loadDraftAngles?: () => Promise<DraftAngle[]>;

  assemble?: (input: GenerationInput) => Promise<string>;

  cleanPrompt?: (
    generatedPostId: string,
    chat: ChatFn,
    evalContext: EvalContext,
    anchorContext?: string,
    assembledPrompt?: string,
  ) => Promise<CleanerResult>;
  generateDrafts?: (
    cleanPrompt: string,
    chatTemp: ChatTempFn,
    pillar: Pillar,
    seed?: string,
    anglesPool?: readonly DraftAngle[],
  ) => Promise<Draft[]>;
  judge?: (
    drafts: Draft[],
    chat: ChatFn,
  ) => Promise<{
    winner: Draft;
    steps: JudgeStepRecord[];
    promptFileVersion: string;
    cost: number;
    model?: string | null;
    fallback?: boolean;
    attempts?: number;
  }>;

  createGeneratedPost?: (meta: {
    pipelineRunId: string | null;
    type: PostType;
    anchorId: string;
    topic: string | null;
    format: string | null;
    promptDraft: string;
  }) => Promise<string>;

  persistPrompts?: (
    generatedPostId: string,
    patch: { prompt?: string; status?: GeneratedPostStatus },
  ) => Promise<void>;

  saveResult?: (
    generatedPostId: string,
    result: { body: string; model: string; fallback: boolean; status?: GeneratedPostStatus },
  ) => Promise<void>;
}

export type { AssembledPrompt, GenerationInput, Pillar, PostType, PromptSection };
