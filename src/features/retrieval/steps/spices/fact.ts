// Специя fact (number-guard): recall → canPublish∈{yes,partial} → без money-паттернов → rrfScore → cap.
import { FACT_EXCLUDE_PATTERNS, SPICE_CAPS } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { applyPresence, rrfScore } from "../../lib/rrf";
import type { AnchorProfile, CanPublish, ScoredChunk } from "../../types/retrieval.types";
import { makeChunk, parseVector, semanticScore, strArray } from "./common";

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

// Факт-анти-паттерн (обещание денег/дохода) — в бандл не берём.
function isMoneyPromise(text: string): boolean {
  return FACT_EXCLUDE_PATTERNS.some((re) => re.test(text));
}

export async function selectFact(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<FactRow[]>`
    SELECT id, text, pillar, topic, "allowedContext", forbidden, "canPublish", "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE type = 'fact' AND "chunkEmbedding" IS NOT NULL
  `;
  const candidates = rows
    .map((r) => makeChunk({ id: r.id, type: "fact", text: r.text, pillar: r.pillar, topic: r.topic, allowedContext: r.allowedContext, forbidden: strArray(r.forbidden), canPublish: r.canPublish, embedding: parseVector(r.embedding) }))
    .filter((c) => c.canPublish === "yes" || c.canPublish === "partial")
    .filter((c) => !isMoneyPromise(c.text))
    .map((c) => ({ c, sem: semanticScore(profile, c) }))
    .sort((a, b) => b.sem - a.sem);

  return applyPresence(profile, candidates.map((x, i) => ({ ...x.c, score: rrfScore(i + 1, profile, x.c) })))
    .sort((a, b) => b.score - a.score)
    .slice(0, SPICE_CAPS.fact);
}