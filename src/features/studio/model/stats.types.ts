// Типы мок-данных вкладки «Статистика» (структура по StatisticsPlan.md).
// На Этапе 1 всё статично; на Этапе 2 заменяется ответом /api/studio/stats.

export type StatsPeriod = "7d" | "30d" | "90d";

export type PillarId = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

export const PILLAR_LABELS: Record<PillarId, string> = {
  PROOF: "PROOF · Доказательства",
  METHOD: "METHOD · Метод",
  TRUST: "TRUST · Доверие",
  HUMAN: "HUMAN · Человек",
};

export interface StatsKpi {
  totalSpendUsd: number;
  spendDeltaPct: number;
  avgSuccessCostUsd: number;
  effectiveCostUsd: number;
  effectiveCostDeltaPct: number;
  generatedPosts: number;
  totalRuns: number;
  failedRuns: number;
  successRatePct: number;
  avgDurationSec: number;
  p95DurationSec: number;
  weeklyForecastUsd: number;
  monthlyForecastUsd: number;
}

export interface StepCost {
  id: string;
  label: string;
  sharePct: number;
  avgUsd: number;
}

export interface TrendPoint {
  label: string;
  spendUsd: number;
  runs: number;
  avgDurationSec: number;
}

export interface FailureStep {
  step: string;
  count: number;
  sharePct: number;
}

export interface LastError {
  id: string;
  ago: string;
  runId: string;
  step: string;
  message: string;
}

export interface ReliabilityStats {
  funnel: { id: string; label: string; count: number }[];
  failuresByStep: FailureStep[];
  lastErrors: LastError[];
  fallbackPct: number;
  regeneration: { done: number; skipped: number; failed: number; surgicalPct: number; avgAntiDelta: number };
  punctuation: { done: number; clean: number; failed: number; avgScore: number; avgErrors: number; avgDurationMs: number };
}

export interface CheckerScore {
  id: string;
  label: string;
  avgScore: number;
  agreedPct: number;
}

export interface PillarVerdict {
  pillar: PillarId;
  passPct: number;
  warnPct: number;
  failPct: number;
}

export interface IssueStat {
  code: string;
  label: string;
  count: number;
}

export interface AngleStat {
  id: string;
  label: string;
  winRatePct: number;
  wins: number;
}

export interface EvalQuality {
  coherence: number;
  coverage: number;
  legibility: number;
  noise: number;
  composite: number;
}

export interface ProfileStats {
  id: string;
  label: string;
  runs: number;
  successRatePct: number;
  avgCostUsd: number;
  avgDurationSec: number;
  passPct: number;
}

export interface QualityStats {
  verdicts: { passPct: number; warnPct: number; failPct: number; total: number };
  byPillar: PillarVerdict[];
  checkers: CheckerScore[];
  topIssues: IssueStat[];
  angles: AngleStat[];
  eval: EvalQuality;
  profiles: ProfileStats[];
}

export interface InventoryStats {
  byType: { type: string; label: string; total: number; humanFinal: number | null }[];
  runway: { pillar: PillarId; fresh: number; runwayWeeks: number }[];
  topChunks: { id: string; topic: string; type: string; useCount: number; depletionPct: number }[];
}

export interface ReservedMetric {
  id: string;
  stage: string;
  title: string;
  description: string;
  preview: string;
}

export interface StatsMock {
  period: StatsPeriod;
  periodLabel: string;
  updatedLabel: string;
  kpi: StatsKpi;
  stepCosts: StepCost[];
  trend: TrendPoint[];
  reliability: ReliabilityStats;
  quality: QualityStats;
  inventory: InventoryStats;
  reserved: ReservedMetric[];
}
