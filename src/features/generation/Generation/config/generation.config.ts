// Константы шага Generation (G1..G6). Модели/температуры/инструкции — здесь.

// Слоты multi-gen (G3): температура + метка. Инструкция (угол) подставляется из пула
// DRAFT_ANGLES по seed от run — чтобы разные заходы попадались чаще и ни один слот не был
// «заточен» под судью. Порядок температур фиксирован (label 1/2/3).
export const DRAFT_SLOTS = [
  { label: "1", temperature: 0.7 },
  { label: "2", temperature: 0.85 },
  { label: "3", temperature: 1.0 },
] as const;

// Запас токенов вывода для мультигенерации драфтов (G3) с учётом длинного reasoning.
// Для провайдеров с меньшим потолком (modelrun/fp4, pareto-inference/nvfp4 = 131_072)
// транспорт клампит maxTokens автоматически через PROVIDER_MAX_TOKENS_CAP.
export const DRAFTS_MAX_TOKENS = 164_000;

// Имена промптов генерации в БД (PromptGenerationsFiles).
export const DRAFT_ANGLES_FILE = "Draft_Angles";
export const JUDGE_BASE_PROMPT_FILE = "Judge_Base_Prompt";
export const JUDGE_TIEBREAKER_PROMPT_FILE = "Judge_Tiebreaker_Prompt";
export const JUDGE_WINNER_SUMMARY_PROMPT_FILE = "Judge_Winner_Summary_Prompt";

// Имя файла правил судьи в PromptGenerationsFiles (G5, rules).
export const JUDGE_RULES_FILE = "Generation_Judge_Rules";

// Имя микропромпта чистильщика в PromptGenerationsFiles (G2).
export const CLEANER_PROMPT_FILE = "Generation_Cleaner_Prompt";

// Вывод cleaner под SEARCH/REPLACE диффы только по секции 01 (G2 v3).
export const CLEANER_MAX_TOKENS = 82_000;

// Доля потери длины при чистке (0..1), округлённая ВНИЗ до целого процента (G2 v3).
// Floor — здесь, чтобы UI-formatPercent (round) не двоил округление.
export function cleanerLossRatio(original: string, cleaned: string): number {
  if (original.length === 0) return 0;
  const drop = (original.length - cleaned.length) / original.length;
  const clamped = Math.max(0, Math.min(1, drop));
  return Math.floor(clamped * 100) / 100;
}

// Вывод судьи (G5): обоснование по 10 правилам + JSON. С запасом, чтобы JSON не обрезался
// на середине строки (обрезка → невалидный JSON → «не удалось получить валидный вердикт»).
export const JUDGE_MAX_TOKENS = 12000;

// Вывод суммаризатора обоснований победителя (компактный JSON specific + general_notes).
export const JUDGE_SUMMARY_MAX_TOKENS = 4000;

// Попытки validate-циклов — RETRY_DEFAULTS.validateAttempts (shared).

// Корневой дедлайн всего шага Generation (G1..G7) — страховка на весь прогон: если что-то
// зависнет, прогон падает по AbortError за GEN_RUN_TIMEOUT_MS, а не висит. Переопределяется env.
// Дефолт 20 мин; внешний кап стрима (PIPELINE_RUN_TIMEOUT_MS) должен быть больше.
export const GEN_RUN_TIMEOUT_MS = Number(process.env.GEN_RUN_TIMEOUT_MS) || 20 * 60 * 1000;

// Дедлайны по шагам (мс): каждый шаг падает сам, не дожидаясь корневого, и с понятной
// ошибкой («judge: превышен дедлайн шага»). Долгие шаги (cleaner/drafts/judge) — 10 мин
// с запасом на ретраи. Корневой кап — общий предохранитель.
export const STEP_TIMEOUTS = {
  cleaner: Number(process.env.CLEANER_STEP_TIMEOUT_MS) || 10 * 60 * 1000,
  drafts: Number(process.env.DRAFTS_STEP_TIMEOUT_MS) || 10 * 60 * 1000,
  judge: Number(process.env.JUDGE_STEP_TIMEOUT_MS) || 10 * 60 * 1000,
} as const;

// Guard cleaner (G2): допустимые потери при чистке (доли от оригинала).
export const CLEANER_MAX_LEN_DROP = 0.3; // потеря длины > 30% → fail
export const CLEANER_MAX_DIGIT_DROP = 0.12; // потеря цифр/фактов > 12% → fail
export const CLEANER_MAX_REJECT_RATIO = 0.3; // отклонено ≥ 30% SEARCH-блоков → fail (stateful retry)
