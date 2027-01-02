// Все контракты подэтапа statistics: роллапы, снапшоты, синхронизация, дашборд, сравнение промптов и реестр прогонов.
import type { PostType, RunSource, RunStatus, Verdict } from "@/generated/prisma/client";
import type { ErrorCode } from "@/shared/lib/error-codes";
import type { PipelineCostStep, ValidationCostStep } from "@/shared/lib/costs";
import type { PromptSwitchEvent } from "@/features/prompts/types/prompt-revision.types";
import type { WeeklyAnchorCapacity } from "@/features/depletion/lib/capacity";
import type {
  CHUNK_TYPE_ORDER,
  STATS_MODES,
  STATS_PERIODS,
  ValidationCheckerId,
} from "../config/statistics.config";

export type StatsMode = (typeof STATS_MODES)[number];
export type StatsPeriod = (typeof STATS_PERIODS)[number];
export type ChunkTypeId = (typeof CHUNK_TYPE_ORDER)[number];

// ─────────────────────── Структуры JSON внутри StatsDailyRollup ───────────────────────

export interface StepRollupBucket {
  runs: number;
  cost: number;
  goodCost: number;
  wastedCost: number;
  attempts: number;
  fallbacks: number;
  durationSumMs: number;
  durationCount: number;
}

export interface StepsRollupJson {
  pipeline: Partial<Record<PipelineCostStep | "depletion", StepRollupBucket>>;
  validation: Partial<Record<ValidationCostStep, StepRollupBucket>>;
}

export interface ModelRollupBucket {
  calls: number;
  cost: number;
  goodCost: number;
  wastedCost: number;
  attempts: number;
  fallbacks: number;
  errorsTotal: number;
  errorsFatal: number;
  errorCodes: Record<string, number>;
  durationSumMs: number;
  durationCount: number;
}

export type ModelsRollupJson = Record<string, ModelRollupBucket>;

export interface StepErrorRollupBucket {
  total: number;
  fatal: number;
  nonFatal: number;
  byCode: Record<string, number>;
}

export interface ErrorsRollupJson {
  total: number;
  fatal: number;
  nonFatal: number;
  byCode: Record<string, number>;
  byStep: Record<string, StepErrorRollupBucket>;
}

export interface VerdictsRollupBucket {
  pass: number;
  warn: number;
  fail: number;
  none: number;
}

export interface CheckerRollupBucket {
  scoreSum: number;
  scoreCount: number;
  issuesTotal: number;
  agreedByBothCount: number;
  droppedQuotesSum: number;
}

export interface SynthesizerRollupBucket {
  runs: number;
  degradedCount: number;
  inputIssuesSum: number;
  finalIssuesSum: number;
}

export interface EvalRollupBucket {
  count: number;
  errorCount: number;
  scoredCount: number;
  coherenceSum: number;
  coverageSum: number;
  legibilitySum: number;
  noiseSum: number;
  compositeSum: number;
}

export interface BundleRollupBucket {
  count: number;
  truncatedCount: number;
}

export interface DraftDimensionRollupBucket {
  wins: number;
  matches: number;
  points: number;
  appearances: number;
  first: number;
  second: number;
  third: number;
  valPass: number;
  valWarn: number;
  valFail: number;
}

export interface HeadToHeadRollupBucket {
  winsA: number;
  matches: number;
}

export interface DraftJudgeStatsRollupBucket {
  totalJudges: number;
  tiebreakerCount: number;
  pairwiseMatches: number;
  leftWins: number;
  rightWins: number;
  longerWins: number;
  shorterWins: number;
  tiebreakerPos1Wins: number;
  tiebreakerPos2Wins: number;
  tiebreakerPos3Wins: number;
  angleInstructions: Record<string, string>;
  angles: Record<string, DraftDimensionRollupBucket>;
  temperatures: Record<string, DraftDimensionRollupBucket>;
  models: Record<string, DraftDimensionRollupBucket>;
  angleByTemperature: Record<string, DraftDimensionRollupBucket>;
  modelByTemperature: Record<string, DraftDimensionRollupBucket>;
  modelByAngle: Record<string, DraftDimensionRollupBucket>;
  headToHeadAngles: Record<string, HeadToHeadRollupBucket>;
  tiebreakerAngles: Record<string, number>;
  tiebreakerTemperatures: Record<string, number>;
  tiebreakerModels: Record<string, number>;
}

export interface RegenerationRollupBucket {
  done: number;
  skipped: number;
  failed: number;
  surgical: number;
  deep: number;
  usedFullBundle: number;
  antiDeltaSum: number;
  antiDeltaCount: number;
  editRatioSum: number;
  editRatioCount: number;
}

export interface PunctuationRollupBucket {
  done: number;
  clean: number;
  failed: number;
  errorCountSum: number;
  scoreSum: number;
  scoreCount: number;
  durationSumMs: number;
  durationCount: number;
}

export interface QualityRollupJson {
  verdicts: VerdictsRollupBucket;
  checkers: Record<ValidationCheckerId, CheckerRollupBucket>;
  synthesizer: SynthesizerRollupBucket;
  topIssues: Record<string, number>;
  eval: EvalRollupBucket;
  bundle: BundleRollupBucket;
  draftJudge?: DraftJudgeStatsRollupBucket;
  regeneration: RegenerationRollupBucket;
  punctuation: PunctuationRollupBucket;
}

export interface PromptConfigRollupBucket {
  runs: number;
  generated: number;
  failed: number;
  totalCost: number;
  goodCost: number;
  wastedCost: number;
  durationSumMs: number;
  durationCount: number;
  verdicts: VerdictsRollupBucket;
  checkerScoreSum: number;
  checkerScoreCount: number;
  topIssues: Record<string, number>;
  firstRunAt: string;
  lastRunAt: string;
  sampleRunId: string;
}

export type PromptConfigsRollupJson = Record<string, PromptConfigRollupBucket>;

// Входная структура одного завершённого прогона для чистого rollup-builder.ts (без Prisma).
export interface RawRollupRunInput {
  id: string;
  createdAt: Date;
  source: RunSource;
  modelProfile: string | null;
  type: PostType;
  status: "generated" | "failed";
  durationMs: number | null;
  costs: unknown;
  stepErrors: unknown;
  promptConfigHash: string | null;
  bundle: { truncated: boolean } | null;
  eval: {
    error: boolean;
    coherence: number | null;
    coverage: number | null;
    legibility: number | null;
    noise: number | null;
    composite: number | null;
  } | null;
  draftJudge: {
    winnerLabel?: string | null;
    winnerAngleId: string | null;
    winnerInstruction: string | null;
    drafts?: unknown;
    steps?: Array<{
      step: number;
      leftLabel: string;
      rightLabel: string;
      thirdLabel?: string | null;
      winnerLabel: string;
    }>;
  } | null;
  validation: {
    verdict: Verdict | null;
    checks: unknown;
    summary: unknown;
    costs: unknown;
    stepErrors: unknown;
    durationMs: number | null;
  } | null;
  regeneration: {
    status: string;
    mode: string | null;
    usedFullBundle: boolean;
    diff: unknown;
  } | null;
  punctuation: {
    status: string;
    errorCount: number;
    score: number | null;
    durationMs: number | null;
  } | null;
  depletion?: {
    status: string;
    costs: unknown;
    stepErrors: unknown;
    durationMs: number | null;
  } | null;
}

export interface BuiltDailyRollup {
  bucketDate: Date;
  bucketDateKey: string;
  source: RunSource;
  modelProfile: string;
  pillar: PostType;
  totalRuns: number;
  generatedRuns: number;
  failedRuns: number;
  zombieRuns: number;
  totalCost: number;
  goodCost: number;
  wastedCost: number;
  failedRunCost: number;
  retryWasteCost: number;
  reworkCost: number;
  durationSumMs: bigint;
  durationCount: number;
  durationsMs: number[];
  stepsJson: StepsRollupJson;
  modelsJson: ModelsRollupJson;
  pipelineErrorsJson: ErrorsRollupJson;
  validationErrorsJson: ErrorsRollupJson;
  qualityJson: QualityRollupJson;
  promptConfigsJson: PromptConfigsRollupJson;
}

// Строка StatsDailyRollup, поступающая в чистый rollup-merger.ts.
export interface StatsDailyRollupRow {
  bucketDate: Date;
  source: RunSource;
  modelProfile: string;
  pillar: PostType;
  totalRuns: number;
  generatedRuns: number;
  failedRuns: number;
  zombieRuns: number;
  totalCost: number;
  goodCost: number;
  wastedCost: number;
  failedRunCost: number;
  retryWasteCost: number;
  reworkCost: number;
  durationSumMs: bigint;
  durationCount: number;
  durationsMs: unknown;
  stepsJson: unknown;
  modelsJson: unknown;
  pipelineErrorsJson: unknown;
  validationErrorsJson: unknown;
  qualityJson: unknown;
  promptConfigsJson: unknown;
}

// ─────────────────────── Инвентарь базы чанков и маркеры PromptRevision ───────────────────────

export interface ChunkTypeInventoryItem {
  type: ChunkTypeId;
  label: string;
  total: number;
  avgDepletion: number | null;
  availableCount: number;
  cooldownCount: number;
  humanFinalCount: number | null;
  baseCount: number | null;
}

export interface PillarRunwayItem {
  pillar: PostType;
  freshCount: number;
  runwayWeeks: number;
}

export interface TopDepletedChunkItem {
  id: string;
  type: ChunkTypeId;
  topic: string;
  useCount: number;
  depletion: number;
  depletionPct: number;
}

export interface InventorySnapshot {
  capturedAt: string;
  totalChunks: number;
  activeCooldownTotal: number;
  weeklyAnchorCapacity: WeeklyAnchorCapacity;
  byType: ChunkTypeInventoryItem[];
  runway: PillarRunwayItem[];
  minRunwayWeeks: number;
  topDepleted: TopDepletedChunkItem[];
}

export interface PromptRevisionEventItem {
  id: string;
  registry: "generation" | "validation";
  name: string;
  version: number;
  baseVersion: number | null;
  changeSource: string;
  comment: string | null;
  createdAt: string;
  dateKey: string;
  switchEvents: PromptSwitchEvent[];
}

// ─────────────────────── Синхронизация (updateStatistics) ───────────────────────

export interface ActiveRunsBySource {
  cron: number;
  dev: number;
  calibration: number;
  total: number;
}

export interface UpdateStatisticsResult {
  updated: boolean;
  rebuiltAll: boolean;
  updatedDays: string[];
  syncToken: string;
  lastSyncedAt: string;
  activeRunsBySource: ActiveRunsBySource;
}

// ─────────────────────── Фильтры и ответы API дашборда ───────────────────────

export interface StatsDashboardQuery {
  mode: StatsMode;
  period: StatsPeriod;
  from?: string;
  to?: string;
  pillar?: PostType | "all";
  profile?: string | "all";
  includeCalibration?: boolean;
}

export interface StepCostShareItem {
  step: string;
  label: string;
  runs: number;
  cost: number;
  goodCost: number;
  wastedCost: number;
  sharePct: number;
  avgCost: number;
  avgDurationMs: number | null;
  fallbackRatePct: number;
  avgAttempts: number;
}

export interface TrendPointItem {
  dateKey: string;
  label: string;
  goodCost: number;
  wastedCost: number;
  totalCost: number;
  runs: number;
  generatedRuns: number;
  failedRuns: number;
  avgDurationSec: number | null;
}

export interface StatsEconomicsData {
  totalCost: number;
  goodCost: number;
  wastedCost: number;
  // Строгое 100%-разложение totalCost = goodOnGeneratedCost + retryWasteCost + failedRunCost
  goodOnGeneratedCost: number;
  retryWasteCost: number;
  failedRunCost: number;
  reworkCost: number;
  validationCost: number;
  regenerationCost: number;
  goodOnGeneratedPct: number;
  retryWastePct: number;
  failedRunPct: number;
  reworkSharePct: number;
  totalRuns: number;
  generatedRuns: number;
  failedRuns: number;
  zombieRuns: number;
  successRatePct: number;
  avgSuccessCost: number | null;
  effectiveCost: number | null;
  weeklyForecastUsd: number | null;
  monthlyForecastUsd: number | null;
  durationMs: {
    avg: number | null;
    p50: number | null;
    p95: number | null;
  };
  pipelineSteps: StepCostShareItem[];
  validationSubSteps: StepCostShareItem[];
  trend: TrendPointItem[];
  trendGranularity: "day" | "week";
}

export interface ErrorCodeBreakdownItem {
  code: ErrorCode;
  count: number;
  sharePct: number;
  fatal: number;
  nonFatal: number;
}

export interface ErrorStepMatrixItem {
  step: string;
  label: string;
  total: number;
  fatal: number;
  nonFatal: number;
  topCodes: Array<{ code: ErrorCode; count: number }>;
}

export interface ErrorStreamSummary {
  total: number;
  fatal: number;
  nonFatal: number;
  byCode: ErrorCodeBreakdownItem[];
  byStep: ErrorStepMatrixItem[];
}

export interface RecentErrorItem {
  runId: string;
  source: RunSource;
  stream: "pipeline" | "validation";
  step: string;
  code: ErrorCode;
  message: string;
  fatal: boolean;
  model: string | null;
  at: string;
}

export interface RegenerationSummary {
  total: number;
  done: number;
  skipped: number;
  failed: number;
  surgical: number;
  deep: number;
  surgicalPct: number;
  usedFullBundle: number;
  avgAntiDelta: number | null;
  avgEditRatioPct: number | null;
}

export interface PunctuationSummary {
  total: number;
  done: number;
  clean: number;
  failed: number;
  avgErrorCount: number | null;
  avgScore: number | null;
  avgDurationMs: number | null;
}

export interface StatsReliabilityData {
  funnel: Array<{ id: string; label: string; count: number }>;
  zombieRuns: number;
  fallbackRatePct: number;
  avgAttemptsPerStep: number;
  pipelineErrors: ErrorStreamSummary;
  validationErrors: ErrorStreamSummary;
  recentErrors: RecentErrorItem[];
  regeneration: RegenerationSummary;
  punctuation: PunctuationSummary;
}

export interface ModelRadarRow {
  model: string;
  calls: number;
  cost: number;
  goodCost: number;
  wastedCost: number;
  wastedSharePct: number;
  avgCostPerCall: number;
  avgAttempts: number;
  fallbacks: number;
  fallbackRatePct: number;
  errorsTotal: number;
  errorsFatal: number;
  errorRatePct: number;
  topErrorCodes: Array<{ code: ErrorCode; count: number }>;
  avgDurationMs: number | null;
}

export interface StatsModelRadarData {
  all: ModelRadarRow[];
  byProfile: Record<string, ModelRadarRow[]>;
  availableProfiles: string[];
}

export interface CheckerQualityItem {
  id: ValidationCheckerId;
  label: string;
  avgScore: number | null;
  scoreCount: number;
  issuesTotal: number;
  agreedByBothCount: number;
  agreedByBothPct: number | null;
  droppedQuotes: number;
}

export interface PillarVerdictItem {
  pillar: PostType;
  total: number;
  pass: number;
  warn: number;
  fail: number;
  passPct: number;
  warnPct: number;
  failPct: number;
}

export interface TopIssueItem {
  code: string;
  count: number;
  sharePct: number;
}

export interface DraftScoreStatItem {
  key: string;
  instruction?: string;
  wins: number;
  matches: number;
  winRatePct: number;
  points: number;
  appearances: number;
  avgPoints: number;
  scorePct: number;
  first: number;
  second: number;
  third: number;
  zeroPct: number;
  lowSample: boolean;
  validation: {
    pass: number;
    warn: number;
    fail: number;
    total: number;
    passPct: number | null;
  };
}

export interface DraftPairScoreItem {
  primary: string;
  secondary: string;
  wins: number;
  matches: number;
  winRatePct: number;
  points: number;
  appearances: number;
  avgPoints: number;
  scorePct: number;
  first: number;
  second: number;
  third: number;
  zeroPct: number;
  lowSample: boolean;
  validation: {
    pass: number;
    warn: number;
    fail: number;
    total: number;
    passPct: number | null;
  };
}

export interface DraftAngleHeadToHeadItem {
  angleA: string;
  angleB: string;
  winsA: number;
  winsB: number;
  matches: number;
  winRateAPct: number;
}

export interface DraftJudgeStageStats {
  totalJudges: number;
  tiebreakerCount: number;
  cycleRatePct: number;
  pairwiseMatches: number;
  bias: {
    leftWins: number;
    rightWins: number;
    leftWinPct: number | null;
    longerWins: number;
    shorterWins: number;
    longerWinPct: number | null;
    tiebreakerPos1Wins: number;
    tiebreakerPos2Wins: number;
    tiebreakerPos3Wins: number;
    tiebreakerPosTotal: number;
  };
  byAngle: DraftScoreStatItem[];
  byTemperature: DraftScoreStatItem[];
  byModel: DraftScoreStatItem[];
  angleByTemperature: DraftPairScoreItem[];
  modelByTemperature: DraftPairScoreItem[];
  modelByAngle: DraftPairScoreItem[];
  headToHeadAngles: DraftAngleHeadToHeadItem[];
  tiebreaker: {
    byAngle: Array<{ key: string; wins: number }>;
    byTemperature: Array<{ key: string; wins: number }>;
    byModel: Array<{ key: string; wins: number }>;
  };
}

export interface StatsDraftJudgeData {
  all: DraftJudgeStageStats;
  byProfile: Record<string, DraftJudgeStageStats>;
  availableProfiles: string[];
}

export interface EvalQualitySummary {
  count: number;
  errorCount: number;
  scoredCount: number;
  coherence: number | null;
  coverage: number | null;
  legibility: number | null;
  noise: number | null;
  composite: number | null;
}

export interface ProfileComparisonRow {
  profile: string;
  label: string;
  runs: number;
  generatedRuns: number;
  successRatePct: number;
  totalCost: number;
  wastedCost: number;
  avgSuccessCost: number | null;
  effectiveCost: number | null;
  avgDurationMs: number | null;
  passPct: number | null;
}

export interface PromptConfigSummaryRow {
  hash: string;
  runs: number;
  generated: number;
  failed: number;
  successRatePct: number;
  totalCost: number;
  wastedCost: number;
  avgCost: number;
  avgDurationMs: number | null;
  passPct: number | null;
  avgCheckerScore: number | null;
  topIssues: Array<{ code: string; count: number }>;
  firstRunAt: string;
  lastRunAt: string;
  sampleRunId: string;
}

export interface StatsQualityData {
  verdicts: {
    pass: number;
    warn: number;
    fail: number;
    none: number;
    scoredTotal: number;
    passPct: number;
    warnPct: number;
    failPct: number;
  };
  byPillar: PillarVerdictItem[];
  checkers: CheckerQualityItem[];
  synthesizer: {
    runs: number;
    degradedCount: number;
    degradedPct: number;
    avgInputIssues: number | null;
    avgFinalIssues: number | null;
  };
  topIssues: TopIssueItem[];
  draftJudgeStats: StatsDraftJudgeData;
  eval: EvalQualitySummary;
  bundle: {
    count: number;
    truncatedCount: number;
    truncatedPct: number;
  };
  profiles: ProfileComparisonRow[];
  promptConfigs: PromptConfigSummaryRow[];
}

export interface ContourComparisonItem {
  source: RunSource;
  label: string;
  runs: number;
  generatedRuns: number;
  failedRuns: number;
  successRatePct: number;
  totalCost: number;
  budgetSharePct: number;
  wastedAndFailedCost: number;
  avgSuccessCost: number | null;
  effectiveCost: number | null;
}

export interface StatsSummaryOverview {
  totalCost: number;
  wastedAndFailedCost: number;
  totalRuns: number;
  generatedRuns: number;
  failedRuns: number;
  successRatePct: number;
  contours: ContourComparisonItem[];
  trend: TrendPointItem[];
  trendGranularity: "day" | "week";
}

export interface StatsDashboardPayload {
  mode: StatsMode;
  period: StatsPeriod;
  periodLabel: string;
  fromDate: string | null;
  toDate: string | null;
  syncToken: string;
  lastSyncedAt: string | null;
  activeRunsBySource: ActiveRunsBySource;
  isEmpty: boolean;
  summary: StatsSummaryOverview | null;
  economics: StatsEconomicsData | null;
  reliability: StatsReliabilityData | null;
  modelRadar: StatsModelRadarData | null;
  quality: StatsQualityData | null;
  revisionMarkers: PromptRevisionEventItem[];
  inventory: InventorySnapshot | null;
}

// ─────────────────────── Сравнение promptConfigHash ───────────────────────

export interface PromptDiffFileItem {
  registry: "generation" | "validation";
  name: string;
  versionA: string | null;
  versionB: string | null;
  revisions: Array<{
    version: number;
    baseVersion: number | null;
    changeSource: string;
    comment: string | null;
    diffFromPrev: string | null;
    createdAt: string;
  }>;
}

export interface StatsPromptComparePayload {
  hashA: string;
  hashB: string;
  sampleRunIdA: string | null;
  sampleRunIdB: string | null;
  changedFiles: PromptDiffFileItem[];
  unchangedCount: number;
}

// ─────────────────────── Реестр прогонов и предпросмотр ───────────────────────

export interface StatsRunsQuery {
  mode: StatsMode;
  period: StatsPeriod;
  from?: string;
  to?: string;
  pillar?: PostType | "all";
  profile?: string | "all";
  includeCalibration?: boolean;
  status?: RunStatus | "all";
  errorCode?: ErrorCode | "all";
  promptConfigHash?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface StatsRunListItem {
  id: string;
  createdAt: string;
  source: RunSource;
  modelProfile: string | null;
  pillar: PostType;
  anchorId: string | null;
  topic: string | null;
  finalTitle: string | null;
  hasFinalBody: boolean;
  status: RunStatus;
  durationMs: number | null;
  totalCost: number;
  wastedCost: number;
  verdict: Verdict | null;
  regenerationStatus: string | null;
  punctuationStatus: string | null;
  promptConfigHash: string | null;
  pipelineErrorCodes: ErrorCode[];
  validationErrorCodes: ErrorCode[];
}

export interface StatsRunsPagePayload {
  items: StatsRunListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface StatsRunPreviewPayload {
  id: string;
  createdAt: string;
  source: RunSource;
  modelProfile: string | null;
  pillar: PostType;
  anchorId: string | null;
  topic: string | null;
  status: RunStatus;
  durationMs: number | null;
  promptConfigHash: string | null;
  finalTitle: string | null;
  finalBody: string | null;
  verdict: Verdict | null;
  totalCost: number;
  goodCost: number;
  wastedCost: number;
  pipelineErrors: Array<{ step: string; code: ErrorCode; message: string; fatal: boolean; model: string | null; at: string }>;
  validationErrors: Array<{ step: string; code: ErrorCode; message: string; fatal: boolean; model: string | null; at: string }>;
}
