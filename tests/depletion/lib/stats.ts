import {
  getBodyHighTau,
  MAX_CHECKER_CANDIDATES,
} from "@/features/depletion/config/depletion.config";
import { round4 } from "@/features/depletion/lib/math";
import type { CooldownTier, FactUsageLevel } from "@/features/depletion/types/depletion.types";
import { roundUsd, type StepCostEntry } from "@/shared/lib/costs";
import { PREFILTER_TAU_GRID, RANK_BUCKETS } from "../config";
import type {
  AuditedFactPair,
  BodySimGroupKey,
  BodySimGroupStats,
  CalibrationSummary,
  PrefilterWhatIfRow,
  QuantileSummary,
  RankBucketStat,
  RoleDepletionSummary,
  SampleCalibrationReport,
  StepCostSummary,
  VerdictDistributions,
} from "../types";

function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return round4(sorted[0]);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return round4(sorted[lo]);
  const weight = pos - lo;
  return round4(sorted[lo] * (1 - weight) + sorted[hi] * weight);
}

export function summarizeQuantiles(values: readonly number[]): QuantileSummary {
  if (values.length === 0) {
    return {
      count: 0,
      min: null,
      p10: null,
      p25: null,
      median: null,
      p75: null,
      p90: null,
      max: null,
      mean: null,
    };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: round4(sorted[0]),
    p10: quantile(sorted, 0.1),
    p25: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    p75: quantile(sorted, 0.75),
    p90: quantile(sorted, 0.9),
    max: round4(sorted[sorted.length - 1]),
    mean: round4(sum / sorted.length),
  };
}

function effectiveVerdict(pair: AuditedFactPair, includeTail: boolean): FactUsageLevel | null {
  if (pair.verdict !== null) return pair.verdict;
  return includeTail ? pair.tailVerdict : null;
}

function buildVerdictDistributions(
  pairs: readonly AuditedFactPair[],
  selector: (p: AuditedFactPair) => number | null,
  includeTail: boolean,
): VerdictDistributions {
  const buckets: Record<FactUsageLevel, number[]> = {
    none: [],
    partial: [],
    full: [],
  };
  for (const pair of pairs) {
    const v = effectiveVerdict(pair, includeTail);
    if (!v) continue;
    const val = selector(pair);
    if (val === null || !Number.isFinite(val)) continue;
    buckets[v].push(val);
  }
  return {
    none: summarizeQuantiles(buckets.none),
    partial: summarizeQuantiles(buckets.partial),
    full: summarizeQuantiles(buckets.full),
  };
}

function buildRankBuckets(pairs: readonly AuditedFactPair[]): RankBucketStat[] {
  return RANK_BUCKETS.map((def) => {
    const inBucket = pairs.filter(
      (p) => p.rank >= def.minRank && (def.maxRank === null || p.rank <= def.maxRank),
    );
    let checked = 0;
    let none = 0;
    let partial = 0;
    let full = 0;
    let unchecked = 0;

    for (const p of inBucket) {
      const v = p.verdict ?? p.tailVerdict;
      if (!v) {
        unchecked += 1;
        continue;
      }
      checked += 1;
      if (v === "full") full += 1;
      else if (v === "partial") partial += 1;
      else none += 1;
    }

    return {
      label: def.label,
      minRank: def.minRank,
      maxRank: def.maxRank,
      total: inBucket.length,
      checked,
      none,
      partial,
      full,
      unchecked,
    };
  });
}

function buildPrefilterWhatIf(samples: readonly SampleCalibrationReport[]): PrefilterWhatIfRow[] {
  const validSamples = samples.filter((s) => !s.error);
  const totalPairs = validSamples.reduce((acc, s) => acc + s.allPairs.length, 0);

  return PREFILTER_TAU_GRID.map((tau) => {
    let rejectedTotal = 0;
    let keptTotal = 0;
    let maxKeptPerPost = 0;
    let postsHittingCap = 0;
    let lostPartialMain = 0;
    let lostFullMain = 0;
    let lostPartialAll = 0;
    let lostFullAll = 0;
    let tailStillTruncatedPartial = 0;
    let tailStillTruncatedFull = 0;

    for (const sample of validSamples) {
      const kept: AuditedFactPair[] = [];
      for (const pair of sample.allPairs) {
        // В scoreCoreFactCandidates пары no_embedding_fallback обходят prefilterTau.
        const rejected = pair.decision !== "no_embedding_fallback" && pair.pairScore < tau;
        if (rejected) {
          rejectedTotal += 1;
          if (pair.verdict === "partial") lostPartialMain += 1;
          if (pair.verdict === "full") lostFullMain += 1;
          const allV = pair.verdict ?? pair.tailVerdict;
          if (allV === "partial") lostPartialAll += 1;
          if (allV === "full") lostFullAll += 1;
        } else {
          kept.push(pair);
        }
      }

      keptTotal += kept.length;
      if (kept.length > maxKeptPerPost) maxKeptPerPost = kept.length;
      if (kept.length > MAX_CHECKER_CANDIDATES) postsHittingCap += 1;

      for (let i = MAX_CHECKER_CANDIDATES; i < kept.length; i += 1) {
        const allV = kept[i].verdict ?? kept[i].tailVerdict;
        if (allV === "partial") tailStillTruncatedPartial += 1;
        if (allV === "full") tailStillTruncatedFull += 1;
      }
    }

    return {
      tau,
      rejectedTotal,
      rejectedPct: totalPairs > 0 ? round4((rejectedTotal / totalPairs) * 100) : 0,
      keptTotal,
      avgKeptPerPost: validSamples.length > 0 ? round4(keptTotal / validSamples.length) : 0,
      maxKeptPerPost,
      postsHittingCap,
      lostPartialMain,
      lostFullMain,
      lostPartialAll,
      lostFullAll,
      tailStillTruncatedPartial,
      tailStillTruncatedFull,
    };
  });
}

function buildBodySimByGroup(samples: readonly SampleCalibrationReport[]): BodySimGroupStats[] {
  const groups: Record<
    BodySimGroupKey,
    { values: number[]; bonusTriggered: number; bonusWithZeroFacts: number }
  > = {
    anchor_knowledge: { values: [], bonusTriggered: 0, bonusWithZeroFacts: 0 },
    anchor_case: { values: [], bonusTriggered: 0, bonusWithZeroFacts: 0 },
    donor_knowledge: { values: [], bonusTriggered: 0, bonusWithZeroFacts: 0 },
    donor_case: { values: [], bonusTriggered: 0, bonusWithZeroFacts: 0 },
  };

  for (const s of samples) {
    if (s.error) continue;
    for (const plan of s.corePlans) {
      const key: BodySimGroupKey = `${plan.role}_${plan.chunkType}`;
      const bucket = groups[key];
      if (plan.bodySim !== null) {
        bucket.values.push(plan.bodySim);
        if (plan.bodySim >= getBodyHighTau(plan.chunkType)) {
          bucket.bonusTriggered += 1;
          if (plan.counts.full + plan.counts.partial === 0) {
            bucket.bonusWithZeroFacts += 1;
          }
        }
      }
    }
  }

  return (Object.keys(groups) as BodySimGroupKey[]).map((group) => ({
    group,
    stats: summarizeQuantiles(groups[group].values),
    bonusTriggered: groups[group].bonusTriggered,
    bonusWithZeroFacts: groups[group].bonusWithZeroFacts,
  }));
}

function buildDepletionByRole(samples: readonly SampleCalibrationReport[]): RoleDepletionSummary[] {
  const roles: Array<"anchor" | "donor"> = ["anchor", "donor"];
  return roles.map((role) => {
    const deltas: number[] = [];
    const cooldownCounts: Record<CooldownTier, number> = {
      none: 0,
      soft: 0,
      medium: 0,
      high: 0,
    };
    let zeroFactWithCooldown = 0;

    for (const s of samples) {
      if (s.error) continue;
      for (const plan of s.corePlans) {
        if (plan.role !== role) continue;
        deltas.push(plan.plannedDelta);
        cooldownCounts[plan.plannedCooldownTier] += 1;
        if (plan.counts.full + plan.counts.partial === 0 && plan.plannedCooldownTier !== "none") {
          zeroFactWithCooldown += 1;
        }
      }
    }

    return {
      role,
      count: deltas.length,
      plannedDelta: summarizeQuantiles(deltas),
      cooldownCounts,
      zeroFactWithCooldown,
    };
  });
}

function aggregateStepCosts(step: string, entries: readonly StepCostEntry[]): StepCostSummary {
  if (entries.length === 0) {
    return {
      step,
      calls: 0,
      totalCost: 0,
      avgCost: 0,
      minCost: 0,
      maxCost: 0,
      goodCost: 0,
      wastedCost: 0,
      totalAttempts: 0,
      retriesCount: 0,
      fallbackCount: 0,
      totalDurationMs: 0,
      avgDurationMs: 0,
      models: {},
    };
  }

  let totalCost = 0;
  let goodCost = 0;
  let wastedCost = 0;
  let minCost = Infinity;
  let maxCost = -Infinity;
  let totalAttempts = 0;
  let retriesCount = 0;
  let fallbackCount = 0;
  let totalDurationMs = 0;
  const models: Record<string, number> = {};

  for (const e of entries) {
    totalCost += e.cost;
    goodCost += e.goodCost;
    wastedCost += e.wastedCost;
    if (e.cost < minCost) minCost = e.cost;
    if (e.cost > maxCost) maxCost = e.cost;
    const attempts = e.attempts ?? 1;
    totalAttempts += attempts;
    if (attempts > 1) retriesCount += attempts - 1;
    if (e.fallback) fallbackCount += 1;
    totalDurationMs += e.durationMs ?? 0;
    const m = e.model ?? "unknown";
    models[m] = (models[m] ?? 0) + 1;
  }

  return {
    step,
    calls: entries.length,
    totalCost: roundUsd(totalCost),
    avgCost: roundUsd(totalCost / entries.length),
    minCost: roundUsd(minCost),
    maxCost: roundUsd(maxCost),
    goodCost: roundUsd(goodCost),
    wastedCost: roundUsd(wastedCost),
    totalAttempts,
    retriesCount,
    fallbackCount,
    totalDurationMs,
    avgDurationMs: Math.round(totalDurationMs / entries.length),
    models,
  };
}

export function buildCalibrationSummary(samples: readonly SampleCalibrationReport[]): CalibrationSummary {
  const succeeded = samples.filter((s) => !s.error);
  const allPairs = succeeded.flatMap((s) => s.allPairs);
  const mainCheckedPairs = allPairs.filter((p) => p.verdict !== null).length;
  const tailCheckedPairs = allPairs.filter((p) => p.tailVerdict !== null).length;

  const postFactsEntries: StepCostEntry[] = [];
  const embeddingsEntries: StepCostEntry[] = [];
  const factJudgeEntries: StepCostEntry[] = [];
  const tailCheckEntries: StepCostEntry[] = [];

  const prodPostCosts: number[] = [];
  let prodWastedCost = 0;
  let tailTotalCost = 0;

  for (const s of samples) {
    if (s.costs.post_facts) postFactsEntries.push(s.costs.post_facts);
    if (s.costs.embeddings) embeddingsEntries.push(s.costs.embeddings);
    if (s.costs.fact_judge) factJudgeEntries.push(s.costs.fact_judge);
    if (s.tailCheckCost && s.tailCheckCost.attempts && s.tailCheckCost.attempts > 0) {
      tailCheckEntries.push(s.tailCheckCost);
      tailTotalCost += s.tailCheckCost.cost;
    }

    const postProdCost =
      (s.costs.post_facts?.cost ?? 0) +
      (s.costs.embeddings?.cost ?? 0) +
      (s.costs.fact_judge?.cost ?? 0);
    const postWasted =
      (s.costs.post_facts?.wastedCost ?? 0) +
      (s.costs.embeddings?.wastedCost ?? 0) +
      (s.costs.fact_judge?.wastedCost ?? 0);
    if (!s.error) prodPostCosts.push(postProdCost);
    prodWastedCost += postWasted;
  }

  const prodTotalCost = roundUsd(prodPostCosts.reduce((a, b) => a + b, 0));
  const prodAvgCostPerPost =
    prodPostCosts.length > 0 ? roundUsd(prodTotalCost / prodPostCosts.length) : 0;
  const prodMinCostPerPost = prodPostCosts.length > 0 ? roundUsd(Math.min(...prodPostCosts)) : 0;
  const prodMaxCostPerPost = prodPostCosts.length > 0 ? roundUsd(Math.max(...prodPostCosts)) : 0;

  const costsByStep: StepCostSummary[] = [
    aggregateStepCosts("post_facts", postFactsEntries),
    aggregateStepCosts("embeddings", embeddingsEntries),
    aggregateStepCosts("fact_judge", factJudgeEntries),
    aggregateStepCosts("tail_check", tailCheckEntries),
  ];

  return {
    samplesTotal: samples.length,
    samplesSucceeded: succeeded.length,
    samplesFailed: samples.length - succeeded.length,
    totalPairs: allPairs.length,
    mainCheckedPairs,
    tailCheckedPairs,
    pairScoreMain: buildVerdictDistributions(allPairs, (p) => p.pairScore, false),
    factSimMain: buildVerdictDistributions(allPairs, (p) => p.factSim, false),
    pairScoreAllChecked: buildVerdictDistributions(allPairs, (p) => p.pairScore, true),
    factSimAllChecked: buildVerdictDistributions(allPairs, (p) => p.factSim, true),
    rankBuckets: buildRankBuckets(allPairs),
    prefilterWhatIf: buildPrefilterWhatIf(samples),
    bodySimByGroup: buildBodySimByGroup(samples),
    depletionByRole: buildDepletionByRole(samples),
    costsByStep,
    prodTotalCost,
    prodAvgCostPerPost,
    prodMinCostPerPost,
    prodMaxCostPerPost,
    prodWastedCost: roundUsd(prodWastedCost),
    tailTotalCost: roundUsd(tailTotalCost),
  };
}
