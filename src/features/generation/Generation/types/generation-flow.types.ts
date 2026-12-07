// Контракты шага Generation (G1..G7). Чистые структуры — без БД/сети.
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type {
  AssembledPrompt,
  GenerationInput,
  Pillar,
  PostType,
  PromptFileRef,
  PromptSection,
} from "../../BodyGeneration/types/generation.types";
import type { GenerateTitleFn } from "../../title/types/title.types";
import type { CleanerResult, EvalContext } from "../steps/cleaner/types";
import type { JudgeStepRecord } from "../steps/judge/types";
import type { ChatTempFn } from "../steps/multi/types";
import type { PipelineObserver } from "@/features/pipeline/events";

// Статус шага Generation (совпадает с enum GeneratedPostStatus в schema.prisma).
export type GeneratedPostStatus =
  | "pending"
  | "assembled"
  | "cleaned"
  | "drafted"
  | "judged"
  | "titled"
  | "done"
  | "failed";

// Один черновик тела (G3): метка + текст + параметры генерации + фактическая модель.
export interface Draft {
  label: "1" | "2" | "3";
  text: string;
  temperature: number;
  instruction: string;
  // Угол (id) и его 2 пиллара — из пула DRAFT_ANGLES (для аудита/легенды).
  angleId: string;
  pillars: string[];
  // Модель, которая реально сгенерировала драфт (основная или fallback).
  model: string;
  fallback: boolean;
}

// Состояние прогона Generation, прокидывается G1→G7.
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

// Вход шага Generation (G1..G7).
export interface RunGenerationInput {
  pipelineRunId: string | null;
  pillar: Pillar;
  anchorId: string;
  topic: string | null;
  format: string | null;
  description: string;
  bundle: BundleResult;
  trace?: boolean;
  // Заключение eval по бандлу (из pipeline, до генерации) — прокидывается в cleaner.
  evalResult?: EvalContext | null;
}

// Выход шага Generation.
export interface RunGenerationOutput {
  generatedPostId: string;
  title: string;
  body: string;
  model: string;
  fallback: boolean;
}

// DI-зависимости шага Generation.
export interface GenerationDeps {
  chat?: ChatFn;
  chatTemp?: ChatTempFn;
  // Cleaner-вызов (свой кейс cleaner из реестра).
  chatCleaner?: ChatFn;
  // Наблюдатель событий прогона (SSE). Опциональный.
  onEvent?: PipelineObserver;
  // G1: сборка промпта (по умолчанию assembleStep).
  assemble?: (input: GenerationInput) => Promise<string>;
  // G2: cleaner читает promptDraft из БД по id; ok=false → откат (prompt не пишем).
  cleanPrompt?: (generatedPostId: string, chat: ChatFn, deps?: { evalResult?: EvalContext | null }) => Promise<CleanerResult>;
  generateDrafts?: (cleanPrompt: string, chatTemp: ChatTempFn, pillar: Pillar, seed?: string) => Promise<Draft[]>;
  judge?: (drafts: Draft[], chat: ChatFn) => Promise<{ winner: Draft; steps: JudgeStepRecord[]; promptFileVersion: string; cost: number }>;
  generateTitle?: GenerateTitleFn;
  loadTitleFiles?: () => Promise<Map<string, string>>;
  loadTitleRefs?: () => Promise<PromptFileRef[]>;
  // G1: createGeneratedPost пишет promptDraft + status=assembled.
  createGeneratedPost?: (meta: {
    pipelineRunId: string | null;
    type: PostType;
    anchorId: string;
    topic: string | null;
    format: string | null;
    promptDraft: string;
  }) => Promise<string>;
  // Запись промптов/статуса (G2 prompt, промежуточные статусы).
  persistPrompts?: (
    generatedPostId: string,
    patch: { prompt?: string; status?: GeneratedPostStatus },
  ) => Promise<void>;
  // G7: финальные поля тела/заголовка + status=done.
  saveResult?: (
    generatedPostId: string,
    result: { title: string; body: string; model: string; fallback: boolean; status?: GeneratedPostStatus },
  ) => Promise<void>;
}

export type { AssembledPrompt, GenerationInput, Pillar, PostType, PromptSection };
