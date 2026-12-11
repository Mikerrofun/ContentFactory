// Парсер маркеров best (Json-колонка → BestMarkers). Одна копия на retrieval
// (была в spices/common.ts, profile.ts, recall.ts); в shared не вынесен —
// возвращает тип фичи BestMarkers.
import type { BestMarkers } from "../types/retrieval.types";

export function asMarkers(value: unknown): BestMarkers | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  const arr = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  return { fear: arr("fear"), bio: arr("bio"), emotional: arr("emotional"), anti: arr("anti") };
}
