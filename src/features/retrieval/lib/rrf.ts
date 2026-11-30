// Честный RRF-скор (общий для ядра и специй). Приоры нормируются по применимым к типу
// измерениям (взвешенное среднее), поэтому knowledge/case/best/swipe/fact сравнимы.
import { FRESH_ALPHA, PRIOR_K, RRF_K, RRF_WEIGHTS } from "../config/retrieval.config";
import { matchFear, matchPillar, matchScheme, matchTopic, matchType } from "./matching";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

interface Dim {
  w: number;
  value: number;
}

// Только измерения, заполненные у обоих (иначе сравнение нечестное).
function applicableDims(anchor: AnchorProfile, cand: ScoredChunk): Dim[] {
  const dims: Dim[] = [{ w: RRF_WEIGHTS.type, value: matchType(anchor, cand) }];
  if (anchor.pillars.length && cand.pillars.length) dims.push({ w: RRF_WEIGHTS.pillar, value: matchPillar(anchor, cand) });
  const schemeApplicable =
    (anchor.sScheme && cand.sScheme) || (anchor.closingType && cand.closingType) || (anchor.format && cand.format);
  if (schemeApplicable) dims.push({ w: RRF_WEIGHTS.scheme, value: matchScheme(anchor, cand) });
  if (anchor.fearClosed.length && (cand.fearClosed?.length ?? 0) > 0)
    dims.push({ w: RRF_WEIGHTS.fear, value: matchFear(anchor, cand) });
  if (anchor.topic && cand.topic) dims.push({ w: RRF_WEIGHTS.topic, value: matchTopic(anchor, cand) });
  return dims;
}

export function rrfScore(rank: number, anchor: AnchorProfile, cand: ScoredChunk): number {
  const base = 1 / (RRF_K + rank);
  const dims = applicableDims(anchor, cand);
  const wsum = dims.reduce((s, d) => s + d.w, 0);
  const prior = wsum > 0 ? dims.reduce((s, d) => s + d.w * d.value, 0) / wsum : 0; // 0..1
  const fresh = RRF_WEIGHTS.fresh * Math.pow(1 - cand.depletion, FRESH_ALPHA);
  return base * (1 + PRIOR_K * prior) + fresh;
}

// Presence — ОТНОСИТЕЛЬНЫЙ бонус внутри набора: насколько кандидат полнее остальных.
// Не абсолют («больше полей = больше»), а разница заполненности vs другие → 0..1.
export function applyPresence(anchor: AnchorProfile, scored: ScoredChunk[]): ScoredChunk[] {
  if (scored.length === 0) return scored;
  const filled = scored.map((c) => applicableDims(anchor, c).length);
  const max = Math.max(...filled);
  const min = Math.min(...filled);
  const spread = max - min;
  if (spread <= 0) return scored; // все одинаковы по заполненности → бонус не нужен
  return scored.map((c, i) => ({ ...c, score: c.score + RRF_WEIGHTS.presence * ((filled[i] - min) / spread) }));
}