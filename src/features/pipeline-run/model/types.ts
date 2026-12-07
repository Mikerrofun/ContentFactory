// Типы стора/шагов/событий пайплайна (FSD: только типы, без логики).

export type RunMode = "exact" | "random" | "batch";
export type Pillar = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

export type StepId =
  | "bundle"
  | "eval"
  | "assembled"
  | "cleaned"
  | "drafts"
  | "judge"
  | "title"
  | "final";

export type StepStatus = "pending" | "active" | "done" | "error";
export type RunStatus = "running" | "done" | "error";

// ── Данные шагов (структурированные, без runId/type) ──

export interface PromptFileRef {
  name: string;
  version: string;
}

export interface DiffBlock {
  search: string;
  replace: string;
}

export interface TraceItem {
  id: string;
  type: string;
  score: number;
}

export interface TraceStage {
  stage: string;
  items: TraceItem[];
}

export interface ContextChunkView {
  id: string;
  type: string;
  role: string;
  score: number;
}

export interface BundleData {
  context: string;
  chunks: ContextChunkView[];
  composition: Record<string, number>;
  counters: Record<string, number>;
  proxy: { typeCoverage: number; nearDupSurvived: number };
  truncated: boolean;
  trace: TraceStage[] | null;
  cost: number;
}

export interface EvalData {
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

export interface AssembledData {
  promptFiles: PromptFileRef[];
  cost: number;
}

export interface CleanedData {
  ok: boolean;
  percent: number | null;
  version: string | null;
  maxTokens: number;
  blocks: DiffBlock[];
  cost: number;
}

export interface DraftView {
  label: string;
  angleId: string;
  pillars: string[];
  text: string;
  temperature: number;
  instruction: string;
  model: string;
  fallback: boolean;
}

export interface DraftsData {
  legend: Record<string, string[]>;
  drafts: DraftView[];
  cost: number;
}

export interface JudgeStepView {
  step: number;
  leftLabel: string;
  rightLabel: string;
  winnerLabel: string;
  justification: string;
  cost?: number;
}

export interface JudgeData {
  winnerLabel: string;
  promptFileVersion: string;
  steps: JudgeStepView[];
  cost: number;
}

export interface TitleData {
  title: string;
  model: string;
  files: PromptFileRef[];
  cost: number;
}

export interface FinalData {
  title: string;
  body: string;
  model: string;
  fallback: boolean;
  status: "done";
  cost: number;
  totalCost: number;
}

export type StepDataMap = {
  bundle: BundleData;
  eval: EvalData;
  assembled: AssembledData;
  cleaned: CleanedData;
  drafts: DraftsData;
  judge: JudgeData;
  title: TitleData;
  final: FinalData;
};

export interface RunState {
  runId: string;
  mode: RunMode;
  pillar: Pillar;
  anchorId: string | null;
  status: RunStatus;
  error: string | null;
  totalCost: number;
  steps: Partial<StepDataMap>;
  stepStatus: Record<StepId, StepStatus>;
}

export type ExpandedState = Record<string, Record<string, boolean>>;

export interface StoreSnapshot {
  runs: Record<string, RunState>;
  expanded: ExpandedState;
}

// ── События SSE (зеркало бэкенд-контракта) ──

export type SSEEvent =
  | { type: "run_start"; runId: string; mode: RunMode; pillar: Pillar; anchorId: string }
  | ({ type: "bundle"; runId: string } & BundleData)
  | ({ type: "eval"; runId: string } & EvalData)
  | ({ type: "assembled"; runId: string } & AssembledData)
  | ({ type: "cleaned"; runId: string } & CleanedData)
  | ({ type: "drafts"; runId: string } & DraftsData)
  | ({ type: "judge"; runId: string } & JudgeData)
  | ({ type: "title"; runId: string } & TitleData)
  | ({ type: "done"; runId: string } & FinalData)
  | { type: "error"; runId: string; step: string; message: string };

// ── Якоря (для лаунчера) ──

export interface AnchorMeta {
  id: string;
  type: string;
  topic: string | null;
  pillars: string[];
  depletion: number;
}

export type AnchorsByPillar = Record<Pillar, AnchorMeta[]>;

export interface StartRunsInput {
  mode: RunMode;
  pillar: Pillar;
  anchorIds?: string[];
  count?: number;
}