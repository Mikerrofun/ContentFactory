// Константы и пороги этапа перегенерации (Regeneration).

// Имена системного промпта и красных линий в таблице PromptGenerationsFiles.
export const REGENERATION_PROMPT_FILE = "Regeneration_Prompt";
export const GUARDRAILS_FILE = "GUARDRAILS";

// Три эталонных поста BEST из БД (камертон живого тона и ритма; порядок фиксирован).
export const REGENERATOR_BEST_EXAMPLE_IDS = ["BEST-0003", "BEST-0022", "BEST-0010"] as const;

// Лимит вывода модели (128k с запасом на длинное осмысление и полный текст поста).
export const REGENERATOR_MAX_TOKENS = 128000;

// Дедлайн шага перегенерации (мс); переопределяется через env.
export const REGENERATOR_STEP_TIMEOUT_MS =
  Number(process.env.REGENERATOR_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// Температура по режимам редактуры.
export const REGENERATOR_TEMPERATURES = {
  surgical: 0.3,
  deep: 0.45,
} as const;

// Порог числа серьёзных замечаний (high / medium) для переключения в режим deep.
export const REGENERATOR_DEEP_ISSUES_THRESHOLD = 3;

// Порог общего числа замечаний (включая low) для переключения в режим deep.
export const REGENERATOR_DEEP_TOTAL_ISSUES_THRESHOLD = 5;

// Максимально допустимое отклонение длины итогового текста от исходного (±35%).
export const REGENERATOR_MAX_LEN_DELTA = 0.35;

// Допустимые значения поля action в отчёте редактора <fixes>.
export const REGENERATION_FIX_ACTIONS = [
  "removed",
  "rewritten",
  "corrected_from_bundle",
  "kept_low",
] as const;

// Чекеры, выносимые в верхнюю сводку обязательных замечаний (high / medium).
export const REGENERATION_PRIORITY_CHECKERS = [
  "groundedness",
  "compliance",
  "ai_tells",
] as const;

// Пороги мягкого Quote-Survival Guard:
// короткие high-цитаты (< 3 слов и < 15 символов) не блокируют проход, а дают warning.
export const QUOTE_SURVIVAL_MIN_WORDS = 3;
export const QUOTE_SURVIVAL_MIN_CHARS = 15;
export const QUOTE_SURVIVAL_OVERLAP_THRESHOLD = 0.75;
export const QUOTE_SURVIVAL_MIN_CONTENT_TOKENS = 2;
