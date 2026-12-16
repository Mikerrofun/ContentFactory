// Константы этапа Validation (главный аналитик).
// Текста промпта и константы его версии здесь нет: единственный источник — строка
// ValidationFiles (см. AnalyticAgentPlan §2/§5); loader возвращает { text, version }.

// Имя строки промпта аналитика в таблице ValidationFiles.
export const ANALYST_PROMPT_FILE = "Validation_Analyst_Prompt";

// Вывод аналитика: полный паспорт (реестры + наблюдения) — заметно больше, чем
// обоснование судьи. Старт с порядка JUDGE_MAX_TOKENS (12000), правим по реальным
// выходам/регрессионной фиче; обрезка — главный режим отказа длинного JSON.
// 15.12.2026 удвоено 32000 → 64000; 16.12.2026 поднято 64000 → 96000 по решению владельца.
export const ANALYST_MAX_TOKENS = 96000;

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

// --- Субагенты-чеки валидации (groundedness и будущие) ---
// Общий базовый промт прибавляется рантаймом ТОЛЬКО к субагентам-чекерам и синтезатору:
// он задаёт единый стиль заключений (полное объяснение 4–6+ предложений на находку,
// одна метрика score), по которому потом работает квалификатор (синтезатор).
// Аналитик этот текст НЕ получает: он описывает текст, а не выносит заключения.
export const SUBAGENTS_BASE_PROMPT_FILE = "Validation_SubAgents_Base_Prompt";
export const GROUNDEDNESS_PROMPT_FILE = "Validation_Groundedness_Prompt";

// Вывод чекера: полные объяснения находок длиннее, чем у судьи, но короче паспорта.
export const GROUNDEDNESS_MAX_TOKENS = 32000;

// Дедлайн шага чекера (мс); переопределяется env, как ANALYST_STEP_TIMEOUT_MS.
export const GROUNDEDNESS_STEP_TIMEOUT_MS = Number(process.env.GROUNDEDNESS_STEP_TIMEOUT_MS) || 12 * 60 * 1000;

// --- Чекер compliance (второй субагент по образцу groundedness) ---
export const COMPLIANCE_PROMPT_FILE = "Validation_Compliance_Prompt";

// Полный GUARDRAILS — строка PromptGenerationsFiles (источник docs/Facts:Case:Best/GUARDRAILS.md);
// compliance получает его целиком третьей частью system (решение владельца, без дистиллята).
export const GUARDRAILS_FILE = "GUARDRAILS";

// Вывод compliance: полные объяснения находок, как у groundedness.
export const COMPLIANCE_MAX_TOKENS = 32000;

// Дедлайн шага compliance (мс); переопределяется env, как у groundedness.
export const COMPLIANCE_STEP_TIMEOUT_MS = Number(process.env.COMPLIANCE_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// --- Чекер voice_tone (третий субагент; warn-only, без бандла, две части system как groundedness) ---
export const VOICE_TONE_PROMPT_FILE = "Validation_Voice_Tone_Prompt";

// Вывод voice_tone: полные объяснения находок при высокой полноте обнаружения.
// Единый лимит чекеров 32000 — решение владельца 15.12.2026 (было 16000; 45000 по той же команде, затем выровнено на 32000).
export const VOICE_TONE_MAX_TOKENS = 32000;

// Дедлайн шага voice_tone (мс); переопределяется env, как у compliance.
export const VOICE_TONE_STEP_TIMEOUT_MS = Number(process.env.VOICE_TONE_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// --- Чекер ai_tells (четвёртый субагент; warn-only, последний из v1-набора чекеров, без бандла) ---
export const AI_TELLS_PROMPT_FILE = "Validation_AI_Tells_Prompt";

// Вывод ai_tells: полные объяснения находок при высокой полноте обнаружения.
// Единый лимит чекеров 32000 — решение владельца 15.12.2026.
export const AI_TELLS_MAX_TOKENS = 32000;

// Дедлайн шага ai_tells (мс); переопределяется env, как у voice_tone.
export const AI_TELLS_STEP_TIMEOUT_MS = Number(process.env.AI_TELLS_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// --- Чекер structure (пятый субагент; warn-only, без бандла, две части system как ai_tells) ---
export const STRUCTURE_PROMPT_FILE = "Validation_Structure_Prompt";

// Вывод structure: полные объяснения находок при высокой полноте обнаружения.
// Лимит 64000 (НЕ единый 32000 соседей) — прямое указание владельца 16.12.2026.
export const STRUCTURE_MAX_TOKENS = 64000;

// Дедлайн шага structure (мс); переопределяется env, как у ai_tells.
export const STRUCTURE_STEP_TIMEOUT_MS = Number(process.env.STRUCTURE_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// --- Агент-синтезатор валидации (сводка всех 5 чекеров раунда в ValidationRun.summary) ---
// Получает только Validation_Synthesizer_Prompt (без Validation_SubAgents_Base_Prompt).
export const SYNTHESIZER_PROMPT_FILE = "Validation_Synthesizer_Prompt";
export const SYNTHESIZER_MAX_TOKENS = 128000;
export const SYNTHESIZER_STEP_TIMEOUT_MS = Number(process.env.SYNTHESIZER_STEP_TIMEOUT_MS) || 10 * 60 * 1000;

// Иерархия приоритетов чекеров (от высшего к низшему) для определения итогового severity
// и акцентов при слиянии (SynthesizerAgentPlan §0/§4).
export const SYNTHESIZER_CHECKER_PRIORITY = [
  "groundedness",
  "structure",
  "ai_tells",
  "compliance",
  "voice_tone",
] as const;

// Закрытый словарь severity находок чекеров (whitelist валидатора + подсказка в промте).
export const SEVERITIES = ["high", "medium", "low"] as const;

// Пороги вердикта кодом (ValidationPlan §3.1): fail < 0.3 ≤ warn < 0.7 ≤ pass.
// Стартовые, калибруются в Shadow по данным §8.
export const VERDICT_FAIL_BELOW = 0.3;
export const VERDICT_WARN_BELOW = 0.7;

// Hard-чекеры: high-находка любого из них сразу даёт вердикт fail,
// даже если остальные score высокие (ValidationPlan §3.1).
// ai_tells добавлен решением владельца 16.12.2026: ИИ-паттерны в тексте — брак высокой тяжести,
// поэтому для него разрешён high (voice_tone/structure остаются warn-only без high).
export const HARD_CHECKERS = ["groundedness", "compliance", "ai_tells"] as const;

// x2-ансамбль чекеров (сложение находок двух моделей кодом).
export const CHECKER_ENSEMBLE_ENABLED = process.env.CHECKER_ENSEMBLE_ENABLED !== "false";

// Порог «тонкого» паспорта (v3; смягчён 15.12.2026 решением владельца): если утверждений
// меньше 90% от числа абзацев, попытка считается неполной и идёт на повтор с подсказкой
// о полноте; на последней попытке тонкий паспорт всё равно принимается (лучше тонкий,
// чем никакого). Мир именно 90%, а не 100%: часть абзацев — заголовки/пункты списка без
// самостоятельного утверждения, и гнать модель за 100% покрытие = лишние перегенерации
// всего паспорта целиком (случай BEST-0005: 113/116 claims упирались в порог 100%).
export const MIN_CLAIMS_PER_PARAGRAPH = 0.9;