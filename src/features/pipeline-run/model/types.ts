import type { ModelProfileId } from "@/config/model-profiles";
import type { StepErrorEntry } from "@/shared/lib/step-errors";
export type ModelProfile = ModelProfileId;
export type RunMode = "exact" | "random" | "batch";
export type Pillar = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

export type StepId =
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
  // Заполняется только на шаге 4 (тай-брейк на троих): порядок показа драфтов модели.
  thirdLabel?: string | null;
  winnerLabel: string;
  justification: string;
  cost?: number;
}

export interface JudgeData {
  winnerLabel: string;
  promptFileVersion: string;
  steps: JudgeStepView[];
  // В БД судья сохраняет угол и инструкцию победившего драфта; в живом SSE их нет.
  winnerAngleId?: string | null;
  winnerInstruction?: string | null;
}

export interface TitleData {
  title: string;
  model: string;
  files: PromptFileRef[];
}

export interface FinalData {
  title: string;
  body: string;
  model: string;
  fallback: boolean;
  status: "done";
}

// --- Валидация (главный аналитик, Shadow) ---
// Паспорт в SSE не едет: событие validated несёт только model/hasPassport/error,
// сам паспорт фронт тянет из ValidationRun (GET /api/validation?pipelineRunId=).
// Типы ниже — зеркало TextPassport из src/features/validation (фронт не импортирует бэкенд).

export interface PassportMetricsView {
  textLen: number;
  paragraphCount: number;
  paragraphs: Array<{ chars: number }>;
  avgSentenceWords: number;
  longSentenceShare: number;
  antiCount: number;
  bioCount: number;
  emotionalCount: number;
  fearClosedCount: number;
  fearClosed: string[];
  dashDensity: number;
}

export interface ParagraphPassportView {
  index: number;
  function: string;
  linkToNeighbor: string | null;
  chars: number;
}

export interface ClaimView {
  id: string;
  type: string;
  text: string;
  quote: string;
  paragraphIndex: number;
}

export interface NumberView {
  kind: string;
  value: string;
  quote: string;
  paragraphIndex: number;
}

export interface TimelineView {
  kind: string;
  quotes: string[];
  paragraphIndex: number;
}

export interface RepetitionView {
  kind: string;
  quotes: string[];
  paragraphIndexes: number[];
}

export interface VoiceObservationView {
  tag: string;
  quote: string;
  paragraphIndex: number;
}

export interface SuspiciousView {
  quote: string;
  paragraphIndex: number;
  reason: string;
}

export interface PassportView {
  summary: string;
  paragraphs: ParagraphPassportView[];
  claims: ClaimView[];
  numbers: NumberView[];
  timeline: TimelineView[];
  repetitions: RepetitionView[];
  transitions: { openings: string[]; finale: string[] };
  voiceObservations: VoiceObservationView[];
  suspicious: SuspiciousView[];
  metrics: PassportMetricsView;
}

export type ValidationVerdict = "pass" | "warn" | "fail";
export type CheckerIssueSeverity = "high" | "medium" | "low";

export interface CheckerIssueView {
  quote: string;
  paragraph?: string;
  claimId?: string;
  reason: string;
  severity: CheckerIssueSeverity;
  agreedByBoth?: boolean;
}

export interface CheckerConclusionView {
  checkerId: string;
  round: number;
  score: number;
  issues: CheckerIssueView[];
  model: string | null;
  cost: number | null;
  attempts: number | null;
  droppedQuotes: number | null;
  promptVersion: string | null;
}

export interface SynthesizedIssueView {
  paragraph: string;
  quote: string;
  claimId?: string;
  checkers: string[];
  severity: CheckerIssueSeverity;
  agreedByBoth?: boolean;
  sourceIds: string[];
  reason: string;
}

export interface SynthesizedDroppedView {
  sourceId: string;
  checkerId: string;
  quote: string;
  reason: string;
}

export interface ValidationSummaryView {
  round: number;
  inputCount: number;
  issues: SynthesizedIssueView[];
  dropped: SynthesizedDroppedView[];
  degraded: boolean;
  error: string | null;
  model: string | null;
  cost: number | null;
  promptVersion: string | null;
  attempts: number;
}

// Оболочка раунда внутри ValidationRun.analysis, ValidationRun.checks и ValidationRun.summary.
export interface ValidationEntryView {
  round: number | null;
  model: string | null;
  cost: number | null;
  promptVersion: string | null;
  passport: PassportView | null;
  checks: CheckerConclusionView[];
  summary: ValidationSummaryView | null;
  verdict: ValidationVerdict | null;
}

export type ValidationFetchState = "idle" | "loading" | "loaded" | "error";

// Подэтапы Validation в порядке выполнения: аналитик, пять чекеров, затем синтезатор.
export type ValidationStepId =
  | "analyst"
  | "groundedness"
  | "compliance"
  | "voice_tone"
  | "ai_tells"
  | "structure"
  | "synthesizer";

export type ValidationStepStatus = "pending" | "active" | "done" | "error";

// Один подэтап в живой ленте: статус + результат, как только он готов.
export interface ValidationSubStepView {
  step: ValidationStepId;
  status: ValidationStepStatus;
  model: string | null;
  cost: number | null;
  promptVersion: string | null;
  passport: PassportView | null;
  check: CheckerConclusionView | null;
  summary: ValidationSummaryView | null;
  error: string | null;
}

export interface ValidationData {
  model: string | null;
  cost: number | null;
  hasPassport: boolean;
  error: string | null;
  // Валидация упала целиком (нет результата, но есть error/stepErrors в БД).
  failed?: boolean;
  // Паспорт подгружается GET'ом по pipelineRunId; до загрузки — null + fetchState=loading.
  passport: PassportView | null;
  // Все чекеры из ValidationRun.checks; не дублируются в SSE.
  checks: CheckerConclusionView[];
  // Сводка синтезатора из ValidationRun.summary; не дублируется в SSE.
  summary: ValidationSummaryView | null;
  verdict: ValidationVerdict | null;
  promptVersion: string | null;
  // Раунд из БД (round): пока аналитика пишут только round 1.
  round: number | null;
  fetchState: ValidationFetchState;
  fetchError: string | null;
  // Подэтапы из SSE + ValidationRun (analysis/checks); у старых снапшотов — все pending.
  subSteps: Record<ValidationStepId, ValidationSubStepView>;
}

export type RegenerationStatus = "done" | "skipped" | "failed";
export type RegenerationMode = "surgical" | "deep";
export type RegenerationFetchState = "idle" | "loading" | "loaded" | "error";
export type RegenerationFixActionView =
  | "removed"
  | "rewritten"
  | "corrected_from_bundle"
  | "kept_low";

export interface RegenerationFixView {
  id: string;
  claimId?: string;
  paragraph: string;
  severity: CheckerIssueSeverity;
  action: RegenerationFixActionView;
  note: string;
}

export interface RegenerationParagraphDiffView {
  index: number;
  status: "unchanged" | "modified" | "added" | "removed";
  before: string | null;
  after: string | null;
}

export interface RegenerationDiffView {
  paragraphs: RegenerationParagraphDiffView[];
  changedParagraphs: number;
  totalParagraphs: number;
  editRatio: number;
  wordEditRatio?: number;
  lenBefore: number;
  lenAfter: number;
  antiCountBefore: number;
  antiCountAfter: number;
  usedFiles: PromptFileRef[];
}

export interface RegenerationData {
  status: RegenerationStatus;
  mode: RegenerationMode | null;
  usedFullBundle: boolean;
  oldText: string | null;
  regeneratedText: string | null;
  diff: RegenerationDiffView | null;
  fixes: RegenerationFixView[] | null;
  bestExampleIds: string[];
  model: string | null;
  promptVersion: string | null;
  hasText: boolean;
  error: string | null;
  fetchState: RegenerationFetchState;
  fetchError: string | null;
}

export type PunctuationCategoryView = "punctuation" | "orthography" | "typography";
export type PunctuationSourceView = "rule" | "llm";
export type PunctuationEditStatusView = "applied" | "rejected";
export type PunctuationStatus = "done" | "clean" | "failed";

export interface PunctuationEditView {
  paragraph: string;
  source: PunctuationSourceView;
  category: PunctuationCategoryView;
  status: PunctuationEditStatusView;
  find: string;
  replace: string;
  reason: string;
  start?: number;
  end?: number;
  round?: number;
  rejectReason?: string;
}

export interface PunctuationDiffSummaryView {
  applied: number;
  rejected: number;
  byCategory: Record<PunctuationCategoryView, number>;
  bySource: Record<PunctuationSourceView, number>;
}

export interface PunctuationDiffView {
  edits: PunctuationEditView[];
  summary: PunctuationDiffSummaryView;
}

export type PunctuationFetchState = "idle" | "loading" | "loaded" | "error";

export interface PunctuationData {
  status: PunctuationStatus;
  score: number | null;
  errorCount: number;
  durationMs: number | null;
  model: string | null;
  promptVersion: string | null;
  diff: PunctuationDiffView | null;
  error: string | null;
  fetchState?: PunctuationFetchState;
  fetchError?: string | null;
}

export type DepletionStatusView = "done" | "failed";
export type DepletionFetchState = "idle" | "loading" | "loaded" | "error";

export interface DepletionFactDiagnosticView {
  index: number;
  factSim: number | null;
  pairScore: number;
  bestPostFact: string;
  level: "none" | "partial" | "full";
  decision: string;
}

export interface DepletionFactMatchesView {
  bodySim: number | null;
  avgFactSim: number | null;
  bodyBonus: number;
  facts: DepletionFactDiagnosticView[];
}

export interface DepletionLedgerEntryView {
  id: string;
  chunkId: string;
  role: "anchor" | "donor" | "spice";
  status: string;
  plannedDelta: number;
  plannedBodyBonus: number;
  plannedFactsUsed: Record<string, number> | null;
  plannedBundleHit: boolean;
  plannedCooldownTier: "none" | "soft" | "medium" | "high";
  plannedCooldownDays: number | null;
  plannedCooldownUntil: string | null;
  factMatches: DepletionFactMatchesView | null;
}

export interface DepletionStepCostsView {
  post_facts?: number;
  embeddings?: number;
  fact_judge?: number;
}

export interface DepletionData {
  depletionRunId: string | null;
  target: "dev" | "cron" | null;
  status: DepletionStatusView;
  durationMs: number | null;
  entriesCount: number;
  postFacts: string[];
  costs: DepletionStepCostsView;
  ledgerEntries: DepletionLedgerEntryView[];
  error: string | null;
  fetchState?: DepletionFetchState;
  fetchError?: string | null;
}

export type StepCosts = Partial<
  Record<
    "eval" | "cleaned" | "drafts" | "judge" | "validation" | "regeneration" | "punctuation" | "title" | "depletion",
    number
  >
>;

export type StepDataMap = {
  bundle: BundleData;
  eval: EvalData;
  assembled: AssembledData;
  cleaned: CleanedData;
  drafts: DraftsData;
  judge: JudgeData;
  validation: ValidationData;
  regeneration: RegenerationData;
  validation_after: ValidationData;
  punctuation: PunctuationData;
  title: TitleData;
  final: FinalData;
  depletion: DepletionData;
};

// Метаданные прогона, подгруженного из БД (кнопка «Загрузить из БД»):
// дата, статус, источник/профиль/длительность для шапки карточки + промпты G1/G2
// (дифф-блоки cleaner в БД не хранятся) + журнал ошибок шагов пайплайна.
export interface LoadedRunMeta {
  createdAt: string;
  dbStatus: string;
  promptDraft: string | null;
  prompt: string | null;
  source: string | null;
  modelProfile: string | null;
  durationMs: number | null;
  finishedAt: string | null;
  stepErrors: StepErrorEntry[];
}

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
  loadedFromDb?: LoadedRunMeta;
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
  | {
      type: "validated";
      runId: string;
      model: string | null;
      hasPassport: boolean;
      error: string | null;
    }
  | {
      type: "validation_step";
      runId: string;
      step: ValidationStepId;
      status: "started" | "done" | "error";
      error?: string | null;
    }
  | {
      type: "regenerated";
      runId: string;
      status: RegenerationStatus;
      mode: RegenerationMode | null;
      model: string | null;
      hasText: boolean;
      error: string | null;
    }
  | {
      type: "validation_after";
      runId: string;
      status: "started" | "done" | "error";
      model: string | null;
      verdict: ValidationVerdict | null;
      passport: unknown;
      checks: unknown;
      summary: unknown;
      costs: unknown;
      error: string | null;
    }
  | ({ type: "punctuated"; runId: string } & PunctuationData)
  | {
      type: "depletion";
      runId: string;
      depletionRunId: string | null;
      status: DepletionStatusView;
      entriesCount: number;
      error: string | null;
    }
  | ({ type: "title"; runId: string } & TitleData)
  | ({ type: "done"; runId: string } & FinalData)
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
  modelProfile?: ModelProfile;
  doubleValidate?: boolean;
}
