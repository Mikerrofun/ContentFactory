// Специя swipe (морф-шаблон): recall по chunkEmbedding → blend → topN.
import { SPICE_SEMANTIC } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { blendScore, makeChunk, parseVector, strArray } from "./common";
import { scoreSwipe } from "./spices.score";

interface SwipeRow {
  id: string;
  text: string;
  pillar: string | null;
  format: string | null;
  whyItWorks: unknown;
  structure: unknown;
  patternsToBorrow: unknown;
  doNotCopy: unknown;
  embedding: string | null;
}

export async function selectSwipe(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<SwipeRow[]>`
    SELECT id, text, pillar, format, "whyItWorks", structure, "patternsToBorrow", "doNotCopy", "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'swipe' AND "chunkEmbedding" IS NOT NULL
  `;
  return rows
    .map((r) => makeChunk({ id: r.id, type: "swipe", text: r.text, pillar: r.pillar, format: r.format, whyItWorks: strArray(r.whyItWorks), structure: strArray(r.structure), patternsToBorrow: strArray(r.patternsToBorrow), doNotCopy: strArray(r.doNotCopy), embedding: parseVector(r.embedding) }))
    .map((c) => ({ ...c, score: blendScore(profile, c, scoreSwipe(profile, c)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_SEMANTIC.topN.swipe);
}