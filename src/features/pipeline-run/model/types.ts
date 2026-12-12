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
  | "endToEndGeneration";

export type StepStatus = "pending" | "active" | "done" | "error";
export type RunStatus = "running" | "done" | "error";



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
  proxy: {
    typeCoverage: number;
    perType: Record<string, number>;
    nearDupSurvived: number;
    paragraphDupSurvived: number;
  };
  truncated: boolean;
  trace: TraceStage[] | null;
}

export interface EvalData {
  coherence: number | null;
  coverage: number | null;
  legibility: number | null;
  noise: number | null;
  composite: number | null;
  reasoning: Record<string, string> | null;
  judgeModel: string | null;
  error: string | null;
}

export interface AssembledData {
  promptFiles: PromptFileRef[];
}

export interface CleanedData {
  ok: boolean;
  percent: number | null;
  version: string | null;
  maxTokens: number;
  blocks: DiffBlock[];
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
}

export interface TitleData {
  title: string;
  model: string;
  files: PromptFileRef[];
}

export interface EndToEndGenerationData {
  title: string;
  body: string;
  model: string;
  fallback: boolean;
  status: "done";
}

export type StepCosts = Partial<Record<"eval" | "cleaned" | "drafts" | "judge" | "title", number>>;

export type StepDataMap = {
  bundle: BundleData;
  eval: EvalData;
  assembled: AssembledData;
  cleaned: CleanedData;
  drafts: DraftsData;
  judge: JudgeData;
  title: TitleData;
  endToEndGeneration: EndToEndGenerationData;
};

export interface RunState {
  runId: string;
  mode: RunMode;
  pillar: Pillar;
  anchorId: string | null;
  status: RunStatus;
  error: string | null;
  costs: StepCosts;
  steps: Partial<StepDataMap>;
  stepStatus: Record<StepId, StepStatus>;
}

export type ExpandedState = Record<string, Record<string, boolean>>;

export interface StoreSnapshot {
  runs: Record<string, RunState>;
  expanded: ExpandedState;
}

// SSE — зеркало бэкенд-контракта (без цены: costs приходят GET'ом).

export type SSEEvent =
  | { type: "run_start"; runId: string; mode: RunMode; pillar: Pillar; anchorId: string }
  | ({ type: "bundle"; runId: string } & BundleData)
  | ({ type: "eval"; runId: string } & EvalData)
  | ({ type: "assembled"; runId: string } & AssembledData)
  | ({ type: "cleaned"; runId: string } & CleanedData)
  | ({ type: "drafts"; runId: string } & DraftsData)
  | ({ type: "judge"; runId: string } & JudgeData)
  | ({ type: "title"; runId: string } & TitleData)
  | ({ type: "done"; runId: string } & EndToEndGenerationData)
  | { type: "error"; runId: string; step: string; message: string };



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