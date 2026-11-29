// Общее для специй: pure-хелперы + recall-скор + общий rerank. Типы-строки БД — в своих файлах.
import { RERANK_ENABLED, SPICE_SEMANTIC } from "../../config/retrieval.config";
import { cosine } from "../../lib/matching";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { AnchorProfile, BestMarkers, ScoredChunk } from "../../types/retrieval.types";

export type SemanticType = "best" | "swipe" | "fact";

export function makeChunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillar: null, sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    score: 0, ...p,
  };
}

export function strArray(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

export function asMarkers(value: unknown): BestMarkers | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  const arr = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  return { fear: arr("fear"), bio: arr("bio"), emotional: arr("emotional"), anti: arr("anti") };
}

export function parseVector(text: string | null): number[] | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

// Косинус якоря к специи, сжатый в 0..1 (semantic-сигнал).
export function semanticScore(profile: AnchorProfile, c: ScoredChunk): number {
  if (!profile.embedding || !c.embedding) return 0;
  return Math.max(0, Math.min(1, cosine(profile.embedding, c.embedding)));
}

// Итог: blend semantic+metadata по типу якоря (knowledge → semantic основной).
export function blendScore(profile: AnchorProfile, c: ScoredChunk, metadata: number): number {
  const b = profile.type === "knowledge" ? SPICE_SEMANTIC.blend.knowledge : SPICE_SEMANTIC.blend.case;
  return b.semantic * semanticScore(profile, c) + b.metadata * metadata;
}

export function takeTop(list: ScoredChunk[], n: number): ScoredChunk[] {
  return [...list].sort((a, b) => b.score - a.score).slice(0, n);
}

// Общий rerank по best+swipe+fact (один вызов). Degrade → blend-порядок.
export async function rerankSpices(profile: AnchorProfile, lists: Record<SemanticType, ScoredChunk[]>): Promise<void> {
  if (!RERANK_ENABLED) return;
  const all = [...lists.best, ...lists.swipe, ...lists.fact];
  if (all.length === 0) return;
  const docs = all.map((c) => c.text.slice(0, SPICE_SEMANTIC.rerankDocChars));
  const query = profile.text.slice(0, SPICE_SEMANTIC.rerankDocChars);
  try {
    const hits = await withRetry(() => rerank({ query, documents: docs, topN: all.length }), { attempts: 3, backoffMs: 800 });
    const byIndex = new Map(hits.map((h) => [h.index, h.relevanceScore]));
    all.forEach((c, i) => {
      const s = byIndex.get(i);
      if (s !== undefined) c.score = s;
    });
  } catch (e) {
    console.error(`[spices] rerank degrade на blend-порядок: ${(e as Error).message}`);
  }
}