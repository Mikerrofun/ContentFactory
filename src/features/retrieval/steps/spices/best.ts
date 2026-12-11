// Специя best (эталон стиля): recall → chunkSim → единый score (без sem-гейта/капа/rerank).
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asMarkers } from "../../lib/markers";
import { asStringArray, parseVector } from "@/shared/lib/parse";
import { makeChunk, scoreSpice } from "./common";

interface BestRow {
  id: string;
  text: string;
  pillar: unknown;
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
    .map((r) =>
      makeChunk({
        id: r.id, type: "best", text: r.text, pillars: asStringArray(r.pillar),
        sScheme: r.sScheme, closingType: r.closingType, format: r.format,
        markers: asMarkers(r.markers), topic: r.topic, embedding: parseVector(r.embedding),
      }),
    )
    .map((c) => scoreSpice(profile, c))
    .sort((a, b) => b.score - a.score);
}