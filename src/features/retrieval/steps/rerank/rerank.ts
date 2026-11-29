// Шаг 5. Rerank — только ядро. Toggle + degrade (упал → порядок RRF, бандл не рушим).
import { RERANK_ENABLED, RERANK_OUT } from "../../config/retrieval.config";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { ScoredChunk } from "../../types/retrieval.types";

export interface RerankDeps {
  enabled?: boolean;
  rerankFn?: typeof rerank;
}

export async function rerankCore(
  anchorText: string,
  cands: ScoredChunk[],
  deps: RerankDeps = {},
): Promise<ScoredChunk[]> {
  const enabled = deps.enabled ?? RERANK_ENABLED;
  const rerankFn = deps.rerankFn ?? rerank;

  const sorted = [...cands].sort((a, b) => b.score - a.score);
  const fallback = sorted.slice(0, RERANK_OUT);

  if (!enabled) return fallback;

  try {
    const hits = await withRetry(
      () => rerankFn({ query: anchorText, documents: sorted.map((c) => c.text), topN: RERANK_OUT }),
      { attempts: 3, backoffMs: 800 },
    );
    const byIndex = new Map(hits.map((h) => [h.index, h.relevanceScore]));
    return sorted
      .map((c, i) => ({ c, s: byIndex.get(i) }))
      .filter((x): x is { c: ScoredChunk; s: number } => x.s !== undefined)
      .sort((a, b) => b.s - a.s)
      .slice(0, RERANK_OUT)
      .map(({ c, s }) => ({ ...c, score: s }));
  } catch (e) {
    console.error(`[rerank] degrade на RRF-порядок: ${(e as Error).message}`);
    return fallback;
  }
}