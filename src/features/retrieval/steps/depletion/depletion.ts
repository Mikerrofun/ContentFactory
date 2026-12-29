// Шаг 3. Фильтр depletion: 0 = свежий, 1 = исчерпан; > τ отсеиваем.
import { DEPLETION_TAU } from "../../config/retrieval.config";
import type { ScoredChunk } from "../../types/retrieval.types";

export function filterDepletion(cands: ScoredChunk[]): ScoredChunk[] {
  return cands.filter(
    (c) => (c.type !== "case" && c.type !== "knowledge") || c.depletion <= DEPLETION_TAU,
  );
}