// Специя best (эталон стиля): recall → semantic-гейт 0.55 → честный rrfScore → cap.
import { SPICE_CAPS, SPICE_SEM_GATE } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { applyPresence, rrfScore } from "../../lib/rrf";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { asMarkers, asStringArray, makeChunk, parseVector, semanticScore } from "./common";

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
  const gated = rows
    .map((r) => makeChunk({ id: r.id, type: "best", text: r.text, pillars: asStringArray(r.pillar), sScheme: r.sScheme, closingType: r.closingType, format: r.format, markers: asMarkers(r.markers), topic: r.topic, embedding: parseVector(r.embedding) }))
    .map((c) => ({ c, sem: semanticScore(profile, c) }))
    .filter((x) => x.sem >= SPICE_SEM_GATE)
    .sort((a, b) => b.sem - a.sem);

  return applyPresence(profile, gated.map((x, i) => ({ ...x.c, score: rrfScore(i + 1, profile, x.c) })))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_CAPS.best);
}