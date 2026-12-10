// Специя swipe (морф-шаблон): recall → chunkSim → единый score (без sem-гейта/капа/rerank).
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asStringArray, parseVector, strArray } from "@/shared/lib/parse";
import { makeChunk, scoreSpice } from "./common";

interface SwipeRow {
  id: string;
  text: string;
  pillar: unknown;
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
    .map((r) =>
      makeChunk({
        id: r.id, type: "swipe", text: r.text, pillars: asStringArray(r.pillar), format: r.format,
        whyItWorks: strArray(r.whyItWorks), structure: strArray(r.structure),
        patternsToBorrow: strArray(r.patternsToBorrow), doNotCopy: strArray(r.doNotCopy),
        embedding: parseVector(r.embedding),
      }),
    )
    .map((c) => scoreSpice(profile, c))
    .sort((a, b) => b.score - a.score);
}