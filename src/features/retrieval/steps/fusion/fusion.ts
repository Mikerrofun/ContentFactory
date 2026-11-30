// Шаг 2. Взвешенный RRF (честный скор + относительный presence — в lib/rrf). Выход: топ-RRF_TOP.
import { RRF_TOP } from "../../config/retrieval.config";
import { applyPresence, rrfScore } from "../../lib/rrf";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

export { rrfScore } from "../../lib/rrf";

export function fuseRRF(recall: ScoredChunk[], anchor: AnchorProfile): ScoredChunk[] {
  const scored = recall.map((cand, i) => ({ ...cand, score: rrfScore(i + 1, anchor, cand) }));
  const withPresence = applyPresence(anchor, scored);
  withPresence.sort((a, b) => b.score - a.score);
  return withPresence.slice(0, RRF_TOP);
}