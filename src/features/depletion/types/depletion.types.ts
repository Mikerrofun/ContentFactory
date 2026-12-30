// Типы и контракты автономного контура расчёта износа чанков (Depletion).
import type { ContextChunk, CoreType } from "@/features/retrieval/types/retrieval.types";
import type { DepletionCostStep, StepCostEntry, StepCostsMap } from "@/shared/lib/costs";
import type { EmbedBatchOptions, EmbedBatchResult, EmbedRequest } from "@/shared/lib/embed/types";
import type { ChatFn } from "@/shared/lib/llm/types";
import type { DepletionErrorStep, DepletionStepError } from "@/shared/lib/step-errors";

export type { DepletionErrorStep, DepletionStepError, DepletionCostStep };

export type DepletionTarget = "dev" | "cron";
export type DepletionRunStatus = "done" | "failed";
export type DepletionChunkRole = "anchor" | "donor" | "spice";
export type CooldownTier = "none" | "soft" | "medium" | "high";
export type FactUsageLevel = "none" | "partial" | "full";
export type FactMatchDecision =
  | "vector_reject"
  | "llm_checked"
  | "truncated_cap"
  | "no_embedding_fallback";

export interface DepletionInput {
  pipelineRunId: string;
  target: DepletionTarget;
  finalBody?: string;
  bundleChunks?: ContextChunk[];
  reviewSetId?: string | null;
}

export interface DepletionDeps {
  signal?: AbortSignal;
  chat?: ChatFn;
  embed?: (texts: string[], req: EmbedRequest, opts?: EmbedBatchOptions) => Promise<EmbedBatchResult>;
}

export interface DepletionRunStats {
  postFactsCount: number;
  coreChunksCount: number;
  spiceChunksCount: number;
  factsChecked: number;
  vectorRejected: number;
  sentToLlm: number;
  fullHits: number;
  partialHits: number;
}

export interface DepletionThresholdsSnapshot {
  postFactsMin: number;
  postFactsMax: number;
  wFact: number;
  wBody: number;
  prefilterTau: number;
  maxCheckerCandidates: number;
  factLevelWeights: Record<FactUsageLevel, number>;
  presencePenaltyStep: number;
  donorPresencePenaltyCap: number;
  bodyHighTauByType: Record<CoreType, number>;
  bodyHighBonus: number;
  cooldownTiers: Array<{ tier: CooldownTier; minDelta: number; days: number }>;
  spiceCooldownTier: CooldownTier;
  spiceCooldownDays: number;
  pendingLeaseDays: number;
}

export interface DepletionOutput {
  depletionRunId: string;
  status: DepletionRunStatus;
  target: DepletionTarget;
  entriesCount: number;
  costs: StepCostsMap<DepletionCostStep>;
  stepErrors: DepletionStepError[];
  durationMs: number;
}

export interface CoreChunkForDepletion {
  id: string;
  type: CoreType;
  role: "anchor" | "donor";
  facts: string[];
  factsUsed?: number[] | null;
  factEmbeddings: number[][] | null;
  chunkEmbedding: number[] | null;
  bundleHits: number;
  donorHits?: number;
  depletion: number;
  entityPassport?: string | null;
}

export interface SpiceChunkForDepletion {
  id: string;
  type: "fact" | "swipe";
  role: "spice";
}

export interface ScoredFactCandidate {
  pairId: string;
  chunkId: string;
  chunkType: CoreType;
  entityPassport?: string | null;
  factIndex: number;
  chunkFact: string;
  bestPostFact: string;
  factSim: number | null;
  pairScore: number;
  decision: "llm_checked" | "no_embedding_fallback";
}

export interface FactMatchDiagnostic {
  index: number;
  factSim: number | null;
  pairScore: number;
  bestPostFact: string;
  level: FactUsageLevel;
  decision: FactMatchDecision;
}

export interface ChunkFactMatches {
  bodySim: number | null;
  avgFactSim: number | null;
  bodyBonus: number;
  facts: FactMatchDiagnostic[];
}

export interface ChunkDepletionPlan {
  chunkId: string;
  role: DepletionChunkRole;
  plannedDelta: number;
  plannedBodyBonus: number;
  plannedFactsUsed: Record<string, 0.5 | 1> | null;
  plannedBundleHit: boolean;
  plannedCooldownTier: CooldownTier;
  plannedCooldownDays: number | null;
  plannedCooldownUntil: Date | null;
  factMatches: ChunkFactMatches | null;
}

export interface StepRunFailureInfo {
  attempts: number;
  model: string | null;
  costEntry: StepCostEntry;
}
