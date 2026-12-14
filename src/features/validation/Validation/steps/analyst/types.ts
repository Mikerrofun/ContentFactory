// Контракты шага аналитика: паспорт текста и зависимости шага. Чистые структуры — без БД/сети.
import type { CLAIM_TYPES, NUMBER_KINDS, REPETITION_KINDS, TIMELINE_KINDS } from "../../config/validation.config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

export type ClaimType = (typeof CLAIM_TYPES)[number];
export type NumberKind = (typeof NUMBER_KINDS)[number];
export type TimelineKind = (typeof TIMELINE_KINDS)[number];
export type RepetitionKind = (typeof REPETITION_KINDS)[number];

// Кодовый блок метрик паспорта (§3.5): считает код из сырого текста, модель его не пишет.
// Счётчики маркеров — distinct labels детектора (кап 20/ключ, MAX_MARKERS_PER_KEY).
export interface PassportMetrics {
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

// Семантические блоки паспорта (§4). Пишет LLM; цитаты — дословно.
// Статус паспорта: разбор, а не истина — чекеры вправе с ним не согласиться.
export interface ParagraphPassport {
  index: number;
  function: string;
  linkToNeighbor: string | null;
  chars: number;
}

export interface ClaimRecord {
  id: string;
  type: ClaimType;
  text: string;
  quote: string;
  paragraphIndex: number;
}

export interface NumberRecord {
  kind: NumberKind;
  value: string;
  quote: string;
  paragraphIndex: number;
}

export interface TimelineRecord {
  kind: TimelineKind;
  quotes: string[];
  paragraphIndex: number;
}

export interface RepetitionRecord {
  kind: RepetitionKind;
  quotes: string[];
  paragraphIndexes: number[];
}

export interface TransitionsBlock {
  openings: string[];
  finale: string[];
}

export interface VoiceObservation {
  tag: string;
  quote: string;
  paragraphIndex: number;
}

export interface SuspiciousRecord {
  quote: string;
  paragraphIndex: number;
  reason: string;
}

export interface TitleBlock {
  quote: string;
  observations: string[];
}

// Паспорт после нормализации: все блоки присутствуют, metrics — кодовый,
// title только когда заголовок передан на вход.
export interface TextPassport {
  summary: string;
  paragraphs: ParagraphPassport[];
  claims: ClaimRecord[];
  numbers: NumberRecord[];
  timeline: TimelineRecord[];
  repetitions: RepetitionRecord[];
  transitions: TransitionsBlock;
  voiceObservations: VoiceObservation[];
  suspicious: SuspiciousRecord[];
  title?: TitleBlock;
  metrics: PassportMetrics;
}

// Вход шага аналитика: только текст и метаданные прогона (без бандла и системных контекстов).
export interface AnalystInput {
  text: string;
  title?: string | null;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// Результат шага аналитика. attempts/droppedQuotes — наблюдаемость для калибровки.
export interface AnalystResult {
  passport: TextPassport;
  model: string;
  cost: number;
  promptVersion: string;
  attempts: number;
  droppedQuotes: number;
}

// DI-зависимости аналитика (зеркало JudgeDeps).
// loadMarkerRules нужен оркестратору для metrics.ts в батче BEST; сам шаг LLM словари не читает.
export interface AnalystDeps {
  chat?: ChatFn;
  loadAnalystPrompt?: () => Promise<{ text: string; version: string }>;
  loadMarkerRules?: () => Promise<MarkerRule[]>;
  extractJsonObject?: (raw: string) => string | null;
}
