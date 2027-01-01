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
import type { PunctuationDiff, PunctuationStatus } from "@/features/punctuation/types/punctuation.types";
import type { StepCostsMap } from "@/shared/lib/costs";
import type { TextPassport } from "@/features/validation/Validation/steps/analyst/types";
import type { CheckerEntry } from "@/features/validation/Validation/steps/checkers/types";
import type { ValidationVerdict } from "@/features/validation/Validation/steps/checkers/verdict";
import type { ValidationSummary } from "@/features/validation/Validation/steps/synthesizer/types";

export type RunMode = "exact" | "random" | "batch";

export type RunStep =
  | "bundle"
  | "eval"
  | "assembled"
  | "cleaned"
  | "drafts"
  | "judge"
  | "validation"
  | "regeneration"
  | "validation_after"
  | "punctuation"
  | "title"
  | "final"
  | "depletion";

export type CostStep = "eval" | "cleaned" | "drafts" | "judge" | "validation" | "regeneration" | "punctuation" | "title";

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
  error: string | null;
}

export interface AssembledEvent {
  type: "assembled";
  runId: string;
  promptFiles: PromptFileRef[];
}

export interface CleanedEvent {
  type: "cleaned";
  runId: string;
  ok: boolean;
  percent: number | null;
  version: string | null;
  maxTokens: number;
  blocks: DiffBlock[];
}

export interface DraftsEvent {
  type: "drafts";
  runId: string;
  legend: Record<string, string[]>;
  drafts: Draft[];
}

export interface JudgeEvent {
  type: "judge";
  runId: string;
  winnerLabel: string;
  promptFileVersion: string;
  steps: JudgeStepRecord[];
}

export interface TitleEvent {
  type: "title";
  runId: string;
  title: string;
  model: string;
  files: PromptFileRef[];
}

// Shadow-валидация после G7: несёт наличие паспорта/модель/ошибку, цену — никогда
// (цены читаются через GET /api/pipeline/run?id=, контракт SSE без cost).
export interface ValidatedEvent {
  type: "validated";
  runId: string;
  model: string | null;
  hasPassport: boolean;
  error: string | null;
}

// Подэтапы валидации в порядке выполнения: аналитик, пять чекеров, затем синтезатор.
export type ValidationStepId =
  | "analyst"
  | "groundedness"
  | "compliance"
  | "voice_tone"
  | "ai_tells"
  | "structure"
  | "synthesizer";

// Сигнал «статус подэтапа изменился»: данные (модель/цена/паспорт/чек) фронт читает
// из ValidationRun (analysis/checks) через GET /api/validation, в событии их нет.
export interface ValidationStepEvent {
  type: "validation_step";
  runId: string;
  step: ValidationStepId;
  status: "started" | "done" | "error";
  error?: string | null;
}

// Этап перегенерации после валидации (без цены, по контракту SSE: costs читаются GET'ом).
export interface RegeneratedEvent {
  type: "regenerated";
  runId: string;
  status: "done" | "skipped" | "failed";
  mode: "surgical" | "deep" | null;
  model: string | null;
  hasText: boolean;
  error: string | null;
}

// Временный dev-чек повторной валидации после Regeneration: в БД не пишется и с PipelineRun не связывается,
// поэтому все данные для живого ValidationBlock едут напрямую в SSE-событии (как в PunctuatedEvent).
export interface ValidationAfterEvent {
  type: "validation_after";
  runId: string;
  status: "started" | "done" | "error";
  model: string | null;
  verdict: ValidationVerdict | null;
  passport: TextPassport | null;
  checks: CheckerEntry[];
  summary: ValidationSummary | null;
  costs: StepCostsMap<ValidationStepId> | null;
  error: string | null;
}

// Этап орфографии и пунктуации (без цены, по контракту SSE: costs читаются GET'ом).
// Пока таблица PunctuationRun не подключена, diff и promptVersion едут напрямую в событии для живого UI.
export interface PunctuatedEvent {
  type: "punctuated";
  runId: string;
  status: PunctuationStatus;
  score: number | null;
  errorCount: number;
  durationMs: number;
  model: string | null;
  promptVersion: string | null;
  diff: PunctuationDiff | null;
  error: string | null;
}

// Этап расчёта износа чанков после финализации прогона (строго без cost: цены и детали читаются GET'ом).
export interface DepletionEvent {
  type: "depletion";
  runId: string;
  depletionRunId: string | null;
  status: "done" | "failed";
  entriesCount: number;
  error: string | null;
}

export interface DoneEvent {
  type: "done";
  runId: string;
  title: string;
  body: string;
  model: string;
  fallback: boolean;
  status: "done";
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
  | ValidatedEvent
  | ValidationStepEvent
  | RegeneratedEvent
  | ValidationAfterEvent
  | PunctuatedEvent
  | DepletionEvent
  | TitleEvent
  | DoneEvent
  | ErrorEvent;

// Наблюдатель событий прогона (опциональный; обратно совместимо).
export type PipelineObserver = (evt: PipelineEvent) => void;
