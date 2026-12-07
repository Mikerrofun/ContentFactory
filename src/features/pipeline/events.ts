// Контракт событий прогона (SSE). Чистые структуры — без БД/сети.
// Бэкенд эмитит после каждого шага; фронт копит по runId (мультиплекс в одном стриме).
import type {
  Composition,
  ContextChunk,
  Counters,
  ProxyMetrics,
  Trace,
} from "@/features/retrieval";
import type { PromptFileRef } from "@/features/generation/BodyGeneration/types/generation.types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { Draft } from "@/features/generation/Generation/types/generation-flow.types";
import type { JudgeStepRecord } from "@/features/generation/Generation/steps/judge/types";
import type { DiffBlock } from "@/features/generation/Generation/steps/cleaner/types";

export type RunMode = "exact" | "random" | "batch";

export type RunStep =
  | "bundle"
  | "eval"
  | "assembled"
  | "cleaned"
  | "drafts"
  | "judge"
  | "title"
  | "final";

export interface RunStartEvent {
  type: "run_start";
  runId: string;
  mode: RunMode;
  pillar: Pillar;
  anchorId: string;
}

export interface BundleEvent {
  type: "bundle";
  runId: string;
  context: string;
  chunks: ContextChunk[];
  composition: Composition;
  counters: Counters;
  proxy: ProxyMetrics;
  truncated: boolean;
  trace: Trace | null;
  cost: number;
}

export interface EvalEvent {
  type: "eval";
  runId: string;
  coherence: number | null;
  coverage: number | null;
  legibility: number | null;
  noise: number | null;
  composite: number | null;
  reasoning: Record<string, string> | null;
  judgeModel: string | null;
  cost: number;
  error: string | null;
}

export interface AssembledEvent {
  type: "assembled";
  runId: string;
  promptFiles: PromptFileRef[];
  cost: number;
}

export interface CleanedEvent {
  type: "cleaned";
  runId: string;
  ok: boolean;
  percent: number | null;
  version: string | null;
  maxTokens: number;
  blocks: DiffBlock[];
  cost: number;
}

export interface DraftsEvent {
  type: "drafts";
  runId: string;
  legend: Record<string, string[]>;
  drafts: Draft[];
  cost: number;
}

export interface JudgeEvent {
  type: "judge";
  runId: string;
  winnerLabel: string;
  promptFileVersion: string;
  steps: JudgeStepRecord[];
  cost: number;
}

export interface TitleEvent {
  type: "title";
  runId: string;
  title: string;
  model: string;
  files: PromptFileRef[];
  cost: number;
}

export interface DoneEvent {
  type: "done";
  runId: string;
  title: string;
  body: string;
  model: string;
  fallback: boolean;
  status: "done";
  cost: number;
  totalCost: number;
}

export interface ErrorEvent {
  type: "error";
  runId: string;
  step: RunStep | "run";
  message: string;
}

export type PipelineEvent =
  | RunStartEvent
  | BundleEvent
  | EvalEvent
  | AssembledEvent
  | CleanedEvent
  | DraftsEvent
  | JudgeEvent
  | TitleEvent
  | DoneEvent
  | ErrorEvent;

// Наблюдатель событий прогона (опциональный; обратно совместимо).
export type PipelineObserver = (evt: PipelineEvent) => void;