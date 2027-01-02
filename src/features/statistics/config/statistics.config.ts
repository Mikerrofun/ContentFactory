// Константы, пороги, регулярки и справочники подписей подэтапа statistics.
import type { PipelineCostStep, ValidationCostStep } from "@/shared/lib/costs";
import type { PostType } from "@/generated/prisma/client";
import { DEPLETION_TAU } from "@/features/retrieval/config/retrieval.config";

// Инкремент форсирует автоматический полный rebuild всех StatsDailyRollup.
export const ROLLUP_SCHEMA_VERSION = 6;

export const STATS_SYNC_GLOBAL_ID = "global";

// Пара 32-битных ключей для pg_try_advisory_xact_lock внутри транзакции updateStatistics().
export const STATS_ADVISORY_LOCK_NS = 702411;
export const STATS_ADVISORY_LOCK_ID = 2;

export const STATS_MODES = ["cron", "dev", "summary"] as const;
export const STATS_PERIODS = ["7d", "30d", "90d", "all", "custom"] as const;

export const WEEKLY_CRON_TARGET_RUNS = 21;
export const MONTHLY_CRON_TARGET_RUNS = 90;
export const FRESH_DEPLETION_THRESHOLD = DEPLETION_TAU;
export const WEEKLY_APPROVED_POSTS = 7;

export const PILLAR_ORDER: readonly PostType[] = ["proof", "method", "trust", "human"];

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

export const CHUNK_TYPE_ORDER = [
  "knowledge",
  "case",
  "fact",
  "best",
  "swipe",
  "audience",
] as const;

export const CHUNK_TYPE_LABELS: Record<(typeof CHUNK_TYPE_ORDER)[number], string> = {
  knowledge: "Knowledge · База знаний",
  case: "Case · Кейсы",
  fact: "Fact · Факты",
  best: "Best · Эталонные посты",
  swipe: "Swipe · Свайпы",
  audience: "Audience · Аудитория",
};

export const VALIDATION_CHECKERS = [
  "groundedness",
  "compliance",
  "voice_tone",
  "ai_tells",
  "structure",
] as const;

export type ValidationCheckerId = (typeof VALIDATION_CHECKERS)[number];

export const CHECKER_LABELS: Record<ValidationCheckerId, string> = {
  groundedness: "Фактология",
  compliance: "Комплаенс",
  voice_tone: "Голос и тон",
  ai_tells: "AI-маркеры",
  structure: "Структура",
};

export const PIPELINE_STEP_LABELS: Record<PipelineCostStep | "validation" | "depletion", string> = {
  eval: "Eval · Оценка бандла",
  cleaned: "Cleaner · Чистка контекста",
  drafts: "Drafts · 3 черновика",
  judge: "Judge · Судья черновиков",
  validation: "Validation · Валидация",
  regeneration: "Regeneration · Редактура",
  punctuation: "Punctuation · Пунктуация",
  title: "Title · Заголовок",
  depletion: "Depletion · Износ чанков",
};

export const VALIDATION_SUBSTEP_LABELS: Record<ValidationCostStep, string> = {
  analyst: "Аналитик (паспорт)",
  groundedness: "Фактология ×2",
  compliance: "Комплаенс ×2",
  voice_tone: "Голос и тон ×2",
  ai_tells: "AI-маркеры ×2",
  structure: "Структура ×2",
  synthesizer: "Синтезатор",
};

export const ERROR_STEP_LABELS: Record<string, string> = {
  bundle: "Retrieval · Бандл",
  eval: "Eval · Оценка",
  assembled: "Assembled · Сборка",
  cleaned: "Cleaner · Чистка",
  drafts: "Drafts · Черновики",
  judge: "Judge · Судья",
  regeneration: "Regeneration · Редактура",
  punctuation: "Punctuation · Пунктуация",
  title: "Title · Заголовок",
  timeout: "Timeout · Лимит времени",
  analyst: "Аналитик",
  groundedness: "Фактология",
  compliance: "Комплаенс",
  voice_tone: "Голос и тон",
  ai_tells: "AI-маркеры",
  structure: "Структура",
  synthesizer: "Синтезатор",
  post_facts: "Depletion · Факты поста",
  embeddings: "Depletion · Эмбеддинги",
  fact_judge: "Depletion · Чекер фактов",
};

export const MODEL_PROFILE_LABELS: Record<string, string> = {
  base: "Base (OpenRouter)",
  gemini: "Gemini",
  claudehub: "ClaudeHub",
  unknown: "Не указан",
};

export const RUN_SOURCE_LABELS: Record<string, string> = {
  cron: "Cron · Продакшн",
  dev: "Dev · Разработка",
  calibration: "Calibration · Калибровка",
};

// Регулярки извлечения канонических кодов маркеров M01..M22 и C01..C08
// (поддерживают кириллические М/С и латинские M/C, 1 или 2 цифры).
export const MARKER_M_REGEX = /(?:^|[^A-Za-zА-Яа-яЁё0-9])([MМ])0?([1-9]|1[0-9]|2[0-2])(?![0-9])/gi;
export const MARKER_C_REGEX = /(?:^|[^A-Za-zА-Яа-яЁё0-9])([CС])0?([1-8])(?![0-9])/gi;

// Максимум дневных точек на графике тренда до автоматической группировки по неделям.
export const MAX_DAILY_TREND_POINTS = 45;

// Размер выборки последних сбоев для быстрого перехода в /dev.
export const RECENT_ERRORS_LIMIT = 10;

// Лимит пагинации реестра прогонов.
export const RUNS_PAGE_DEFAULT_LIMIT = 20;
export const RUNS_PAGE_MAX_LIMIT = 100;
