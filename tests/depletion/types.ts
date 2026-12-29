import type {
  CooldownTier,
  DepletionCostStep,
  DepletionErrorStep,
  DepletionThresholdsSnapshot,
  FactMatchDecision,
  FactUsageLevel,
} from "@/features/depletion/types/depletion.types";
import type { ContextChunk, CoreType } from "@/features/retrieval/types/retrieval.types";
import type { StepCostEntry, StepCostsMap } from "@/shared/lib/costs";

export interface CalibrationSample {
  sampleId: string;
  origin: "db" | "localStorage";
  pipelineRunId: string | null;
  target: string;
  anchorId: string;
  pillar: string | null;
  topic: string | null;
  modelProfile: string | null;
  createdAt: string | null;
  finalTitle: string;
  finalBody: string;
  bundleChunks: ContextChunk[];
}

export interface CalibrationDataset {
  schemaVersion: number;
  description: string;
  createdAt: string;
  counts: {
    total: number;
    db: number;
    localStorage: number;
  };
  samples: CalibrationSample[];
}

export interface CalibrationCliOptions {
  sampleIds: string[] | null;
  limit: number | null;
  checkTruncated: boolean;
  saveJsonPath: string | null;
  datasetPath: string;
}

export interface BundleLoadDiagnostics {
  missingIds: string[];
  coreWithoutFacts: string[];
  coreWithoutFactEmbeddings: string[];
  coreWithoutChunkEmbedding: string[];
  ignoredIds: string[];
}

export interface AuditedFactPair {
  rank: number;
  pairId: string | null;
  chunkId: string;
  chunkType: CoreType;
  role: "anchor" | "donor";
  factIndex: number;
  chunkFact: string;
  bestPostFact: string;
  factSim: number | null;
  bodySim: number | null;
  pairScore: number;
  decision: FactMatchDecision;
  verdict: FactUsageLevel | null;
  // Заполняется только при --check-truncated для пар truncated_cap и не влияет на основной plannedDelta.
  tailVerdict: FactUsageLevel | null;
}

export interface AuditedCorePlan {
  chunkId: string;
  chunkType: CoreType;
  role: "anchor" | "donor";
  factsCount: number;
  bundleHits: number;
  existingDepletion: number;
  bodySim: number | null;
  avgFactSim: number | null;
  bodyBonus: number;
  factsRatio: number;
  presencePenalty: number;
  plannedDelta: number;
  plannedCooldownTier: CooldownTier;
  plannedCooldownDays: number;
  plannedFactsUsed: Record<string, 0.5 | 1>;
  counts: {
    full: number;
    partial: number;
    none: number;
    truncatedCap: number;
    vectorReject: number;
    noEmbeddingFallback: number;
    tailFull: number;
    tailPartial: number;
    tailNone: number;
  };
}

export interface AuditedSpicePlan {
  chunkId: string;
  chunkType: "fact" | "swipe";
  role: "spice";
  plannedCooldownTier: CooldownTier;
  plannedCooldownDays: number;
}

export interface SampleErrorInfo {
  step: DepletionErrorStep | "load_chunks" | "tail_check";
  message: string;
  attempts?: number;
  model?: string | null;
}

export interface SampleCalibrationStats {
  coreChunksCount: number;
  spiceChunksCount: number;
  factsChecked: number;
  vectorRejected: number;
  sentToLlm: number;
  truncatedCapCount: number;
  fullHits: number;
  partialHits: number;
  noneHits: number;
  tailFullHits: number;
  tailPartialHits: number;
  tailNoneHits: number;
}

export interface SampleCalibrationReport {
  sampleId: string;
  origin: "db" | "localStorage";
  pipelineRunId: string | null;
  target: string;
  anchorId: string;
  anchorType: CoreType | null;
  finalTitle: string;
  finalBodyLength: number;
  bundleDiagnostics: BundleLoadDiagnostics;
  postFacts: string[];
  stats: SampleCalibrationStats;
  corePlans: AuditedCorePlan[];
  allPairs: AuditedFactPair[];
  spicePlans: AuditedSpicePlan[];
  costs: StepCostsMap<DepletionCostStep>;
  tailCheckCost: StepCostEntry | null;
  error: SampleErrorInfo | null;
  durationMs: number;
}

export interface QuantileSummary {
  count: number;
  min: number | null;
  p10: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
  max: number | null;
  mean: number | null;
}

export interface VerdictDistributions {
  none: QuantileSummary;
  partial: QuantileSummary;
  full: QuantileSummary;
}

export interface RankBucketStat {
  label: string;
  minRank: number;
  maxRank: number | null;
  total: number;
  checked: number;
  none: number;
  partial: number;
  full: number;
  unchecked: number;
}

export interface PrefilterWhatIfRow {
  tau: number;
  rejectedTotal: number;
  rejectedPct: number;
  keptTotal: number;
  avgKeptPerPost: number;
  maxKeptPerPost: number;
  postsHittingCap: number;
  lostPartialMain: number;
  lostFullMain: number;
  lostPartialAll: number;
  lostFullAll: number;
  tailStillTruncatedPartial: number;
  tailStillTruncatedFull: number;
}

export type BodySimGroupKey =
  | "anchor_knowledge"
  | "anchor_case"
  | "donor_knowledge"
  | "donor_case";

export interface BodySimGroupStats {
  group: BodySimGroupKey;
  stats: QuantileSummary;
  bonusTriggered: number;
  bonusWithZeroFacts: number;
}

export interface RoleDepletionSummary {
  role: "anchor" | "donor";
  count: number;
  plannedDelta: QuantileSummary;
  cooldownCounts: Record<CooldownTier, number>;
  zeroFactWithCooldown: number;
}

export interface StepCostSummary {
  step: string;
  calls: number;
  totalCost: number;
  avgCost: number;
  minCost: number;
  maxCost: number;
  goodCost: number;
  wastedCost: number;
  totalAttempts: number;
  retriesCount: number;
  fallbackCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  models: Record<string, number>;
}

export interface CalibrationSummary {
  samplesTotal: number;
  samplesSucceeded: number;
  samplesFailed: number;
  totalPairs: number;
  mainCheckedPairs: number;
  tailCheckedPairs: number;
  pairScoreMain: VerdictDistributions;
  factSimMain: VerdictDistributions;
  pairScoreAllChecked: VerdictDistributions;
  factSimAllChecked: VerdictDistributions;
  rankBuckets: RankBucketStat[];
  prefilterWhatIf: PrefilterWhatIfRow[];
  bodySimByGroup: BodySimGroupStats[];
  depletionByRole: RoleDepletionSummary[];
  costsByStep: StepCostSummary[];
  prodTotalCost: number;
  prodAvgCostPerPost: number;
  prodMinCostPerPost: number;
  prodMaxCostPerPost: number;
  prodWastedCost: number;
  tailTotalCost: number;
}

export interface CalibrationRunOutput {
  generatedAt: string;
  modelProfile: "base";
  readOnlyDb: true;
  cliOptions: CalibrationCliOptions;
  thresholdsSnapshot: DepletionThresholdsSnapshot;
  samples: SampleCalibrationReport[];
  summary: CalibrationSummary;
}
