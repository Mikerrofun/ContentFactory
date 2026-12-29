// Изолированный калибровочный раннер контура Depletion (профиль base, строго read-only к БД).
// Шаг 7 записи в DepletionRun / ChunkDepletionLedger намеренно исключён: скрипт делает только SELECT из "Chunk".
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { prisma } from "@/db/prisma";
import {
  buildThresholdsSnapshot,
  DONOR_PRESENCE_PENALTY_CAP,
  FACT_LEVEL_WEIGHTS,
  MAX_CHECKER_CANDIDATES,
  PRESENCE_PENALTY_STEP,
} from "@/features/depletion/config/depletion.config";
import {
  buildCoreDepletionPlan,
  buildSpiceDepletionPlan,
  factVerdictKey,
  round4,
  scoreCoreFactCandidates,
  type ScoringResult,
} from "@/features/depletion/lib/math";
import { checkFactCandidates } from "@/features/depletion/steps/check-facts";
import { embedPostAndFacts } from "@/features/depletion/steps/embed-post";
import { extractPostFacts } from "@/features/depletion/steps/extract-post-facts";
import type {
  CoreChunkForDepletion,
  DepletionCostStep,
  DepletionErrorStep,
  FactUsageLevel,
  ScoredFactCandidate,
  StepRunFailureInfo,
} from "@/features/depletion/types/depletion.types";
import { buildStepCostEntry, type StepCostEntry, type StepCostsMap } from "@/shared/lib/costs";
import {
  formatCalibrationSummary,
  formatRunHeader,
  formatSampleReport,
} from "./lib/formatter";
import {
  filterSamples,
  loadBundleChunksReadOnly,
  loadCalibrationDataset,
  parseCliArgs,
} from "./lib/loader";
import { buildCalibrationSummary } from "./lib/stats";
import type {
  AuditedCorePlan,
  AuditedFactPair,
  AuditedSpicePlan,
  CalibrationRunOutput,
  CalibrationSample,
  SampleCalibrationReport,
} from "./types";

function extractFailureInfo(err: unknown): StepRunFailureInfo | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  return (err as { depletionStepInfo?: StepRunFailureInfo }).depletionStepInfo;
}

// Восстанавливает сквозной rank 1..N в точном соответствии с сортировкой scoreCoreFactCandidates:
// сначала P1..Pn (в порядке scoring.candidates), затем truncated_cap и vector_reject по pairScore DESC.
function buildRankedFactPairs(
  coreChunks: readonly CoreChunkForDepletion[],
  scoring: ScoringResult,
): AuditedFactPair[] {
  const chunkById = new Map(coreChunks.map((c) => [c.id, c]));
  const inMainKeys = new Set<string>();
  const pairs: AuditedFactPair[] = [];

  for (const cand of scoring.candidates) {
    const chunk = chunkById.get(cand.chunkId);
    if (!chunk) continue;
    const chunkScoring = scoring.byChunkId.get(cand.chunkId);
    const key = factVerdictKey(cand.chunkId, cand.factIndex);
    inMainKeys.add(key);
    pairs.push({
      rank: pairs.length + 1,
      pairId: cand.pairId,
      chunkId: cand.chunkId,
      chunkType: chunk.type,
      role: chunk.role,
      factIndex: cand.factIndex,
      chunkFact: cand.chunkFact,
      bestPostFact: cand.bestPostFact,
      factSim: cand.factSim,
      bodySim: chunkScoring?.bodySim ?? null,
      pairScore: cand.pairScore,
      decision: cand.decision,
      verdict: null,
      tailVerdict: null,
    });
  }

  const remaining: Omit<AuditedFactPair, "rank">[] = [];
  for (const chunk of coreChunks) {
    const chunkScoring = scoring.byChunkId.get(chunk.id);
    if (!chunkScoring) continue;
    for (const diag of chunkScoring.facts) {
      const key = factVerdictKey(chunk.id, diag.index);
      if (inMainKeys.has(key)) continue;
      remaining.push({
        pairId: null,
        chunkId: chunk.id,
        chunkType: chunk.type,
        role: chunk.role,
        factIndex: diag.index,
        chunkFact: chunk.facts[diag.index]?.trim() ?? "",
        bestPostFact: diag.bestPostFact,
        factSim: diag.factSim,
        bodySim: chunkScoring.bodySim,
        pairScore: diag.pairScore,
        decision: diag.decision,
        verdict: null,
        tailVerdict: null,
      });
    }
  }

  remaining.sort((a, b) => {
    const groupA = a.decision === "truncated_cap" ? 0 : 1;
    const groupB = b.decision === "truncated_cap" ? 0 : 1;
    if (groupA !== groupB) return groupA - groupB;
    return b.pairScore - a.pairScore;
  });

  for (const item of remaining) {
    pairs.push({
      ...item,
      rank: pairs.length + 1,
    });
  }

  return pairs;
}

// Допроверка хвоста truncated_cap (rank 26+) отдельными батчами <= MAX_CHECKER_CANDIDATES:
// вердикты пишутся в tailVerdict и не влияют на основной plannedDelta для сохранения прод-паритета.
async function checkTruncatedTail(
  finalBody: string,
  allPairs: AuditedFactPair[],
  coreChunks: readonly CoreChunkForDepletion[],
): Promise<{ verdicts: Map<string, FactUsageLevel>; costEntry: StepCostEntry }> {
  const truncated = allPairs.filter((p) => p.decision === "truncated_cap");
  if (truncated.length === 0) {
    return {
      verdicts: new Map(),
      costEntry: buildStepCostEntry({ totalCost: 0, goodCost: 0, attempts: 0, durationMs: 0 }),
    };
  }

  const passportByChunkId = new Map(
    coreChunks.map((c) => [c.id, c.type === "case" ? (c.entityPassport ?? null) : null]),
  );

  const allVerdicts = new Map<string, FactUsageLevel>();
  let totalCost = 0;
  let goodCost = 0;
  let totalAttempts = 0;
  let totalDurationMs = 0;
  let usedFallback = false;
  let model: string | null = null;

  for (let offset = 0; offset < truncated.length; offset += MAX_CHECKER_CANDIDATES) {
    const slice = truncated.slice(offset, offset + MAX_CHECKER_CANDIDATES);
    const batch: ScoredFactCandidate[] = slice.map((p, idx) => ({
      pairId: `P${idx + 1}`,
      chunkId: p.chunkId,
      chunkType: p.chunkType,
      entityPassport: p.chunkType === "case" ? (passportByChunkId.get(p.chunkId) ?? null) : null,
      factIndex: p.factIndex,
      chunkFact: p.chunkFact,
      bestPostFact: p.bestPostFact,
      factSim: p.factSim,
      pairScore: p.pairScore,
      decision: "llm_checked",
    }));

    const res = await checkFactCandidates(finalBody, batch);
    for (const [k, v] of res.verdicts) {
      allVerdicts.set(k, v);
    }
    totalCost += res.costEntry.cost;
    goodCost += res.costEntry.goodCost;
    totalAttempts += res.costEntry.attempts ?? 1;
    totalDurationMs += res.costEntry.durationMs ?? 0;
    if (res.costEntry.fallback) usedFallback = true;
    if (res.costEntry.model) model = res.costEntry.model;
  }

  return {
    verdicts: allVerdicts,
    costEntry: buildStepCostEntry({
      totalCost,
      goodCost,
      model,
      fallback: usedFallback,
      attempts: totalAttempts,
      durationMs: totalDurationMs,
    }),
  };
}

async function runSampleCalibration(
  sample: CalibrationSample,
  checkTruncated: boolean,
): Promise<SampleCalibrationReport> {
  const startedAt = Date.now();
  const now = new Date();
  const costs: StepCostsMap<DepletionCostStep> = {};
  let tailCheckCost: StepCostEntry | null = null;

  let currentStep: DepletionErrorStep | "load_chunks" | "tail_check" = "load_chunks";
  let bundleDiagnostics = {
    missingIds: [] as string[],
    coreWithoutFacts: [] as string[],
    coreWithoutFactEmbeddings: [] as string[],
    coreWithoutChunkEmbedding: [] as string[],
    ignoredIds: [] as string[],
  };
  let anchorType: CoreChunkForDepletion["type"] | null = null;
  let postFacts: string[] = [];
  let coreChunksCount = 0;
  let spiceChunksCount = 0;

  try {
    // Шаг A: read-only чтение чанков бандла из "Chunk".
    currentStep = "load_chunks";
    const loaded = await loadBundleChunksReadOnly(sample.bundleChunks);
    bundleDiagnostics = loaded.diagnostics;
    const { coreChunks, spiceChunks } = loaded;
    coreChunksCount = coreChunks.length;
    spiceChunksCount = spiceChunks.length;
    anchorType = coreChunks.find((c) => c.role === "anchor")?.type ?? null;

    const spicePlans: AuditedSpicePlan[] = spiceChunks.map((s) => {
      const plan = buildSpiceDepletionPlan(s, now);
      return {
        chunkId: s.id,
        chunkType: s.type,
        role: "spice",
        plannedCooldownTier: plan.plannedCooldownTier,
        plannedCooldownDays: plan.plannedCooldownDays ?? 0,
      };
    });

    if (coreChunks.length === 0) {
      return {
        sampleId: sample.sampleId,
        origin: sample.origin,
        pipelineRunId: sample.pipelineRunId,
        target: sample.target,
        anchorId: sample.anchorId,
        anchorType,
        finalTitle: sample.finalTitle,
        finalBodyLength: sample.finalBody.length,
        bundleDiagnostics,
        postFacts: [],
        stats: {
          coreChunksCount: 0,
          spiceChunksCount,
          factsChecked: 0,
          vectorRejected: 0,
          sentToLlm: 0,
          truncatedCapCount: 0,
          fullHits: 0,
          partialHits: 0,
          noneHits: 0,
          tailFullHits: 0,
          tailPartialHits: 0,
          tailNoneHits: 0,
        },
        corePlans: [],
        allPairs: [],
        spicePlans,
        costs,
        tailCheckCost: null,
        error: null,
        durationMs: Date.now() - startedAt,
      };
    }

    // Шаг B: извлечение 5–12 атомарных фактов поста.
    currentStep = "post_facts";
    const extracted = await extractPostFacts(sample.finalBody);
    costs.post_facts = extracted.costEntry;
    postFacts = extracted.facts;

    // Шаг C: один батч-эмбеддинг [finalBody, ...postFacts].
    currentStep = "embeddings";
    const embedded = await embedPostAndFacts(sample.finalBody, extracted.facts);
    costs.embeddings = embedded.costEntry;

    // Шаг D: двусторонняя векторная оценка в памяти.
    const scoring = scoreCoreFactCandidates(
      coreChunks,
      embedded.postVec,
      extracted.facts,
      embedded.postFactVecs,
    );
    const allPairs = buildRankedFactPairs(coreChunks, scoring);

    // Шаг E: основной слепой LLM-чекер для кандидатов 1..MAX_CHECKER_CANDIDATES.
    currentStep = "fact_judge";
    const checked = await checkFactCandidates(sample.finalBody, scoring.candidates);
    costs.fact_judge = checked.costEntry;

    for (const pair of allPairs) {
      if (pair.pairId !== null) {
        pair.verdict = checked.verdicts.get(factVerdictKey(pair.chunkId, pair.factIndex)) ?? "none";
      }
    }

    // Шаг F: опциональная допроверка хвоста truncated_cap (rank 26+).
    if (checkTruncated) {
      currentStep = "tail_check";
      const tail = await checkTruncatedTail(sample.finalBody, allPairs, coreChunks);
      tailCheckCost = tail.costEntry;
      for (const pair of allPairs) {
        if (pair.decision === "truncated_cap") {
          pair.tailVerdict = tail.verdicts.get(factVerdictKey(pair.chunkId, pair.factIndex)) ?? "none";
        }
      }
    }

    // Шаг G: расчёт прод-планов строго по основным вердиктам (без учёта tailVerdict).
    const pairsByChunkId = new Map<string, AuditedFactPair[]>();
    for (const p of allPairs) {
      const list = pairsByChunkId.get(p.chunkId) ?? [];
      list.push(p);
      pairsByChunkId.set(p.chunkId, list);
    }

    const corePlans: AuditedCorePlan[] = coreChunks.map((chunk) => {
      const plan = buildCoreDepletionPlan(
        chunk,
        scoring.byChunkId.get(chunk.id),
        checked.verdicts,
        now,
      );
      const chunkPairs = pairsByChunkId.get(chunk.id) ?? [];
      const counts = {
        full: 0,
        partial: 0,
        none: 0,
        truncatedCap: 0,
        vectorReject: 0,
        noEmbeddingFallback: 0,
        tailFull: 0,
        tailPartial: 0,
        tailNone: 0,
      };
      let weightSum = 0;

      for (const pair of chunkPairs) {
        if (pair.decision === "truncated_cap") {
          counts.truncatedCap += 1;
          if (pair.tailVerdict === "full") counts.tailFull += 1;
          else if (pair.tailVerdict === "partial") counts.tailPartial += 1;
          else if (pair.tailVerdict === "none") counts.tailNone += 1;
        } else if (pair.decision === "vector_reject") {
          counts.vectorReject += 1;
        } else {
          if (pair.decision === "no_embedding_fallback") counts.noEmbeddingFallback += 1;
          const v = pair.verdict ?? "none";
          if (v === "full") counts.full += 1;
          else if (v === "partial") counts.partial += 1;
          else counts.none += 1;
          weightSum += FACT_LEVEL_WEIGHTS[v];
        }
      }

      const factsRatio = chunk.facts.length > 0 ? round4(weightSum / chunk.facts.length) : 0;
      const presencePenalty =
        chunk.role === "anchor"
          ? PRESENCE_PENALTY_STEP
          : Math.min(DONOR_PRESENCE_PENALTY_CAP, (chunk.bundleHits + 1) * PRESENCE_PENALTY_STEP);

      return {
        chunkId: chunk.id,
        chunkType: chunk.type,
        role: chunk.role,
        factsCount: chunk.facts.length,
        bundleHits: chunk.bundleHits,
        existingDepletion: chunk.depletion,
        bodySim: plan.factMatches?.bodySim ?? null,
        avgFactSim: plan.factMatches?.avgFactSim ?? null,
        bodyBonus: plan.factMatches?.bodyBonus ?? 0,
        factsRatio,
        presencePenalty: round4(presencePenalty),
        plannedDelta: plan.plannedDelta,
        plannedCooldownTier: plan.plannedCooldownTier,
        plannedCooldownDays: plan.plannedCooldownDays ?? 0,
        plannedFactsUsed: plan.plannedFactsUsed ?? {},
        counts,
      };
    });

    let fullHits = 0;
    let partialHits = 0;
    let noneHits = 0;
    let tailFullHits = 0;
    let tailPartialHits = 0;
    let tailNoneHits = 0;
    let truncatedCapCount = 0;

    for (const pair of allPairs) {
      if (pair.verdict === "full") fullHits += 1;
      else if (pair.verdict === "partial") partialHits += 1;
      else if (pair.verdict === "none") noneHits += 1;

      if (pair.decision === "truncated_cap") truncatedCapCount += 1;
      if (pair.tailVerdict === "full") tailFullHits += 1;
      else if (pair.tailVerdict === "partial") tailPartialHits += 1;
      else if (pair.tailVerdict === "none") tailNoneHits += 1;
    }

    return {
      sampleId: sample.sampleId,
      origin: sample.origin,
      pipelineRunId: sample.pipelineRunId,
      target: sample.target,
      anchorId: sample.anchorId,
      anchorType,
      finalTitle: sample.finalTitle,
      finalBodyLength: sample.finalBody.length,
      bundleDiagnostics,
      postFacts,
      stats: {
        coreChunksCount,
        spiceChunksCount,
        factsChecked: scoring.factsChecked,
        vectorRejected: scoring.vectorRejected,
        sentToLlm: scoring.candidates.length,
        truncatedCapCount,
        fullHits,
        partialHits,
        noneHits,
        tailFullHits,
        tailPartialHits,
        tailNoneHits,
      },
      corePlans,
      allPairs,
      spicePlans,
      costs,
      tailCheckCost,
      error: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const info = extractFailureInfo(err);
    if (info?.costEntry && (currentStep === "post_facts" || currentStep === "embeddings" || currentStep === "fact_judge")) {
      costs[currentStep] = info.costEntry;
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      sampleId: sample.sampleId,
      origin: sample.origin,
      pipelineRunId: sample.pipelineRunId,
      target: sample.target,
      anchorId: sample.anchorId,
      anchorType,
      finalTitle: sample.finalTitle,
      finalBodyLength: sample.finalBody.length,
      bundleDiagnostics,
      postFacts,
      stats: {
        coreChunksCount,
        spiceChunksCount,
        factsChecked: 0,
        vectorRejected: 0,
        sentToLlm: 0,
        truncatedCapCount: 0,
        fullHits: 0,
        partialHits: 0,
        noneHits: 0,
        tailFullHits: 0,
        tailPartialHits: 0,
        tailNoneHits: 0,
      },
      corePlans: [],
      allPairs: [],
      spicePlans: [],
      costs,
      tailCheckCost,
      error: {
        step: currentStep,
        message,
        attempts: info?.attempts,
        model: info?.model,
      },
      durationMs: Date.now() - startedAt,
    };
  }
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const dataset = await loadCalibrationDataset(opts.datasetPath);
  const samples = filterSamples(dataset, opts);
  const thresholdsSnapshot = buildThresholdsSnapshot();

  console.log(formatRunHeader(thresholdsSnapshot, opts, samples.length));

  const reports: SampleCalibrationReport[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const report = await runSampleCalibration(samples[i], opts.checkTruncated);
    reports.push(report);
    console.log(formatSampleReport(report, i, samples.length));
  }

  const summary = buildCalibrationSummary(reports);
  console.log(formatCalibrationSummary(summary));

  if (opts.saveJsonPath) {
    const output: CalibrationRunOutput = {
      generatedAt: new Date().toISOString(),
      modelProfile: "base",
      readOnlyDb: true,
      cliOptions: opts,
      thresholdsSnapshot,
      samples: reports,
      summary,
    };
    const absOut = resolve(process.cwd(), opts.saveJsonPath);
    await mkdir(dirname(absOut), { recursive: true });
    await writeFile(absOut, `${JSON.stringify(output, null, 2)}\n`, "utf8");
    console.log(`\nSaved raw JSON report to ${opts.saveJsonPath}`);
  }
}

main()
  .catch((err) => {
    console.error("[depletion:calibration] Fatal error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
