// Типы серверного слоя агрегации (фундамент для «Статистики», BeforeLearning §4.4).
import type { RunSource, RunStatus } from "@/features/pipeline/lib/pipeline-run";
import type { FlatStepCosts, LEGACY_ALL_COST_STEPS } from "@/shared/lib/costs";

export type PostTypeFilter = "human" | "proof" | "method" | "trust";

export interface AnalyticsFilter {
  from?: Date;
  to?: Date;
  source?: RunSource;
  pillar?: PostTypeFilter;
  modelProfile?: string;
  status?: RunStatus;
}

export interface ListPipelineRunsOptions extends AnalyticsFilter {
  limit?: number;
  offset?: number;
}

export interface PipelineRunListItem {
  id: string;
  source: string;
  modelProfile: string | null;
  type: string;
  anchorId: string | null;
  topic: string | null;
  format: string | null;
  status: string;
  finalTitle: string | null;
  durationMs: number | null;
  costs: FlatStepCosts<(typeof LEGACY_ALL_COST_STEPS)[number]>;
  createdAt: string;
  anchor: { id: string; type: string; topic: string | null } | null;
}

export interface ListPipelineRunsResult {
  runs: PipelineRunListItem[];
  total: number;
}

export interface StepCostAggregate {
  step: string;
  totalCost: number;
  runsCount: number;
  fallbackCount: number;
  fallbackRate: number;
  totalAttempts: number;
  avgDurationMs: number | null;
}

export interface StepErrorAggregate {
  source: "pipeline" | "validation";
  step: string;
  total: number;
  fatal: number;
  nonFatal: number;
}

export interface PipelineOverviewStats {
  totalRuns: number;
  byStatus: Record<string, number>;
  successRate: number;
  totalCost: number;
  avgCostPerRun: number;
  durationMs: {
    count: number;
    avg: number | null;
    p50: number | null;
    p95: number | null;
  };
  byStep: StepCostAggregate[];
  errors: StepErrorAggregate[];
}

export interface ValidationQualityStats {
  totalValidations: number;
  byVerdict: Record<"pass" | "warn" | "fail" | "none", number>;
  totalCost: number;
  bySubStep: StepCostAggregate[];
  errors: StepErrorAggregate[];
}

export interface AngleWinRateItem {
  angleId: string;
  wins: number;
  winRate: number;
}

export interface ChunkStockItem {
  type: string;
  total: number;
  humanFinalCount: number;
  avgDepletion: number;
  availableCount: number;
}
