// Специя fact (number-guard): recall по chunkEmbedding → blend → topN; только canPublish ∈ {yes, partial}.
import { SPICE_SEMANTIC } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, CanPublish, ScoredChunk } from "../../types/retrieval.types";
import { blendScore, makeChunk, parseVector, strArray } from "./common";
import { scoreFact } from "./spices.score";

interface FactRow {
  id: string;
  text: string;
  pillar: string | null;
  topic: string | null;
  allowedContext: string | null;
  forbidden: unknown;
  canPublish: CanPublish | null;
  embedding: string | null;
}

export async function selectFact(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<FactRow[]>`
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