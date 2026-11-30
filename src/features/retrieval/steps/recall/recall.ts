// Шаг 1. Vector recall — только ядро (case/knowledge). Вектор якоря читаем из БД.
import { prisma } from "../../lib/prisma";
import { RECALL_GATE, RECALL_K } from "../../config/retrieval.config";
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

function toChunk(row: RecallRow): ScoredChunk {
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
    canPublish: row.canPublish,
    allowedContext: row.allowedContext,
    forbidden: strArray(row.forbidden),
    phrase: row.phrase,
    fearType: row.fearType,
    whyItWorks: strArray(row.whyItWorks),
    structure: strArray(row.structure),
    patternsToBorrow: strArray(row.patternsToBorrow),
    doNotCopy: strArray(row.doNotCopy),
    score: Number(row.score),
  };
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
           1 - ("chunkEmbedding" <=> ${literal}::vector) AS score
    FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND "chunkEmbedding" IS NOT NULL
      AND 1 - ("chunkEmbedding" <=> ${literal}::vector) >= ${RECALL_GATE}
    ORDER BY score DESC
    LIMIT ${RECALL_K}
  `;
  return rows.map(toChunk);
}