// Шаг 7. Rerank — ТОЛЬКО ядро (knowledge/case): slot-preserving + вето 0.25.
// Якорь — запрос, сам не ранжируется; best/swipe — без rerank (их задача — «как»,
// а не «о чём»: тематический cross-encoder по тексту якоря для них невалиден,
// все получали < порога и слой стиля ложился целиком; перезапись score дополнительно
// стирала prior/fresh/бонус S-схемы из scoreSpice). fact/audience — без rerank.
// Контракт сортировки: выход модели сортируем по index (иногда hits не по порядку).
// Право вето (п.6): relevanceScore ниже RERANK_MIN_SCORE → кандидат ядра выбрасывается
// без backfill (бандл может стать меньше — убираем мусор, не объём).
// Degrade → исходный MMR-порядок (бандл не рушим).
import { RERANK_ENABLED, RERANK_MIN_SCORE, RERANK_OUT } from "../../config/retrieval.config";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { ScoredChunk } from "../../types/retrieval.types";

export interface RerankDeps {
  enabled?: boolean;
  rerankFn?: typeof rerank;
  // Порог вето; по умолчанию RERANK_MIN_SCORE из конфига.
  minScore?: number;
}

// Типы, участвующие в rerank (только ядро). Остальные (best/swipe/fact/audience) остаются на местах.
const RERANK_TYPES = new Set<ScoredChunk["type"]>(["knowledge", "case"]);
function isReranked(c: ScoredChunk): boolean {
  return RERANK_TYPES.has(c.type);
}

export async function rerankCore(
  anchorText: string,
  cands: ScoredChunk[],
  deps: RerankDeps = {},
): Promise<ScoredChunk[]> {
  const enabled = deps.enabled ?? RERANK_ENABLED;
  const rerankFn = deps.rerankFn ?? rerank;
  const minScore = deps.minScore ?? RERANK_MIN_SCORE;

  const targets: ScoredChunk[] = [];
  cands.forEach((c) => {
    if (isReranked(c)) {
      targets.push(c);
    }
  });
  if (!enabled || targets.length === 0) return cands;

  try {
    const hits = await withRetry(
      () =>
        rerankFn({
          query: anchorText,
          documents: targets.map((c) => c.text.slice(0, 8000)),
          topN: Math.min(targets.length, RERANK_OUT),
        }),
      // дефолт ретрая — shared.
    );
    // Сортируем выход по index (модель может вернуть hits не по порядку).
    const sortedHits = [...hits].sort((a, b) => a.index - b.index);
    const byIndex = new Map(sortedHits.map((h) => [h.index, h.relevanceScore]));
    // Вето (п.6): выживают только scored >= minScore, отсортированные по relevance.
    // Кандидаты без hit в ответе модели (topN < targets) не ветируются — идут следом
    // в исходном порядке со старым score (прежнее поведение degrade).
    const scoredAll = targets.map((c, i) => ({ c, s: byIndex.get(i) }));
    const survived = scoredAll
      .filter((x): x is { c: ScoredChunk; s: number } => x.s !== undefined && x.s >= minScore)
      .sort((a, b) => b.s - a.s)
      .map(({ c, s }) => ({ ...c, score: s }));
    const missing = scoredAll.filter((x) => x.s === undefined).map((x) => x.c);
    const queue = [...survived, ...missing];

    // Slot-preserving среди выживших: заполняем слоты reranked-кандидатов по порядку,
    // отброшенные вето слоты исчезают (без backfill), fact/audience — на своих местах
    // относительно друг друга.
    const out: ScoredChunk[] = [];
    let take = 0;
    for (const c of cands) {
      if (!isReranked(c)) {
        out.push(c);
      } else if (take < queue.length) {
        out.push(queue[take]);
        take += 1;
      }
    }
    return out;
  } catch (e) {
    console.error(`[rerank] degrade на MMR-порядок: ${(e as Error).message}`);
    return cands;
  }
}