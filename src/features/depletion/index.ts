// Оркестратор автономного контура Depletion (Этап 3):
// считает износ чанков за текущий прогон и пишет кэш DepletionRun + ChunkDepletionLedger (pending),
// не изменяя таблицу Chunk и не роняя родительский PipelineRun.
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ContextChunk } from "@/features/retrieval/types/retrieval.types";
import type { DepletionCostStep, StepCostsMap } from "@/shared/lib/costs";
import { parseFactEmbeddings, parseVector, strArray } from "@/shared/lib/parse";
import { createStepError, type DepletionErrorStep, type DepletionStepError } from "@/shared/lib/step-errors";
import { buildThresholdsSnapshot } from "./config/depletion.config";
import {
  buildCaseEntityPassport,
  buildCoreDepletionPlan,
  buildSpiceDepletionPlan,
  parseFactLevels,
  scoreCoreFactCandidates,
} from "./lib/math";
import { saveDepletionFailure, saveDepletionSuccess } from "./lib/persist-depletion";
import { checkFactCandidates } from "./steps/check-facts";
import { embedPostAndFacts } from "./steps/embed-post";
import { extractPostFacts } from "./steps/extract-post-facts";
import type {
  ChunkDepletionPlan,
  CoreChunkForDepletion,
  DepletionChunkRole,
  DepletionDeps,
  DepletionInput,
  DepletionOutput,
  DepletionRunStats,
  SpiceChunkForDepletion,
  StepRunFailureInfo,
} from "./types/depletion.types";

interface ChunkDbRow {
  id: string;
  type: string;
  text: string | null;
  facts: unknown;
  factsUsed: unknown;
  factEmbeddings: unknown;
  chunkEmbeddingText: string | null;
  bundleHits: number;
  depletion: number;
}

function extractFailureInfo(err: unknown): StepRunFailureInfo | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  return (err as { depletionStepInfo?: StepRunFailureInfo }).depletionStepInfo;
}

function pickRolePriority(role: DepletionChunkRole): number {
  if (role === "anchor") return 0;
  if (role === "donor") return 1;
  return 2;
}

function extractUniqueBundleRoles(bundleChunks: readonly ContextChunk[]): Map<string, DepletionChunkRole> {
  const roleById = new Map<string, DepletionChunkRole>();
  for (const ch of bundleChunks) {
    if (!ch.id) continue;
    const mapped: DepletionChunkRole =
      ch.role === "anchor" ? "anchor" : ch.role === "donor" ? "donor" : "spice";
    const existing = roleById.get(ch.id);
    if (!existing || pickRolePriority(mapped) < pickRolePriority(existing)) {
      roleById.set(ch.id, mapped);
    }
  }
  return roleById;
}

async function resolveRunContext(input: DepletionInput): Promise<{
  finalBody: string;
  bundleChunks: ContextChunk[];
}> {
  let finalBody = input.finalBody;
  let bundleChunks = input.bundleChunks;

  if (!finalBody) {
    const run = await prisma.pipelineRun.findUnique({
      where: { id: input.pipelineRunId },
      select: { finalBody: true },
    });
    if (!run?.finalBody?.trim()) {
      throw new Error(`PipelineRun ${input.pipelineRunId} не содержит finalBody для расчёта Depletion`);
    }
    finalBody = run.finalBody;
  }

  if (!bundleChunks) {
    const bundle = await prisma.retrievalBundle.findUnique({
      where: { pipelineRunId: input.pipelineRunId },
      select: { chunks: true },
    });
    if (!bundle || !Array.isArray(bundle.chunks)) {
      throw new Error(`RetrievalBundle для PipelineRun ${input.pipelineRunId} не найден`);
    }
    bundleChunks = bundle.chunks as unknown as ContextChunk[];
  }

  return { finalBody, bundleChunks };
}

async function loadBundleChunksFromDb(ids: readonly string[]): Promise<ChunkDbRow[]> {
  if (ids.length === 0) return [];
  return prisma.$queryRaw<ChunkDbRow[]>`
    SELECT id,
           type::text AS type,
           CASE WHEN type = 'case' THEN text ELSE NULL END AS text,
           facts,
           "factsUsed",
           "factEmbeddings"::text AS "factEmbeddings",
           "chunkEmbedding"::text AS "chunkEmbeddingText",
           "bundleHits",
           depletion
    FROM "Chunk"
    WHERE id IN (${Prisma.join(ids)})
  `;
}

async function loadCommittedDonorHits(coreIds: readonly string[]): Promise<Map<string, number>> {
  const hitsById = new Map<string, number>();
  if (coreIds.length === 0) return hitsById;
  const rows = await prisma.$queryRaw<Array<{ chunkId: string; hits: number }>>(Prisma.sql`
    SELECT "chunkId", COUNT(*)::int AS hits
    FROM "ChunkDepletionLedger"
    WHERE status = 'committed'
      AND role = 'donor'
      AND "plannedBundleHit" = true
      AND "chunkId" = ANY(${coreIds}::text[])
    GROUP BY "chunkId"
  `);
  for (const row of rows) {
    hitsById.set(row.chunkId, Number(row.hits) || 0);
  }
  return hitsById;
}

export async function runDepletionAnalysis(
  input: DepletionInput,
  deps: DepletionDeps = {},
): Promise<DepletionOutput> {
  const startedAt = Date.now();
  const now = new Date();
  const thresholdsSnapshot = buildThresholdsSnapshot();
  const costs: StepCostsMap<DepletionCostStep> = {};
  const stepErrors: DepletionStepError[] = [];

  const { finalBody, bundleChunks } = await resolveRunContext(input);
  const roleById = extractUniqueBundleRoles(bundleChunks);
  const chunkRows = await loadBundleChunksFromDb([...roleById.keys()]);

  const coreIds = chunkRows
    .filter((row) => row.type === "case" || row.type === "knowledge")
    .map((row) => row.id);
  const donorHitsById = await loadCommittedDonorHits(coreIds);

  const coreChunks: CoreChunkForDepletion[] = [];
  const spiceChunks: SpiceChunkForDepletion[] = [];

  for (const row of chunkRows) {
    // Реальный тип чанка всегда берётся из таблицы Chunk: в RetrievalBundle.chunks у якоря записан type="anchor".
    if (row.type === "case" || row.type === "knowledge") {
      const bundleRole = roleById.get(row.id);
      const facts = strArray(row.facts) ?? [];
      coreChunks.push({
        id: row.id,
        type: row.type,
        role: bundleRole === "anchor" ? "anchor" : "donor",
        facts,
        factsUsed: parseFactLevels(row.factsUsed, facts.length),
        factEmbeddings: parseFactEmbeddings(row.factEmbeddings),
        chunkEmbedding: parseVector(row.chunkEmbeddingText),
        bundleHits: row.bundleHits,
        donorHits: donorHitsById.get(row.id) ?? 0,
        depletion: row.depletion,
        entityPassport: row.type === "case" ? buildCaseEntityPassport(row.text, facts) : null,
      });
    } else if (row.type === "fact" || row.type === "swipe") {
      spiceChunks.push({
        id: row.id,
        type: row.type,
        role: "spice",
      });
    }
    // best / audience намеренно игнорируются и в ChunkDepletionLedger не попадают.
  }

  const spicePlans: ChunkDepletionPlan[] = spiceChunks.map((s) => buildSpiceDepletionPlan(s, now));

  const emptyStats: DepletionRunStats = {
    postFactsCount: 0,
    coreChunksCount: coreChunks.length,
    spiceChunksCount: spiceChunks.length,
    factsChecked: 0,
    vectorRejected: 0,
    sentToLlm: 0,
    fullHits: 0,
    partialHits: 0,
  };

  if (coreChunks.length === 0) {
    const durationMs = Date.now() - startedAt;
    const depletionRunId = await saveDepletionSuccess({
      pipelineRunId: input.pipelineRunId,
      target: input.target,
      reviewSetId: input.reviewSetId,
      durationMs,
      costs,
      stepErrors,
      postFacts: null,
      thresholdsSnapshot,
      statsJson: emptyStats,
      plans: spicePlans,
      now,
    });
    return {
      depletionRunId,
      status: "done",
      target: input.target,
      entriesCount: spicePlans.length,
      costs,
      stepErrors,
      durationMs,
    };
  }

  let currentStep: DepletionErrorStep = "post_facts";
  let statsJson: DepletionRunStats = { ...emptyStats };

  try {
    // Шаг 2: извлечение 5–12 атомарных фактов поста.
    currentStep = "post_facts";
    const extracted = await extractPostFacts(finalBody, {
      signal: deps.signal,
      chat: deps.chat,
    });
    costs.post_facts = extracted.costEntry;
    statsJson.postFactsCount = extracted.facts.length;

    // Шаг 3: один батч-эмбеддинг [finalBody, ...postFacts].
    currentStep = "embeddings";
    const embedded = await embedPostAndFacts(finalBody, extracted.facts, {
      signal: deps.signal,
      embed: deps.embed,
    });
    costs.embeddings = embedded.costEntry;

    // Шаг 4: двусторонняя векторная оценка в памяти (bodySim 1 раз на чанк).
    const scoring = scoreCoreFactCandidates(
      coreChunks,
      embedded.postVec,
      extracted.facts,
      embedded.postFactVecs,
    );
    statsJson.factsChecked = scoring.factsChecked;
    statsJson.vectorRejected = scoring.vectorRejected;
    statsJson.sentToLlm = scoring.candidates.length;

    // Шаг 5: слепой LLM-чекер уровней (none | partial | full).
    currentStep = "fact_judge";
    const checked = await checkFactCandidates(finalBody, scoring.candidates, {
      signal: deps.signal,
      chat: deps.chat,
    });
    costs.fact_judge = checked.costEntry;

    // Шаг 6: детерминированный расчёт plannedFactsUsed, plannedDelta и cooldown.
    let fullHits = 0;
    let partialHits = 0;
    for (const level of checked.verdicts.values()) {
      if (level === "full") fullHits += 1;
      else if (level === "partial") partialHits += 1;
    }
    statsJson.fullHits = fullHits;
    statsJson.partialHits = partialHits;

    const corePlans = coreChunks.map((c) =>
      buildCoreDepletionPlan(c, scoring.byChunkId.get(c.id), checked.verdicts, now),
    );
    const allPlans = [...corePlans, ...spicePlans];

    // Шаг 7: атомарная запись DepletionRun + ChunkDepletionLedger (pending); Chunk не меняется.
    const durationMs = Date.now() - startedAt;
    const depletionRunId = await saveDepletionSuccess({
      pipelineRunId: input.pipelineRunId,
      target: input.target,
      reviewSetId: input.reviewSetId,
      durationMs,
      costs,
      stepErrors,
      postFacts: extracted.facts,
      thresholdsSnapshot,
      statsJson,
      plans: allPlans,
      now,
    });

    return {
      depletionRunId,
      status: "done",
      target: input.target,
      entriesCount: allPlans.length,
      costs,
      stepErrors,
      durationMs,
    };
  } catch (err) {
    const info = extractFailureInfo(err);
    if (info?.costEntry) {
      costs[currentStep] = info.costEntry;
    }
    stepErrors.push(
      createStepError({
        step: currentStep,
        error: err,
        fatal: true,
        attempts: info?.attempts,
        model: info?.model,
      }),
    );

    const durationMs = Date.now() - startedAt;
    const depletionRunId = await saveDepletionFailure({
      pipelineRunId: input.pipelineRunId,
      target: input.target,
      durationMs,
      costs,
      stepErrors,
      thresholdsSnapshot,
      statsJson,
      now,
    });

    return {
      depletionRunId,
      status: "failed",
      target: input.target,
      entriesCount: 0,
      costs,
      stepErrors,
      durationMs,
    };
  }
}

export { clearExpiredCooldowns, maybeClearExpiredCooldowns } from "./lib/persist-depletion";
export {
  buildDepletionOverlayFromRows,
  getPendingDepletionOverlay,
  type GetPendingOverlayOptions,
  type OverlayLedgerRow,
} from "./lib/overlay";
export {
  WEEKLY_PILLARS,
  WEEKLY_REPEATS_NEEDED,
  WEEKLY_REQUIRED_POSTS,
  evaluateWeeklyAnchorCapacity,
  checkWeeklyAnchorCapacity,
  type WeeklyAnchorCapacity,
  type WeeklyPillar,
} from "./lib/capacity";
export {
  commitPendingDepletion,
  revertPendingDepletion,
  recomputeChunkDepletion,
  reconcileChunkDepletion,
  type CommitDepletionResult,
  type RevertDepletionResult,
  type RecomputeChunkSummary,
  type RecomputeDepletionResult,
  type ReconcileMismatch,
  type ReconcileDepletionResult,
} from "./lib/commit-depletion";
export type { DepletionOverlay } from "@/shared/types/depletion-overlay";
export * from "./types/depletion.types";
export * from "./config/depletion.config";
