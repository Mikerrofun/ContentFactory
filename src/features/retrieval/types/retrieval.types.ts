// Контракты retrieval (v6). Чистые структуры — без БД/сети.

import type { StepCostEntry } from "@/shared/lib/costs";
import type { DepletionOverlay } from "@/shared/types/depletion-overlay";
import type { Trace } from "../eval/types";

export type { DepletionOverlay };

export type ChunkType = "knowledge" | "case" | "fact" | "best" | "swipe" | "audience";
export type CoreType = "knowledge" | "case";
export type SpiceType = "fact" | "best" | "swipe" | "audience";
export type CanPublish = "yes" | "partial" | "no";

// Роль чанка в бандле (меньше число — главнее, см. roles.config).
// best — статика (золотой пост); case → обычный donor (case_proof убран).
export type Role = "anchor" | "donor" | "best" | "swipe" | "fact" | "audience";

// Маркеры best (4 словаря, заполняет LLM).
export interface BestMarkers {
  fear: string[];
  bio: string[];
  emotional: string[];
  anti: string[];
}

// Профиль якоря = «запрос» для обоих трактов (заменяет строку-вход).
export interface AnchorProfile {
  id: string;
  type: CoreType;
  text: string;
  topic: string | null;
  pillars: string[]; // 1+ пилларов (у knowledge 1–3)
  sScheme: string | null;
  closingType: string | null;
  fearClosed: number[];
  markers: BestMarkers | null;
  emotion: string | null;
  depletion: number;
  embedding: number[] | null; // chunkEmbedding якоря (читаем из БД, не считаем)
  factEmbeddings: number[][] | null; // factEmbeddings якоря (читаем из БД, не считаем)
}

// Универсальный кандидат воронки/специй. `score` — единый бленд 0..1.
export interface ScoredChunk {
  id: string;
  type: ChunkType;
  text: string;
  topic: string | null;
  pillars: string[];
  sScheme: string | null;
  closingType: string | null;
  fearClosed: number[] | null;
  markers: BestMarkers | null;
  emotion: string | null;
  depletion: number;
  embedding: number[] | null;
  // type-specific (нужны специям и рендеру)
  canPublish: CanPublish | null;
  allowedContext: string | null;
  forbidden: string[] | null;
  phrase: string | null;
  fearType: number | null;
  whyItWorks: string[] | null;
  structure: string[] | null;
  patternsToBorrow: string[] | null;
  doNotCopy: string[] | null;
  // единый скоринг 0..1 (rel — семантика для гейта; score — бленд для порядка)
  chunkSim?: number;
  factSim?: number;
  factEmbeddings?: number[][];
  score: number;
}

// Что попало в контекст.
export interface ContextChunk {
  id: string;
  type: ChunkType | "anchor";
  role: Role;
  score: number;
}

export type Composition = Record<ChunkType | "anchor", number>;

// Детерминированный прокси (тюнинг, не judge): из финального бандла.
export interface ProxyMetrics {
  typeCoverage: number; // число различных не-anchor типов в бандле
  perType: Record<ChunkType, number>; // счётчики по каждому типу (не сатурируется, в отличие от typeCoverage)
  nearDupSurvived: number; // сколько пар > DEDUP_TAU осталось (после дедупа ≈ 0)
  paragraphDupSurvived: number; // пары с общим абзацем (token-Jaccard > TEXT_DEDUP_TAU), пропущенным embedding-дедупом
}

// След воронки (v6 стадии).
export interface Counters {
  recallCore: number;
  recallSpices: number;
  union: number;
  dedup: number;
  gate: number;
  mmr: number;
  rerankOut: number;
  context: number;
}

export interface RerankErrorMeta {
  error: unknown;
  message: string;
  attempts: number;
  model: string | null;
}

export interface BundleInput {
  anchorId: string;
  trace?: boolean;
  signal?: AbortSignal;
  depletionOverlay?: DepletionOverlay;
}

export interface BundleResult {
  context: string;
  chunks: ContextChunk[];
  composition: Composition;
  counters: Counters;
  truncated: boolean;
  anchor: { id: string; profile: AnchorProfile };
  proxy: ProxyMetrics;
  trace?: Trace;
  rerankCost?: StepCostEntry;
  rerankError?: RerankErrorMeta;
}