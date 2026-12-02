// Шаг 6. MMR: λ·rel − (1−λ)·max_sim(к выбранным). По кандидатам с вектором (ядро+специи).
// audience — вне MMR (добавляется после MMR, до cap).
// MMR_TYPE_FLOOR — резерв слотов по типам (гарантия слоя), остальное добирается MMR.
// MMR_FLOOR_MIN — floor только для кандидатов с rel ≥ порога (слабый тип не форсируем).
import { MMR_FLOOR_MIN, MMR_LAMBDA, MMR_OUT, MMR_TYPE_FLOOR, TEXT_DEDUP_TAU } from "../../config/retrieval.config";
import { rel } from "../../lib/rrf";
import { cosine } from "../../lib/matching";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

// Токены текста (unicode-буквы/цифры, lower).
function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

// Дедуп audience между собой (нет вектора) по token-Jaccard: оставляем высший score.
function dedupAudience(list: ScoredChunk[]): ScoredChunk[] {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  const kept: ScoredChunk[] = [];
  for (const c of sorted) {
    const dup = kept.some((k) => {
      const ta = tokens(k.text);
      const tb = tokens(c.text);
      if (ta.size === 0 || tb.size === 0) return false;
      let inter = 0;
      for (const t of ta) if (tb.has(t)) inter += 1;
      const union = new Set([...ta, ...tb]).size;
      return union > 0 && inter / union > TEXT_DEDUP_TAU;
    });
    if (!dup) kept.push(c);
  }
  return kept;
}

// rel для MMR — единый score (0..1), нормированный по максимуму пула.
// profile опционален (тесты/DI): без него floor-мин сверяется по score.
export function selectMMR(cands: ScoredChunk[], profile?: AnchorProfile): ScoredChunk[] {
  const audience = dedupAudience(cands.filter((c) => c.type === "audience"));
  const pool = cands.filter((c) => c.type !== "audience");

  const sorted = [...pool].sort((a, b) => b.score - a.score);
  if (sorted.length <= MMR_OUT) return [...sorted, ...audience];

  const maxScore = Math.max(...sorted.map((c) => c.score), 0) || 1;
  const relevance = (c: ScoredChunk) => c.score / maxScore;
  // rel-значение кандидата для floor-мина (с profile — честный rel; иначе — score).
  const relOf = (c: ScoredChunk) => (profile ? rel(profile, c) : c.score);

  const remaining = [...sorted];
  const selected: ScoredChunk[] = [];

  // 1. Floor: гарантируем min слотов/тип (по score), но только среди rel ≥ MMR_FLOOR_MIN.
  // Если у типа нет ни одного достаточно релевантного — floor пропускаем (не форсируем слабый).
  for (const [type, n] of Object.entries(MMR_TYPE_FLOOR)) {
    const ofType = remaining
      .filter((c) => c.type === type && relOf(c) >= MMR_FLOOR_MIN)
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
    for (const c of ofType) {
      selected.push(c);
      remaining.splice(remaining.indexOf(c), 1);
    }
  }

  // 2. MMR-заполнение остальных слотов (diversity).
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
  // audience добавляется после MMR (вне пула).
  return [...selected, ...audience];
}