// Клиентские типы вкладки «Статистика» User Studio (реэкспорт серверных контрактов + UI-состояние стора).
import type { PostType, RunStatus } from "@/generated/prisma/client";
import type { ErrorCode } from "@/shared/lib/error-codes";
import type {
  ActiveRunsBySource,
  CheckerQualityItem,
  ChunkTypeInventoryItem,
  ContourComparisonItem,
  DraftAngleStatItem,
  DraftTemperatureStatItem,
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
  DraftAngleStatItem,
  DraftTemperatureStatItem,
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
    id: "editorial",
    stage: "Этап 3",
    title: "Редакционная эффективность",
    description:
      "Acceptance Rate недельных сетов, Human Edit Distance и карта зональных правок копирайтера.",
    preview: "HED · принято из 7 · карта правок абзацев",
  },
  {
    id: "depletion-cron",
    stage: "Этапы 4–5",
    title: "Изнашиваемость и ритм Cron",
    description:
      "Фактическое списание ресурса чанков ядра, просадки по cooldown и выполнение недельного плана 21 прогон.",
    preview: "Runway по пилларам · SLA расписания · повторы якорей",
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
