// Константы этапа Validation (главный аналитик).
// Текста промпта и константы его версии здесь нет: единственный источник — строка
// ValidationFiles (см. AnalyticAgentPlan §2/§5); loader возвращает { text, version }.

// Имя строки промпта аналитика в таблице ValidationFiles.
export const ANALYST_PROMPT_FILE = "Validation_Analyst_Prompt";

// Вывод аналитика: полный паспорт (реестры + наблюдения) — заметно больше, чем
// обоснование судьи. Старт с порядка JUDGE_MAX_TOKENS (12000), правим по реальным
// выходам/регрессионной фиче; обрезка — главный режим отказа длинного JSON.
export const ANALYST_MAX_TOKENS = 16000;

// Дедлайн шага аналитика (мс); переопределяется env, как STEP_TIMEOUTS в Generation.
export const ANALYST_STEP_TIMEOUT_MS = Number(process.env.ANALYST_STEP_TIMEOUT_MS) || 20 * 60 * 1000;

// Закрытые словари полей паспорта. Используются и как whitelist в validate.ts,
// и как подсказка в промпте. Свободные поля (paragraphs[].function,
// voiceObservations[].tag) словаря не имеют сознательно — до Shadow-калибровки.
export const CLAIM_TYPES = ["fact", "episode", "conclusion", "evaluation", "promise"] as const;
export const NUMBER_KINDS = ["number", "date", "name", "event", "deadline"] as const;
export const TIMELINE_KINDS = ["marker", "sequence", "cause"] as const;
export const REPETITION_KINDS = ["fact", "thought", "formulation", "time_marker", "circularity"] as const;

// Предложения длиннее этого числа слов считаются длинными (longSentenceShare).
// Живёт в JSON паспорта, поэтому порог сдвинется по калибровочным данным без миграции.
export const LONG_SENTENCE_WORDS = 25;

// Порог «тонкого» паспорта (v3): если утверждений меньше, чем абзацев, попытка считается
// неполной и идёт на повтор с подсказкой о полноте; на последней попытке тонкий паспорт
// всё равно принимается (лучше тонкий, чем никакого).
export const MIN_CLAIMS_PER_PARAGRAPH = 1;