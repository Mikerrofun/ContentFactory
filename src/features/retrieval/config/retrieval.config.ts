// Все стартовые константы воронки retrieval (v6). Подбор на разметке — позже.
// Ничего не хардкодим в логике шагов.

// Шаг 1. CORE recall (chunk ∪ fact), без гейта.
export const RECALL_GATE = 0.5; // единый гейт на rel (шаг 5); подобрать 0.45–0.5 после eval
export const RECALL_K = 120; // сколько chunk-кандидатов ядра берём (без гейта)
export const CORE_TOP_K = 8; // сколько лучших ядер остаётся после merge chunk+fact (шаг 1)

// Шаг 4. Кросс-дедуп (near-dup).
export const DEDUP_TAU = 0.85; // near-dup порог (chunkEmbedding/factEmbeddings)
export const TEXT_DEDUP_TAU = 0.9; // вербатим-абзацы: token-Jaccard текста выше → дубль

// Depletion: 0 = свежий, 1 = исчерпан; > τ отсеиваем (фильтр обязателен).
export const DEPLETION_TAU = 0.7;

// Шаг 6. MMR по всему embedding-пулу.
export const MMR_LAMBDA = 0.7; // λ·rel − (1−λ)·max_sim
export const MMR_OUT = 20; // сколько оставляем после MMR (весь пул; > суммы cap'ов)
// Резерв слотов по типам (гарантия слоя до MMR-заполнения): number-guard и эталон не вытесняются.
export const MMR_TYPE_FLOOR = { best: 4, swipe: 1, fact: 3 } as const;
// Мин. rel для floor-кандидата (запас над гейтом 0.5): слабый тип не форсируем — floor пропускаем.
export const MMR_FLOOR_MIN = 0.5;

// Шаг 7. Rerank ядра (knowledge/case): перестановка + вето. best/swipe в rerank НЕ участвуют:
// их релевантность меряется как «как писать», а не «о чём» — запрос «текст якоря» для них
// бессмыслен (все получали < порога, слой стиля ложился целиком), а перезапись score
// стирала prior/fresh/бонус S-схемы. Отбор best/swipe — MMR + scoreSpice + caps в assemble.
// Degrade → MMR-порядок.
export const RERANK_ENABLED = true;
export const RERANK_OUT = 50; // сколько reranked-кандидатов шлём в модель (по умолчанию все)
// Право вето rerank (п.6): кандидаты ядра (knowledge/case) с relevanceScore ниже порога
// выбрасываются. Без backfill: слоты не добираем, бандл может стать меньше.
export const RERANK_MIN_SCORE = 0.25;
// Мягкий плюс best за S-схему, совместимую с пилларом якоря по карте VOICE.md §7 (п.7).
// Бонус меньше вклада fresh (до 0.15 при W_FRESH=0.15): прямой pillar уже в prior —
// не дублируем сигнал, сильный по теме best не вылетает, лишь опускается ниже совместимых.
export const BEST_SCHEME_BONUS = 0.05; // совместимая/несовместимая схема: ±BONUS, null — 0

// Единый скоринг 0..1: score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh (ΣW = 1).
// rel — семантика (ядро (chunkSim+factSim)/2; специи chunkSim; audience emotionMatch).
// prior — честный RRF-prior (взвешенное среднее по применимым dims).
// fresh — (1−depletion)^α.
export const W_REL = 0.6;
export const W_PRIOR = 0.25;
export const W_FRESH = 0.15;
export const FRESH_ALPHA = 1.0; // α в (1−depletion)^α

// Шаг 8. Assemble.
export const BUDGET_TOKENS = 50000; // только на бандл (промпт/гард — отдельно)
export const TOKENIZER_MODEL = "gpt-4o"; // энкодер для подсчёта токенов

// Специи — мягкий верхний предел по типам (страховочный; tunable/удаляемый после eval).
export const SPICE_CAPS = { best: 6, swipe: 2, fact: 10, audience: 3 } as const;

// Rerank-вход: обрезка текста (swipe до 40k).
export const RERANK_DOC_CHARS = 8000;

// Главный страх по умолчанию (fear_markers #1 «не справлюсь»).
export const DEFAULT_FEAR = 1;
// Сколько audience-фраз брать, если у якоря нет страха.
export const AUDIENCE_DEFAULT_LIMIT = 3;