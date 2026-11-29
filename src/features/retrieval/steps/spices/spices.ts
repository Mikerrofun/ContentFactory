// Шаг 6. Специи (best/swipe/fact/audience) — по метаданным И семантике, минуют ядро.
// best/swipe/fact: recall по chunkEmbedding якоря → blend → общий rerank → cap.
// audience: без вектора (fear/дефолт). Плюс case_proof: 2-3 из доноров.
import {
  AUDIENCE_DEFAULT_LIMIT,
  CASE_PROOF_MAX,
  DEFAULT_FEAR,
  RERANK_ENABLED,
  SPICE_CAPS,
  SPICE_SEMANTIC,
} from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { cosine } from "../../lib/matching";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { AnchorProfile, BestMarkers, CanPublish, ScoredChunk } from "../../types/retrieval.types";
import type { SpicesResult } from "./spices.types";
import { scoreBest, scoreFact, scoreSwipe } from "./spices.score";

type SemanticType = "best" | "swipe" | "fact";

function makeChunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillar: null, sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    score: 0, ...p,
  };
}

function strArray(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

function asMarkers(value: unknown): BestMarkers | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  const arr = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  return { fear: arr("fear"), bio: arr("bio"), emotional: arr("emotional"), anti: arr("anti") };
}

function parseVector(text: string | null): number[] | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

// Косинус якоря к специи, сжатый в 0..1 (semantic-сигнал).
function semanticScore(profile: AnchorProfile, c: ScoredChunk): number {
  if (!profile.embedding || !c.embedding) return 0;
  return Math.max(0, Math.min(1, cosine(profile.embedding, c.embedding)));
}

// Итог: blend semantic+metadata по типу якоря.
function blendScore(profile: AnchorProfile, c: ScoredChunk, metadata: number): number {
  const b = profile.type === "knowledge" ? SPICE_SEMANTIC.blend.knowledge : SPICE_SEMANTIC.blend.case;
  return b.semantic * semanticScore(profile, c) + b.metadata * metadata;
}

// ── best (эталон стиля) ───────────────────────────────────────
async function selectBest(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; text: string; pillar: string | null; sScheme: string | null; closingType: string | null; format: string | null; markers: unknown; topic: string | null; embedding: string | null }>>`
    SELECT id, text, pillar, "sScheme", "closingType", format, markers, topic, "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'best' AND "chunkEmbedding" IS NOT NULL
  `;
  return rows
    .map((r) => makeChunk({ id: r.id, type: "best", text: r.text, pillar: r.pillar, sScheme: r.sScheme, closingType: r.closingType, format: r.format, markers: asMarkers(r.markers), topic: r.topic, embedding: parseVector(r.embedding) }))
    .map((c) => ({ ...c, score: blendScore(profile, c, scoreBest(profile, c)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_SEMANTIC.topN.best);
}

// ── swipe (морф-шаблон) ───────────────────────────────────────
async function selectSwipe(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; text: string; pillar: string | null; format: string | null; whyItWorks: unknown; structure: unknown; patternsToBorrow: unknown; doNotCopy: unknown; embedding: string | null }>>`
    SELECT id, text, pillar, format, "whyItWorks", structure, "patternsToBorrow", "doNotCopy", "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'swipe' AND "chunkEmbedding" IS NOT NULL
  `;
  return rows
    .map((r) => makeChunk({ id: r.id, type: "swipe", text: r.text, pillar: r.pillar, format: r.format, whyItWorks: strArray(r.whyItWorks), structure: strArray(r.structure), patternsToBorrow: strArray(r.patternsToBorrow), doNotCopy: strArray(r.doNotCopy), embedding: parseVector(r.embedding) }))
    .map((c) => ({ ...c, score: blendScore(profile, c, scoreSwipe(profile, c)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_SEMANTIC.topN.swipe);
}

// ── fact (number-guard) ───────────────────────────────────────
async function selectFact(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; text: string; pillar: string | null; topic: string | null; allowedContext: string | null; forbidden: unknown; canPublish: CanPublish | null; embedding: string | null }>>`
    SELECT id, text, pillar, topic, "allowedContext", forbidden, "canPublish", "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'fact' AND "chunkEmbedding" IS NOT NULL
  `;
  return rows
    .map((r) => makeChunk({ id: r.id, type: "fact", text: r.text, pillar: r.pillar, topic: r.topic, allowedContext: r.allowedContext, forbidden: strArray(r.forbidden), canPublish: r.canPublish, embedding: parseVector(r.embedding) }))
    .filter((c) => c.canPublish === "yes" || c.canPublish === "partial")
    .map((c) => ({ ...c, score: blendScore(profile, c, scoreFact(profile, c)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_SEMANTIC.topN.fact);
}

// ── audience (язык/узнавание, без emotion-сходства и без вектора) ──
async function selectAudience(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; text: string; fearType: number | null; phrase: string | null; emotion: string | null }>>`
    SELECT id, text, "fearType", phrase, emotion FROM "Chunk" WHERE type = 'audience'
  `;
  const all = rows.map((r) => makeChunk({ id: r.id, type: "audience", text: r.text, fearType: r.fearType, phrase: r.phrase, emotion: r.emotion }));
  const mainFear = profile.fearClosed[0] ?? DEFAULT_FEAR;
  const matching = all.filter((c) => c.fearType === mainFear);
  const cap = SPICE_CAPS.audience;

  if (matching.length > 0) return matching.slice(0, cap.target).map((c) => ({ ...c, score: 1 }));
  return all.slice(0, AUDIENCE_DEFAULT_LIMIT).map((c) => ({ ...c, score: 0.5 }));
}

// ── case_proof: 2-3 из доноров (case, по пересечению fearClosed) ──
function selectCaseProof(profile: AnchorProfile, donors: ScoredChunk[]): string[] {
  const anchorFear = new Set(profile.fearClosed);
  return donors
    .filter((d) => d.type === "case")
    .map((d) => {
      const b = new Set(d.fearClosed ?? []);
      let inter = 0;
      for (const x of anchorFear) if (b.has(x)) inter += 1;
      return { id: d.id, overlap: inter };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, CASE_PROOF_MAX)
    .map((x) => x.id);
}

// Общий rerank по best+swipe+fact (один вызов). Degrade → blend-порядок.
async function rerankSpices(profile: AnchorProfile, lists: Record<SemanticType, ScoredChunk[]>): Promise<void> {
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

function takeTop(list: ScoredChunk[], n: number): ScoredChunk[] {
  return [...list].sort((a, b) => b.score - a.score).slice(0, n);
}

export async function collectSpices(profile: AnchorProfile, donors: ScoredChunk[]): Promise<SpicesResult> {
  const [best, swipe, fact, audience] = await Promise.all([
    selectBest(profile),
    selectSwipe(profile),
    selectFact(profile),
    selectAudience(profile),
  ]);

  const lists: Record<SemanticType, ScoredChunk[]> = { best, swipe, fact };
  await rerankSpices(profile, lists);

  return {
    spices: [
      ...takeTop(lists.best, SPICE_SEMANTIC.rerankOut.best),
      ...takeTop(lists.swipe, SPICE_SEMANTIC.rerankOut.swipe),
      ...takeTop(lists.fact, SPICE_SEMANTIC.rerankOut.fact),
      ...audience,
    ],
    caseProofIds: selectCaseProof(profile, donors),
  };
}