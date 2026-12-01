// Шаг 1. CORE recall (chunk ∪ fact). chunkVec — top-RECALL_K без гейта; factVec (JS) —
// factSim к anchor.factEmbeddings; rel_core = (chunkSim+factSim)/2 с гардом; top-CORE_TOP_K.
import { CORE_TOP_K, RECALL_K } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { blendScore, fresh, prior } from "../../lib/rrf";
import { cosine } from "../../lib/matching";
import type { AnchorProfile, BestMarkers, CanPublish, ScoredChunk } from "../../types/retrieval.types";

interface RecallRow {
  id: string;
  type: string;
  text: string;
  topic: string | null;
  pillar: unknown;
  sScheme: string | null;
  closingType: string | null;
  format: string | null;
  fearClosed: unknown;
  markers: unknown;
  emotion: string | null;
  depletion: number;
  canPublish: CanPublish | null;
  allowedContext: string | null;
  forbidden: unknown;
  phrase: string | null;
  fearType: number | null;
  whyItWorks: unknown;
  structure: unknown;
  patternsToBorrow: unknown;
  doNotCopy: unknown;
  embedding: string | null;
  factEmbeddings: unknown;
  score: number;
}

function strArray(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function numArray(value: unknown): number[] | null {
  return Array.isArray(value) ? value.filter((v): v is number => typeof v === "number") : null;
}

function markers(value: unknown): BestMarkers | null {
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

function parseFactEmbeddings(value: unknown): number[][] {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const out: number[][] = [];
  for (const v of raw) {
    if (Array.isArray(v)) out.push(v.filter((x): x is number => typeof x === "number"));
  }
  return out;
}

function toChunk(row: RecallRow): ScoredChunk {
  const factVecs = parseFactEmbeddings(row.factEmbeddings);
  return {
    id: row.id,
    type: row.type as ScoredChunk["type"],
    text: row.text,
    topic: row.topic,
    pillars: asStringArray(row.pillar),
    sScheme: row.sScheme,
    closingType: row.closingType,
    format: row.format,
    fearClosed: numArray(row.fearClosed),
    markers: markers(row.markers),
    emotion: row.emotion,
    depletion: row.depletion,
    embedding: parseVector(row.embedding),
    factEmbeddings: factVecs.length > 0 ? factVecs : undefined,
    canPublish: row.canPublish,
    allowedContext: row.allowedContext,
    forbidden: strArray(row.forbidden),
    phrase: row.phrase,
    fearType: row.fearType,
    whyItWorks: strArray(row.whyItWorks),
    structure: strArray(row.structure),
    patternsToBorrow: strArray(row.patternsToBorrow),
    doNotCopy: strArray(row.doNotCopy),
    score: 0,
  };
}

// factSim: для каждого factEmbedding кандидата — max-косинус к любому якорному,
// затем среднее по фактам кандидата (0..1). Симметрично относительно якоря.
function factSim(candFacts: number[][], anchorFacts: number[][] | null): number | null {
  if (!anchorFacts || anchorFacts.length === 0 || candFacts.length === 0) return null;
  let sum = 0;
  for (const cf of candFacts) {
    let best = 0;
    for (const af of anchorFacts) best = Math.max(best, cosine(cf, af));
    sum += best;
  }
  return sum / candFacts.length;
}

export async function recallCore(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const anchorVec = profile.embedding;
  if (!anchorVec) throw new Error(`У якоря ${profile.id} нет chunkEmbedding — recall невозможен`);

  const literal = `[${anchorVec.join(",")}]`;
  const rows = await prisma.$queryRaw<RecallRow[]>`
    SELECT id, type, text, topic, pillar, "sScheme", "closingType", format,
           "fearClosed", markers, emotion, depletion,
           "canPublish", "allowedContext", forbidden, phrase, "fearType",
           "whyItWorks", structure, "patternsToBorrow", "doNotCopy",
           "chunkEmbedding"::text AS embedding,
           "factEmbeddings"::text AS "factEmbeddings",
           1 - ("chunkEmbedding" <=> ${literal}::vector) AS score
    FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND "chunkEmbedding" IS NOT NULL
    ORDER BY score DESC
    LIMIT ${RECALL_K}
  `;

  const scored = rows.map((row) => {
    const chunk = toChunk(row);
    const chunkSim = Number(row.score); // 0..1 (косинус из SQL)
    chunk.chunkSim = chunkSim;
    const fs = factSim(chunk.factEmbeddings ?? [], profile.factEmbeddings);
    if (fs !== null) chunk.factSim = fs;
    // ГАРД: anchor.factEmbeddings пуст → rel = chunkSim (не усредняем с нулём).
    const relCore = fs !== null ? (chunkSim + fs) / 2 : chunkSim;
    chunk.score = blendScore(relCore, prior(profile, chunk), fresh(chunk));
    return chunk;
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, CORE_TOP_K);
}