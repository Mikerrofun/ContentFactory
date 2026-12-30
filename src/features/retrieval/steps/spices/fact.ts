// Специя fact (number-guard): recall → canPublish∈{yes,partial} → chunkSim → единый score.
// Контент-фильтрацию (что можно/нельзя писать) НЕ делаем — это дело промпта/генерации.
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, CanPublish, ScoredChunk } from "../../types/retrieval.types";
import { asStringArray, parseVector, strArray } from "@/shared/lib/parse";
import { makeChunk, scoreSpice } from "./common";

interface FactRow {
  id: string;
  text: string;
  pillar: string | null; // у fact всегда null (не заполняется)
  topic: string | null;
  allowedContext: string | null;
  forbidden: unknown;
  canPublish: CanPublish | null;
  embedding: string | null;
}

export async function selectFact(
  profile: AnchorProfile,
  opts?: { excludeIds?: readonly string[] },
): Promise<ScoredChunk[]> {
  const excludeIds = opts?.excludeIds ?? [];
  const excludeSql =
    excludeIds.length > 0 ? Prisma.sql`AND id != ALL(${excludeIds}::text[])` : Prisma.empty;
  const rows = await prisma.$queryRaw<FactRow[]>(Prisma.sql`
    SELECT id, text, pillar, topic, "allowedContext", forbidden, "canPublish", "chunkEmbedding"::text AS embedding
    FROM "Chunk"
    WHERE type = 'fact'
      AND "chunkEmbedding" IS NOT NULL
      AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
      ${excludeSql}
  `);
  return rows
    .map((r) =>
      makeChunk({
        id: r.id, type: "fact", text: r.text, pillars: asStringArray(r.pillar), topic: r.topic,
        allowedContext: r.allowedContext, forbidden: strArray(r.forbidden), canPublish: r.canPublish,
        embedding: parseVector(r.embedding),
      }),
    )
    .filter((c) => c.canPublish === "yes" || c.canPublish === "partial")
    .map((c) => scoreSpice(profile, c))
    .sort((a, b) => b.score - a.score);
}