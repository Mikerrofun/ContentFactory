// Единый скоринг 0..1 (общий для ядра и специй). Без presence и без рангов (ранги из
// двух recall-источников несравнимы). Честный RRF-prior сохраняется как взвешенное
// среднее по применимым dims — knowledge без pillar/fear не проваливается.
import { FRESH_ALPHA, W_FRESH, W_PRIOR, W_REL } from "../config/retrieval.config";
import { matchFear, matchPillar, matchScheme, matchTopic, matchType } from "./matching";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

interface Dim {
  w: number;
  value: number;
}

// Только измерения, заполненные у обоих (иначе сравнение нечестное).
function applicableDims(anchor: AnchorProfile, cand: ScoredChunk): Dim[] {
  const dims: Dim[] = [{ w: 0.2, value: matchType(anchor, cand) }];
  if (anchor.pillars.length && cand.pillars.length) dims.push({ w: 0.15, value: matchPillar(anchor, cand) });
  const schemeApplicable =
    (anchor.sScheme && cand.sScheme) || (anchor.closingType && cand.closingType) || (anchor.format && cand.format);
  if (schemeApplicable) dims.push({ w: 0.15, value: matchScheme(anchor, cand) });
  if (anchor.fearClosed.length && (cand.fearClosed?.length ?? 0) > 0)
    dims.push({ w: 0.15, value: matchFear(anchor, cand) });
  if (anchor.topic && cand.topic) dims.push({ w: 0.1, value: matchTopic(anchor, cand) });
  return dims;
}

// Честный prior: взвешенное СРЕДНЕЕ по применимым dims (0..1).
export function prior(anchor: AnchorProfile, cand: ScoredChunk): number {
  const dims = applicableDims(anchor, cand);
  const wsum = dims.reduce((s, d) => s + d.w, 0);
  return wsum > 0 ? dims.reduce((s, d) => s + d.w * d.value, 0) / wsum : 0;
}

// Свежесть: (1 − depletion)^α (0..1).
export function fresh(cand: ScoredChunk): number {
  return Math.pow(1 - cand.depletion, FRESH_ALPHA);
}

// rel — семантика. Ядро = (chunkSim + factSim)/2 (гард: нет factSim → chunkSim);
// специи (best/swipe/fact) = chunkSim; audience = emotionMatch (fearMatch добавлен при fearType).
export function rel(anchor: AnchorProfile, cand: ScoredChunk): number {
  const chunkSim = cand.chunkSim ?? 0;
  const factSim = cand.factSim;
  // Ядро: factSim задан (число) → среднее; иначе rel = chunkSim.
  if (factSim !== undefined && factSim !== null) return (chunkSim + factSim) / 2;
  return chunkSim;
}

// Единый бленд 0..1: score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh (ΣW = 1).
// Только для ранжирования; гейт (шаг 5) — на rel, не на бленде.
export function blendScore(relValue: number, priorValue: number, freshValue: number): number {
  const s = W_REL * relValue + W_PRIOR * priorValue + W_FRESH * freshValue;
  return Math.max(0, Math.min(1, s));
}

// Совместимость: rrfScore(rank, anchor, cand) → единый бленд (rank игнорируется в v6).
export function rrfScore(_rank: number, anchor: AnchorProfile, cand: ScoredChunk): number {
  return blendScore(rel(anchor, cand), prior(anchor, cand), fresh(cand));
}