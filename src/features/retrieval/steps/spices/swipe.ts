// Специя swipe (морф-шаблон): recall → semantic-гейт 0.55 → честный rrfScore → cap.
import { SPICE_CAPS, SPICE_SEM_GATE } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { applyPresence, rrfScore } from "../../lib/rrf";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asStringArray, makeChunk, parseVector, semanticScore, strArray } from "./common";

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
  const gated = rows
    .map((r) => makeChunk({ id: r.id, type: "swipe", text: r.text, pillars: asStringArray(r.pillar), format: r.format, whyItWorks: strArray(r.whyItWorks), structure: strArray(r.structure), patternsToBorrow: strArray(r.patternsToBorrow), doNotCopy: strArray(r.doNotCopy), embedding: parseVector(r.embedding) }))
    .map((c) => ({ c, sem: semanticScore(profile, c) }))
    .filter((x) => x.sem >= SPICE_SEM_GATE)
    .sort((a, b) => b.sem - a.sem);

  return applyPresence(profile, gated.map((x, i) => ({ ...x.c, score: rrfScore(i + 1, profile, x.c) })))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_CAPS.swipe);
}