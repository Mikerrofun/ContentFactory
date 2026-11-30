// Шаг 2. Взвешенный RRF (честный скор — в lib/rrf). Выход: топ-RRF_TOP.
import { RRF_TOP } from "../../config/retrieval.config";
import { rrfScore } from "../../lib/rrf";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

export { rrfScore } from "../../lib/rrf";

export function fuseRRF(recall: ScoredChunk[], anchor: AnchorProfile): ScoredChunk[] {
  const scored = recall.map((cand, i) => ({ cand, score: rrfScore(i + 1, anchor, cand) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, RRF_TOP).map(({ cand, score }) => ({ ...cand, score }));
}