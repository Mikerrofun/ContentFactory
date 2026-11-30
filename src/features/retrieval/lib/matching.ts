// Согласованность якоря и кандидата по разным измерениям (RRF + специи).
import type { AnchorProfile, BestMarkers, ScoredChunk } from "../types/retrieval.types";

// Класс/тип: тот же тип — 1, другое ядро — 0.5, иначе 0.
export function matchType(anchor: AnchorProfile, cand: ScoredChunk): number {
  if (anchor.type === cand.type) return 1;
  if ((anchor.type === "case" || anchor.type === "knowledge") && (cand.type === "case" || cand.type === "knowledge")) return 0.5;
  return 0;
}

export function matchPillar(anchor: AnchorProfile, cand: ScoredChunk): number {
  const a = anchor.pillars ?? [];
  const b = cand.pillars ?? [];
  return a.some((p) => b.includes(p)) ? 1 : 0;
}

export function matchFormat(anchor: AnchorProfile, cand: ScoredChunk): number {
  return anchor.format && cand.format && anchor.format === cand.format ? 1 : 0;
}

// Схема: доля совпавших заполненных полей (sScheme/closingType/format). У ядра они null → 0.
export function matchScheme(anchor: AnchorProfile, cand: ScoredChunk): number {
  const pairs: Array<[string | null, string | null]> = [
    [anchor.sScheme, cand.sScheme],
    [anchor.closingType, cand.closingType],
    [anchor.format, cand.format],
  ];
  const present = pairs.filter(([a, b]) => a != null && b != null);
  if (present.length === 0) return 0;
  const matched = present.filter(([a, b]) => a === b).length;
  return matched / present.length;
}

// Страх: Jaccard по fearClosed. Оба пусты → 0.
export function matchFear(anchor: AnchorProfile, cand: ScoredChunk): number {
  const a = new Set(anchor.fearClosed);
  const b = new Set(cand.fearClosed ?? []);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

// Тема: заполнена у обоих → 1 при равенстве, иначе token-Jaccard; иначе 0.
export function matchTopic(anchor: AnchorProfile, cand: ScoredChunk): number {
  if (!anchor.topic || !cand.topic) return 0;
  if (anchor.topic === cand.topic) return 1;
  const ta = new Set(anchor.topic.toLowerCase().split(/\s+/).filter(Boolean));
  const tb = new Set(cand.topic.toLowerCase().split(/\s+/).filter(Boolean));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = new Set([...ta, ...tb]).size;
  return union === 0 ? 0 : inter / union;
}

function allMarkerStrings(m: BestMarkers | null): string[] {
  if (!m) return [];
  return [...m.fear, ...m.bio, ...m.emotional, ...m.anti].map((s) => s.toLowerCase());
}

// Пересечение маркеров best (Jaccard по всем словарям).
export function markerOverlap(anchor: BestMarkers | null, cand: BestMarkers | null): number {
  const a = new Set(allMarkerStrings(anchor));
  const b = new Set(allMarkerStrings(cand));
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

export function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}