// Шаг 4. MMR: λ·relevance − (1−λ)·max_sim(к выбранным). Контекст дополняет якорь, не дублирует.
import { MMR_LAMBDA, MMR_OUT } from "../../config/retrieval.config";
import { cosine } from "../../lib/matching";
import type { ScoredChunk } from "../../types/retrieval.types";

export function selectMMR(cands: ScoredChunk[]): ScoredChunk[] {
  const sorted = [...cands].sort((a, b) => b.score - a.score);
  if (sorted.length <= MMR_OUT) return sorted;

  const maxScore = Math.max(...sorted.map((c) => c.score), 0) || 1;
  const relevance = (c: ScoredChunk) => c.score / maxScore;

  const remaining = [...sorted];
  const selected: ScoredChunk[] = [];

  while (selected.length < MMR_OUT && remaining.length > 0) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const c = remaining[i];
      let maxSim = 0;
      for (const s of selected) {
        if (c.embedding && s.embedding) maxSim = Math.max(maxSim, cosine(c.embedding, s.embedding));
      }
      const value = MMR_LAMBDA * relevance(c) - (1 - MMR_LAMBDA) * maxSim;
      if (value > bestVal) {
        bestVal = value;
        bestIdx = i;
      }
    }
    selected.push(remaining.splice(bestIdx, 1)[0]);
  }
  return selected;
}