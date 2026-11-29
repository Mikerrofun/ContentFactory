// Специя best (эталон стиля): recall по chunkEmbedding → blend → topN.
import { SPICE_SEMANTIC } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asMarkers, blendScore, makeChunk, parseVector } from "./common";
import { scoreBest } from "./spices.score";

interface BestRow {
  id: string;
  text: string;
  pillar: string | null;
  sScheme: string | null;
  closingType: string | null;
  format: string | null;
  markers: unknown;
  topic: string | null;
  embedding: string | null;
}

export async function selectBest(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<BestRow[]>`
    SELECT id, text, pillar, "sScheme", "closingType", format, markers, topic, "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'best' AND "chunkEmbedding" IS NOT NULL
  `;
  return rows
    .map((r) => makeChunk({ id: r.id, type: "best", text: r.text, pillar: r.pillar, sScheme: r.sScheme, closingType: r.closingType, format: r.format, markers: asMarkers(r.markers), topic: r.topic, embedding: parseVector(r.embedding) }))
    .map((c) => ({ ...c, score: blendScore(profile, c, scoreBest(profile, c)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_SEMANTIC.topN.best);
}