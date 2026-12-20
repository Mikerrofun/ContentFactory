// Константы, пороги гвардов и штрафы скоринга этапа Punctuation.

// Лимит вывода модели (Span-Edit JSON компактный, но у Gemini thinking-токены делят бюджет).
export const PUNCTUATION_MAX_TOKENS = 16_000;

// Дедлайн шага орфографии и пунктуации (мс); переопределяется через env.
export const PUNCTUATION_STEP_TIMEOUT_MS =
  Number(process.env.PUNCTUATION_STEP_TIMEOUT_MS) || 3 * 60 * 1000;

// Детерминированная температура для корректорского прохода.
export const PUNCTUATION_TEMPERATURE = 0;

// Штрафы детерминированного скоринга (шкала 0.00..1.00).
export const PUNCTUATION_SCORE_PENALTIES = {
  orthography: 0.1,
  punctuation: 0.06,
  typography: 0.02,
} as const;

export const PUNCTUATION_SCORE_MIN = 0;
export const PUNCTUATION_SCORE_MAX = 1;

// Пороги локальности для орфографического гварда (отсев синонимов и перефразирования).
export const ORTHOGRAPHY_MAX_WORD_COUNT_DELTA = 1;
export const ORTHOGRAPHY_MIN_EDIT_DISTANCE_ALLOWANCE = 3;
export const ORTHOGRAPHY_MAX_DISTANCE_RATIO = 0.35;

// Порог доли отклонённых правок (>= 30%), при котором запускаем stateful-ретрай
// (как в cleaner): валидные правки применяются сразу, а на повтор уходят только отклонённые.
export const PUNCTUATION_MAX_REJECTED_RATIO = 0.3;
