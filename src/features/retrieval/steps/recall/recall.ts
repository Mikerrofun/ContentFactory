// Шаг 1. CORE recall (chunk ∪ fact). chunkVec — top-RECALL_K без гейта; factVec (JS) —
// factSim к anchor.factEmbeddings; rel_core = (chunkSim+factSim)/2 с гардом; top-CORE_TOP_K.
import { CORE_TOP_K, DEPLETION_TAU, RECALL_K } from "../../config/retrieval.config";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../../lib/prisma";
import { blendScore, fresh, prior } from "../../lib/rrf";
import { cosine } from "../../lib/matching";
import { asMarkers } from "../../lib/markers";
import { asStringArray, numArray, parseFactEmbeddings, parseVector, strArray } from "@/shared/lib/parse";
import type { AnchorProfile, CanPublish, DepletionOverlay, ScoredChunk } from "../../types/retrieval.types";

interface RecallRow {
  id: string;
  type: string;
  text: string;
  topic: string | null;
  pillar: unknown;
  sScheme: string | null;
  closingType: string | null;
  fearClosed: unknown;
  markers: unknown;
  emotion: string | null;
  depletion: number;
  canPublish: CanPublish | null;
  allowedContext: string | null;
  forbidden: unknown;
  phrase: string | null;
  fearType: number | null;
  whyItWorks: unknown;
  structure: unknown;
  patternsToBorrow: unknown;
  doNotCopy: unknown;
  embedding: string | null;
  factEmbeddings: unknown;
  score: number;
}

function toChunk(row: RecallRow): ScoredChunk {
  const factVecs = parseFactEmbeddings(row.factEmbeddings) ?? [];
  return {
    id: row.id,
    type: row.type as ScoredChunk["type"],
    text: row.text,
    topic: row.topic,
    pillars: asStringArray(row.pillar),
    sScheme: row.sScheme,
    closingType: row.closingType,
    fearClosed: numArray(row.fearClosed),
    markers: asMarkers(row.markers),
    emotion: row.emotion,
    depletion: row.depletion,
    embedding: parseVector(row.embedding),
    factEmbeddings: factVecs.length > 0 ? factVecs : undefined,
    canPublish: row.canPublish,
    allowedContext: row.allowedContext,
    forbidden: strArray(row.forbidden),
    phrase: row.phrase,
    fearType: row.fearType,
    whyItWorks: strArray(row.whyItWorks),
    structure: strArray(row.structure),
    patternsToBorrow: strArray(row.patternsToBorrow),
    doNotCopy: strArray(row.doNotCopy),
    score: 0,
  };
}

// factSim: для каждого factEmbedding кандидата — max-косинус к любому якорному,
// затем среднее по фактам кандидата (0..1). Симметрично относительно якоря.
function factSim(candFacts: number[][], anchorFacts: number[][] | null): number | null {
  if (!anchorFacts || anchorFacts.length === 0 || candFacts.length === 0) return null;
  let sum = 0;
  for (const cf of candFacts) {
    let best = 0;
    for (const af of anchorFacts) best = Math.max(best, cosine(cf, af));
    sum += best;
  }
  return sum / candFacts.length;
}

export async function recallCore(
  profile: AnchorProfile,
  opts?: { depletionOverlay?: DepletionOverlay },
): Promise<ScoredChunk[]> {
  const anchorVec = profile.embedding;
  if (!anchorVec) throw new Error(`У якоря ${profile.id} нет chunkEmbedding — recall невозможен`);

  const overlay = opts?.depletionOverlay;
  const cooldownCoreIds = overlay ? [...overlay.cooldownCoreIds] : [];
  const excludeSql =
    cooldownCoreIds.length > 0 ? Prisma.sql`AND id != ALL(${cooldownCoreIds}::text[])` : Prisma.empty;

  const literal = `[${anchorVec.join(",")}]`;
  const rows = await prisma.$queryRaw<RecallRow[]>(Prisma.sql`
    SELECT id, type, text, topic, pillar, "sScheme", "closingType",
           "fearClosed", markers, emotion, depletion,
           "canPublish", "allowedContext", forbidden, phrase, "fearType",
           "whyItWorks", structure, "patternsToBorrow", "doNotCopy",
           "chunkEmbedding"::text AS embedding,
           "factEmbeddings"::text AS "factEmbeddings",
           1 - ("chunkEmbedding" <=> ${literal}::vector) AS score
    FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND id != ${profile.id}
      AND "chunkEmbedding" IS NOT NULL
      AND depletion <= ${DEPLETION_TAU}
      AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
      ${excludeSql}
    ORDER BY score DESC
    LIMIT ${RECALL_K}
  `);

  const scored: ScoredChunk[] = [];
  for (const row of rows) {
    const chunk = toChunk(row);
    const effectiveDepletion = Math.min(1, chunk.depletion + (overlay?.donorPenalty.get(chunk.id) ?? 0));
    if (effectiveDepletion > DEPLETION_TAU) continue;
    chunk.depletion = effectiveDepletion;
    const chunkSim = Number(row.score); // 0..1 (косинус из SQL)
    chunk.chunkSim = chunkSim;
    const fs = factSim(chunk.factEmbeddings ?? [], profile.factEmbeddings);
    if (fs !== null) chunk.factSim = fs;
    // ГАРД: anchor.factEmbeddings пуст → rel = chunkSim (не усредняем с нулём).
    const relCore = fs !== null ? (chunkSim + fs) / 2 : chunkSim;
    chunk.score = blendScore(relCore, prior(profile, chunk), fresh({ ...chunk, depletion: effectiveDepletion }));
    scored.push(chunk);
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, CORE_TOP_K);
}