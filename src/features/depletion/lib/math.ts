// Чистые расчётные функции контура Depletion (без БД и сети).
import { cosine } from "@/shared/lib/vector";
import {
  BODY_HIGH_BONUS,
  BODY_HIGH_TAU,
  COOLDOWN_TIERS,
  DEPLETION_PREFILTER_TAU,
  DONOR_PRESENCE_PENALTY_CAP,
  FACT_LEVEL_WEIGHTS,
  MAX_CHECKER_CANDIDATES,
  PRESENCE_PENALTY_STEP,
  SPICE_COOLDOWN_DAYS,
  SPICE_COOLDOWN_TIER,
  W_BODY,
  W_FACT,
} from "../config/depletion.config";
import type {
  ChunkDepletionPlan,
  CooldownTier,
  CoreChunkForDepletion,
  FactMatchDiagnostic,
  FactUsageLevel,
  ScoredFactCandidate,
  SpiceChunkForDepletion,
} from "../types/depletion.types";

const DAY_MS = 24 * 60 * 60 * 1000;

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

export function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * DAY_MS);
}

export function factVerdictKey(chunkId: string, factIndex: number): string {
  return `${chunkId}:${factIndex}`;
}

export interface ChunkFactScoring {
  bodySim: number | null;
  avgFactSim: number | null;
  facts: FactMatchDiagnostic[];
}

export interface ScoringResult {
  byChunkId: Map<string, ChunkFactScoring>;
  candidates: ScoredFactCandidate[];
  factsChecked: number;
  vectorRejected: number;
}

// Двусторонняя векторная оценка: bodySim вычисляется ровно 1 раз на чанк и кэшируется для всех его фактов.
export function scoreCoreFactCandidates(
  coreChunks: readonly CoreChunkForDepletion[],
  postVec: number[],
  postFacts: readonly string[],
  postFactVecs: readonly number[][],
): ScoringResult {
  const byChunkId = new Map<string, ChunkFactScoring>();
  const rawCandidates: Array<{
    chunkId: string;
    factIndex: number;
    chunkFact: string;
    bestPostFact: string;
    factSim: number | null;
    pairScore: number;
    decision: "llm_checked" | "no_embedding_fallback";
    diag: FactMatchDiagnostic;
  }> = [];

  let factsChecked = 0;
  let vectorRejected = 0;

  for (const chunk of coreChunks) {
    const bodySim = chunk.chunkEmbedding ? round4(cosine(postVec, chunk.chunkEmbedding)) : null;
    const factsDiag: FactMatchDiagnostic[] = [];
    let simSum = 0;
    let simCount = 0;

    for (let i = 0; i < chunk.facts.length; i += 1) {
      const chunkFact = chunk.facts[i]?.trim();
      if (!chunkFact) continue;
      factsChecked += 1;

      const factVec = chunk.factEmbeddings?.[i];
      if (!factVec || factVec.length === 0 || postFactVecs.length === 0) {
        const pairScore = bodySim ?? 0;
        const diag: FactMatchDiagnostic = {
          index: i,
          factSim: null,
          pairScore,
          bestPostFact: postFacts[0] ?? "",
          level: "none",
          decision: "no_embedding_fallback",
        };
        factsDiag.push(diag);
        rawCandidates.push({
          chunkId: chunk.id,
          factIndex: i,
          chunkFact,
          bestPostFact: diag.bestPostFact,
          factSim: null,
          pairScore,
          decision: "no_embedding_fallback",
          diag,
        });
        continue;
      }

      let bestSim = -Infinity;
      let bestIdx = 0;
      for (let j = 0; j < postFactVecs.length; j += 1) {
        const sim = cosine(factVec, postFactVecs[j]);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = j;
        }
      }
      const factSim = Number.isFinite(bestSim) ? round4(bestSim) : 0;
      const bestPostFact = postFacts[bestIdx] ?? "";
      simSum += factSim;
      simCount += 1;

      const pairScore = round4(bodySim !== null ? W_FACT * factSim + W_BODY * bodySim : factSim);
      if (pairScore < DEPLETION_PREFILTER_TAU) {
        vectorRejected += 1;
        factsDiag.push({
          index: i,
          factSim,
          pairScore,
          bestPostFact,
          level: "none",
          decision: "vector_reject",
        });
        continue;
      }

      const diag: FactMatchDiagnostic = {
        index: i,
        factSim,
        pairScore,
        bestPostFact,
        level: "none",
        decision: "llm_checked",
      };
      factsDiag.push(diag);
      rawCandidates.push({
        chunkId: chunk.id,
        factIndex: i,
        chunkFact,
        bestPostFact,
        factSim,
        pairScore,
        decision: "llm_checked",
        diag,
      });
    }

    byChunkId.set(chunk.id, {
      bodySim,
      avgFactSim: simCount > 0 ? round4(simSum / simCount) : null,
      facts: factsDiag,
    });
  }

  rawCandidates.sort((a, b) => b.pairScore - a.pairScore);

  const candidates: ScoredFactCandidate[] = [];
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const item = rawCandidates[i];
    if (i >= MAX_CHECKER_CANDIDATES) {
      item.diag.decision = "truncated_cap";
      continue;
    }
    candidates.push({
      pairId: `P${candidates.length + 1}`,
      chunkId: item.chunkId,
      factIndex: item.factIndex,
      chunkFact: item.chunkFact,
      bestPostFact: item.bestPostFact,
      factSim: item.factSim,
      pairScore: item.pairScore,
      decision: item.decision,
    });
  }

  return { byChunkId, candidates, factsChecked, vectorRejected };
}

export function resolveCooldownTier(plannedDelta: number): { tier: CooldownTier; days: number } {
  for (const rule of COOLDOWN_TIERS) {
    if (plannedDelta >= rule.minDelta) {
      return { tier: rule.tier, days: rule.days };
    }
  }
  return { tier: "none", days: 0 };
}

export function buildCoreDepletionPlan(
  chunk: CoreChunkForDepletion,
  scoring: ChunkFactScoring | undefined,
  verdicts: ReadonlyMap<string, FactUsageLevel>,
  now: Date,
): ChunkDepletionPlan {
  const factsDiag = (scoring?.facts ?? []).map((f) => {
    const level = verdicts.get(factVerdictKey(chunk.id, f.index)) ?? "none";
    return { ...f, level };
  });

  let weightSum = 0;
  const plannedFactsUsed: Record<string, 0.5 | 1> = {};
  for (const f of factsDiag) {
    const weight = FACT_LEVEL_WEIGHTS[f.level];
    if (weight > 0) {
      weightSum += weight;
      plannedFactsUsed[String(f.index)] = weight === 1 ? 1 : 0.5;
    }
  }

  const factsRatio = chunk.facts.length > 0 ? weightSum / chunk.facts.length : 0;
  const presencePenalty =
    chunk.role === "anchor"
      ? PRESENCE_PENALTY_STEP
      : Math.min(DONOR_PRESENCE_PENALTY_CAP, (chunk.bundleHits + 1) * PRESENCE_PENALTY_STEP);
  const bodySim = scoring?.bodySim ?? null;
  // bodyBonus начисляется даже при 0 подтверждённых фактов и не ограничивается потолком bundleHits.
  const bodyBonus = bodySim !== null && bodySim >= BODY_HIGH_TAU ? BODY_HIGH_BONUS : 0;

  const plannedDelta = Math.min(1, round4(factsRatio + presencePenalty + bodyBonus));
  const { tier, days } = resolveCooldownTier(plannedDelta);

  return {
    chunkId: chunk.id,
    role: chunk.role,
    plannedDelta,
    plannedFactsUsed,
    plannedBundleHit: true,
    plannedCooldownTier: tier,
    plannedCooldownDays: days > 0 ? days : 0,
    plannedCooldownUntil: days > 0 ? addDays(now, days) : null,
    factMatches: {
      bodySim,
      avgFactSim: scoring?.avgFactSim ?? null,
      bodyBonus,
      facts: factsDiag,
    },
  };
}

export function buildSpiceDepletionPlan(chunk: SpiceChunkForDepletion, now: Date): ChunkDepletionPlan {
  return {
    chunkId: chunk.id,
    role: "spice",
    plannedDelta: 0,
    plannedFactsUsed: null,
    plannedBundleHit: true,
    plannedCooldownTier: SPICE_COOLDOWN_TIER,
    plannedCooldownDays: SPICE_COOLDOWN_DAYS,
    plannedCooldownUntil: addDays(now, SPICE_COOLDOWN_DAYS),
    factMatches: null,
  };
}
