// Шаг 7. Rerank — ядро (knowledge/case) + best/swipe общего пула (slot-preserving).
// Якорь — запрос, сам не ранжируется; fact/audience — без rerank.
// Контракт сортировки: выход модели сортируем по index (иногда hits не по порядку).
// Degrade → исходный MMR-порядок (бандл не рушим).
import { RERANK_ENABLED, RERANK_OUT } from "../../config/retrieval.config";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { ScoredChunk } from "../../types/retrieval.types";

export interface RerankDeps {
  enabled?: boolean;
  rerankFn?: typeof rerank;
}

// Типы, участвующие в rerank (4). Остальные (fact/audience) остаются на местах.
const RERANK_TYPES = new Set<ScoredChunk["type"]>(["knowledge", "case", "best", "swipe"]);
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

  // Позиции reranked-кандидатов в MMR-списке (слоты, которые они занимают).
  const slots: number[] = [];
  const targets: ScoredChunk[] = [];
  cands.forEach((c, i) => {
    if (isReranked(c)) {
      slots.push(i);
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
      { attempts: 3, backoffMs: 800 },
    );
    // Сортируем выход по index (модель может вернуть hits не по порядку).
    const sortedHits = [...hits].sort((a, b) => a.index - b.index);
    const byIndex = new Map(sortedHits.map((h) => [h.index, h.relevanceScore]));
    // Порядок reranked по убыванию relevance.
    const reordered = targets
      .map((c, i) => ({ c, s: byIndex.get(i) }))
      .filter((x): x is { c: ScoredChunk; s: number } => x.s !== undefined)
      .sort((a, b) => b.s - a.s)
      .map(({ c, s }) => ({ ...c, score: s }));

    // Slot-preserving: кладём reordered в слоты reranked-кандидатов, остальное — как было.
    const out = [...cands];
    const n = Math.min(slots.length, reordered.length);
    for (let i = 0; i < n; i += 1) out[slots[i]] = reordered[i];
    return out;
  } catch (e) {
    console.error(`[rerank] degrade на MMR-порядок: ${(e as Error).message}`);
    return cands;
  }
}