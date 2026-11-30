// Все стартовые константы воронки retrieval (MVP). Подбор на разметке — позже.
// Ничего не хардкодим в логике шагов.

// Шаг 1. Vector recall (только ядро).
export const RECALL_GATE = 0.55; // порог косинуса (ядро)
export const RECALL_K = 120; // сколько кандидатов берём из recall

// Шаг 2. Взвешенный RRF (честный, per-type).
export const RRF_K = 60; // константа RRF по рангам
export const RRF_TOP = 50; // сколько кандидатов остаётся после fusion
export const PRIOR_K = 1.0; // сила приоров: base·(1 + PRIOR_K·prior)
export const FRESH_ALPHA = 1.0; // α в (1−depletion)^α
export const RRF_WEIGHTS = {
  type: 0.2,
  pillar: 0.15,
  scheme: 0.15,
  fear: 0.15,
  topic: 0.1,
  fresh: 0.15,
  presence: 0.1, // ОТНОСИТЕЛЬНЫЙ бонус за заполненность (разница vs другие кандидаты, не абсолют)
} as const;

// Шаг 3. Фильтр depletion (0 = свежий, 1 = исчерпан).
export const DEPLETION_TAU = 0.7; // выше — ресурса почти нет

// Шаг 4. MMR.
export const MMR_LAMBDA = 0.7; // λ·relevance − (1−λ)·max_sim
export const MMR_OUT = 12; // сколько оставляем после MMR (ядро)

// Шаг 5. Rerank ЯДРА (knowledge/case) + best/swipe. Degrade → RRF-порядок.
export const RERANK_ENABLED = true;
export const RERANK_OUT = 8; // сколько ядерных доноров берём

// Состав ядра: топ-CORE_DONORS по честному скору (без per-type квот).
export const CORE_DONORS = 8; // якорь + 8 соседей
export const CASE_PROOF_MAX = 3; // сколько case-соседей помечаем как case_proof

// Шаг 7. Assemble.
export const BUDGET_TOKENS = 50000; // только на бандл (промпт/гард — отдельно)
export const TOKENIZER_MODEL = "gpt-4o"; // энкодер для подсчёта токенов

// Шаг 6. Специи.
// Мягкие cap'ы (max) по типам — состав не фиксируем, только ограничиваем.
export const SPICE_CAPS = { best: 3, swipe: 2, fact: 10, audience: 5 } as const;
// Нижний semantic-порог (косинус якорь↔специя) для best/swipe. fact — без него (number-guard).
export const SPICE_SEM_GATE = 0.55;
// Rerank только для best/swipe (у них хорошие тексты); fact/audience/ядро — без rerank.
export const SPICE_RERANK = { enabled: true, types: ["best", "swipe"] } as const;
export const RERANK_DOC_CHARS = 8000; // обрезка текста для rerank-входа (swipe до 40k)
// Факты-анти-паттерны (обещания денег/дохода) — в бандл не берём.
export const FACT_EXCLUDE_PATTERNS = [
  /обеща/i,
  /гаранти/i,
  /заработ/i,
  /доход/i,
  /прибыл/i,
  /выручк/i,
  /миллион/i,
  /\bмлн\b/i,
  /\d[\d\s]*(руб|₽|\$)/i,
] as const;

// Главный страх по умолчанию (fear_markers #1 «не справлюсь»).
export const DEFAULT_FEAR = 1;
// Сколько audience-фраз брать, если у якоря нет страха.
export const AUDIENCE_DEFAULT_LIMIT = 3;