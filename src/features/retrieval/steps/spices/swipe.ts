// Специя swipe (морф-шаблон): recall → chunkSim → единый score (без sem-гейта/капа/rerank).
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asStringArray, parseVector, strArray } from "@/shared/lib/parse";
import { makeChunk, scoreSpice } from "./common";

interface SwipeRow {
  id: string;
  text: string;
  pillar: unknown;
  whyItWorks: unknown;
  structure: unknown;
  patternsToBorrow: unknown;
  doNotCopy: unknown;
  embedding: string | null;
}

export async function selectSwipe(
  profile: AnchorProfile,
  opts?: { excludeIds?: readonly string[] },
): Promise<ScoredChunk[]> {
  const excludeIds = opts?.excludeIds ?? [];
  const excludeSql =
    excludeIds.length > 0 ? Prisma.sql`AND id != ALL(${excludeIds}::text[])` : Prisma.empty;
  const rows = await prisma.$queryRaw<SwipeRow[]>(Prisma.sql`
    SELECT id, text, pillar, "whyItWorks", structure, "patternsToBorrow", "doNotCopy", "chunkEmbedding"::text AS embedding
    FROM "Chunk"
    WHERE type = 'swipe'
      AND "chunkEmbedding" IS NOT NULL
      AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
      ${excludeSql}
  `);
  return rows
    .map((r) =>
      makeChunk({
        id: r.id, type: "swipe", text: r.text, pillars: asStringArray(r.pillar),
        whyItWorks: strArray(r.whyItWorks), structure: strArray(r.structure),
        patternsToBorrow: strArray(r.patternsToBorrow), doNotCopy: strArray(r.doNotCopy),
        embedding: parseVector(r.embedding),
      }),
    )
    .map((c) => scoreSpice(profile, c))
    .sort((a, b) => b.score - a.score);
}