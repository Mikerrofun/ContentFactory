// Все стартовые константы воронки retrieval (MVP). Подбор на разметке — позже.
// Ничего не хардкодим в логике шагов.

// Шаг 1. Vector recall (только ядро).
export const RECALL_GATE = 0.55; // порог косинуса
export const RECALL_K = 120; // сколько кандидатов берём из recall

// Шаг 2. Взвешенный RRF.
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
} as const;

// Шаг 3. Фильтр depletion (0 = свежий, 1 = исчерпан).
export const DEPLETION_TAU = 0.7; // выше — ресурса почти нет

// Шаг 4. MMR.
export const MMR_LAMBDA = 0.7; // λ·relevance − (1−λ)·max_sim
export const MMR_OUT = 12; // сколько оставляем после MMR

// Шаг 5. Rerank (только ядро, degrade, toggle).
export const RERANK_ENABLED = false; // MVP: выключен, фильтров хватает
export const RERANK_OUT = 8; // сколько ядерных доноров берём

// Состав ядра (мягкая квота).
export const CORE_DONORS = 8; // якорь + 8 соседей
export const KNOWLEDGE_DONORS_MIN = 3;
export const KNOWLEDGE_DONORS_MAX = 5;
export const CASE_PROOF_MIN = 2;
export const CASE_PROOF_MAX = 3;

// Шаг 7. Assemble.
export const BUDGET_TOKENS = 50000; // только на бандл (промпт/гард — отдельно)
export const TOKENIZER_MODEL = "gpt-4o"; // энкодер для подсчёта токенов

// Шаг 6. Специи — мягкие лимиты (target / maxExtra / qualityThreshold).
export const SPICE_CAPS = {
  best: { target: 3, maxExtra: 2, qualityThreshold: 0.5 },
  swipe: { target: 2, maxExtra: 1, qualityThreshold: 0.5 },
  fact: { target: 15, maxExtra: 0, qualityThreshold: 0.5 },
  audience: { target: 15, maxExtra: 0, qualityThreshold: 0.0 },
} as const;

// Шаг 6. Семантический тракт специй (best/swipe/fact): recall по chunkEmbedding → rerank.
// audience — без вектора (fear/дефолт).
export const SPICE_SEMANTIC = {
  topN: { best: 20, swipe: 20, fact: 25 }, // сколько берём до rerank
  rerankOut: { best: 5, swipe: 3, fact: 15 }, // сколько после rerank (= cap)
  rerankDocChars: 8000, // обрезка текста для rerank-входа (swipe до 40k)
  blend: {
    // score = wSemantic·semantic + wMetadata·metadata
    knowledge: { semantic: 0.75, metadata: 0.25 }, // у knowledge метаданных нет → semantic основной
    case: { semantic: 0.4, metadata: 0.6 }, // у case метаданные богатые
  },
} as const;

// Веса per-type скора специй (metadata-часть).
export const SPICE_WEIGHTS = {
  best: { pillar: 0.35, scheme: 0.25, markers: 0.25, topic: 0.15 },
  swipe: { pillar: 0.6, format: 0.4 },
} as const;

// Главный страх по умолчанию (fear_markers #1 «не справлюсь»).
export const DEFAULT_FEAR = 1;
// Сколько audience-фраз брать, если у якоря нет страха.
export const AUDIENCE_DEFAULT_LIMIT = 3;