// Шаг 2. Взвешенный RRF — честный: приоры нормируются по применимым к типу измерениям,
// поэтому knowledge (без pillar/scheme/fear) не «проваливается» за пустые поля.
import { FRESH_ALPHA, PRIOR_K, RRF_K, RRF_TOP, RRF_WEIGHTS } from "../../config/retrieval.config";
import { matchFear, matchPillar, matchScheme, matchTopic, matchType } from "../../lib/matching";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

interface Dim {
  w: number;
  value: number;
}

// Только те измерения, что реально заполнены у обоих (иначе сравнение нечестное).
function applicableDims(anchor: AnchorProfile, cand: ScoredChunk): Dim[] {
  const dims: Dim[] = [{ w: RRF_WEIGHTS.type, value: matchType(anchor, cand) }];
  if (anchor.pillar && cand.pillar) dims.push({ w: RRF_WEIGHTS.pillar, value: matchPillar(anchor, cand) });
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
  // prior — взвешенное СРЕДНЕЕ по применимым (не сумма): 0..1, сравнимо между типами.
  const prior = wsum > 0 ? dims.reduce((s, d) => s + d.w * d.value, 0) / wsum : 0;
  const fresh = RRF_WEIGHTS.fresh * Math.pow(1 - cand.depletion, FRESH_ALPHA);
  return base * (1 + PRIOR_K * prior) + fresh;
}

export function fuseRRF(recall: ScoredChunk[], anchor: AnchorProfile): ScoredChunk[] {
  const scored = recall.map((cand, i) => ({ cand, score: rrfScore(i + 1, anchor, cand) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, RRF_TOP).map(({ cand, score }) => ({ ...cand, score }));
}