// Клиентские типы вкладки «Статистика» User Studio (реэкспорт серверных контрактов + UI-состояние стора).
import type { PostType, RunStatus } from "@/generated/prisma/client";
import type { ErrorCode } from "@/shared/lib/error-codes";
import type {
  ActiveRunsBySource,
  CheckerQualityItem,
  ChunkTypeInventoryItem,
  ContourComparisonItem,
  DraftAngleHeadToHeadItem,
  DraftJudgeStageStats,
  DraftPairScoreItem,
  DraftScoreStatItem,
  ErrorCodeBreakdownItem,
  ErrorStepMatrixItem,
  ErrorStreamSummary,
  EvalQualitySummary,
  InventorySnapshot,
  ModelRadarRow,
  PillarRunwayItem,
  PillarVerdictItem,
  ProfileComparisonRow,
  PromptConfigSummaryRow,
  PromptDiffFileItem,
  PromptRevisionEventItem,
  PunctuationSummary,
  RecentErrorItem,
  RegenerationSummary,
  StatsDashboardPayload,
  StatsDraftJudgeData,
  StatsEconomicsData,
  StatsMode,
  StatsModelRadarData,
  StatsPeriod,
  StatsPromptComparePayload,
  StatsQualityData,
  StatsReliabilityData,
  StatsRunListItem,
  StatsRunPreviewPayload,
  StatsRunsPagePayload,
  StatsSummaryOverview,
  StepCostShareItem,
  TopDepletedChunkItem,
  TopIssueItem,
  TrendPointItem,
  UpdateStatisticsResult,
} from "@/features/statistics/types/statistics.types";

export type {
  ActiveRunsBySource,
  CheckerQualityItem,
  ChunkTypeInventoryItem,
  ContourComparisonItem,
  DraftAngleHeadToHeadItem,
  DraftJudgeStageStats,
  DraftPairScoreItem,
  DraftScoreStatItem,
  ErrorCodeBreakdownItem,
  ErrorStepMatrixItem,
  ErrorStreamSummary,
  EvalQualitySummary,
  InventorySnapshot,
  ModelRadarRow,
  PillarRunwayItem,
  PillarVerdictItem,
  ProfileComparisonRow,
  PromptConfigSummaryRow,
  PromptDiffFileItem,
  PromptRevisionEventItem,
  PunctuationSummary,
  RecentErrorItem,
  RegenerationSummary,
  StatsDashboardPayload,
  StatsDraftJudgeData,
  StatsEconomicsData,
  StatsMode,
  StatsModelRadarData,
  StatsPeriod,
  StatsPromptComparePayload,
  StatsQualityData,
  StatsReliabilityData,
  StatsRunListItem,
  StatsRunPreviewPayload,
  StatsRunsPagePayload,
  StatsSummaryOverview,
  StepCostShareItem,
  TopDepletedChunkItem,
  TopIssueItem,
  TrendPointItem,
  UpdateStatisticsResult,
};

export type PillarFilter = "all" | PostType;

export const PILLAR_LABELS: Record<PostType, string> = {
  proof: "PROOF · Доказательства",
  method: "METHOD · Метод",
  trust: "TRUST · Доверие",
  human: "HUMAN · Человек",
};

export const PILLAR_SHORT_LABELS: Record<PostType, string> = {
  proof: "PROOF",
  method: "METHOD",
  trust: "TRUST",
  human: "HUMAN",
};

export const MODEL_PROFILE_LABELS: Record<string, string> = {
  all: "Все профили",
  base: "Base (OpenRouter)",
  gemini: "Gemini",
  claudehub: "ClaudeHub",
  unknown: "Не указан",
};

export interface StatsFilterState {
  mode: StatsMode;
  period: StatsPeriod;
  from: string;
  to: string;
  pillar: PillarFilter;
  profile: string;
  includeCalibration: boolean;
}

export interface StatsRunsFilterState {
  status: "all" | RunStatus;
  errorCode: "all" | ErrorCode;
  promptConfigHash: string;
  search: string;
  page: number;
  limit: number;
}

export type StatsSyncPhase = "idle" | "syncing" | "loading" | "ready" | "error";

export interface StatsStoreSnapshot {
  hydrated: boolean;
  phase: StatsSyncPhase;
  error: string | null;
  filter: StatsFilterState;
  runsFilter: StatsRunsFilterState;
  syncToken: string | null;
  lastSyncedAt: string | null;
  lastCheckedAtMs: number | null;
  activeRunsBySource: ActiveRunsBySource;
  dashboard: StatsDashboardPayload | null;
  runs: StatsRunsPagePayload | null;
  runsLoading: boolean;
  runsError: string | null;
}

export interface ReservedMetric {
  id: string;
  stage: string;
  title: string;
  description: string;
  preview: string;
}

export const RESERVED_LEARNING_SLOTS: ReadonlyArray<ReservedMetric> = [
  {
    id: "cron",
    stage: "Этап 4",
    title: "Ритм и SLA Cron (7×3)",
    description:
      "Выполнение недельного плана 21 прогон, пре-аллокация якорей, нагрузка по DepletionOverlay и срабатывания cooldown.",
    preview: "SLA 7×3 · повторы якорей · наложение pending",
  },
  {
    id: "editorial",
    stage: "Этап 5",
    title: "Редакционная эффективность",
    description:
      "Acceptance Rate недельных сетов, Human Edit Distance, ранжирование 1-2-3 / Reject All и карта зональных правок копирайтера.",
    preview: "HED · принято из 7 · карта правок абзацев",
  },
  {
    id: "self-learning",
    stage: "Этап 6",
    title: "Эффективность самообучения",
    description:
      "Воронка правил (candidate → active → veto), дельта HED после включения правил и автооткатов промптов.",
    preview: "правила · активные · вето · эффект на pass rate",
  },
];
