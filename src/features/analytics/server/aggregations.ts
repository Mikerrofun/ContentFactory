// Серверный слой агрегации статистики и списка прогонов (без выгрузки тяжёлых JSON/текстов и без жёсткого LIMIT 100).
// Совмещает PipelineRun.costs + ValidationRun.costs и PipelineRun.stepErrors + ValidationRun.stepErrors по pipelineRunId.
import { prisma } from "@/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { maybeSweepStaleRuns } from "@/features/pipeline/lib/zombie-guard";
import {
  LEGACY_ALL_COST_STEPS,
  mergePipelineAndValidationCosts,
  normalizeStepCostsMap,
  sumStepCosts,
  VALIDATION_COST_STEPS,
  type StepCostEntry,
} from "@/shared/lib/costs";
import {
  normalizePipelineStepErrors,
  normalizeValidationStepErrors,
} from "@/shared/lib/step-errors";
import type {
  AnalyticsFilter,
  AngleWinRateItem,
  ChunkStockItem,
  ListPipelineRunsOptions,
  ListPipelineRunsResult,
  PipelineOverviewStats,
  StepCostAggregate,
  StepErrorAggregate,
  ValidationQualityStats,
} from "../types/analytics.types";

function buildPipelineWhere(filter: AnalyticsFilter): Prisma.PipelineRunWhereInput {
  const where: Prisma.PipelineRunWhereInput = {};
  if (filter.source) where.source = filter.source;
  if (filter.pillar) where.type = filter.pillar;
  if (filter.modelProfile) where.modelProfile = filter.modelProfile;
  if (filter.status) where.status = filter.status;
  if (filter.from || filter.to) {
    where.createdAt = {
      ...(filter.from ? { gte: filter.from } : {}),
      ...(filter.to ? { lte: filter.to } : {}),
    };
  }
  return where;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

interface StepAccumulator {
  totalCost: number;
  runsCount: number;
  fallbackCount: number;
  totalAttempts: number;
  durationSum: number;
  durationCount: number;
}

function accumulateStepEntry(accMap: Map<string, StepAccumulator>, step: string, entry: StepCostEntry): void {
  const acc = accMap.get(step) ?? {
    totalCost: 0,
    runsCount: 0,
    fallbackCount: 0,
    totalAttempts: 0,
    durationSum: 0,
    durationCount: 0,
  };
  acc.totalCost += entry.cost;
  acc.runsCount += 1;
  if (entry.fallback) acc.fallbackCount += 1;
  acc.totalAttempts += entry.attempts ?? 1;
  if (typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs)) {
    acc.durationSum += entry.durationMs;
    acc.durationCount += 1;
  }
  accMap.set(step, acc);
}

function finalizeStepAggregates(accMap: Map<string, StepAccumulator>): StepCostAggregate[] {
  return [...accMap.entries()].map(([step, a]) => ({
    step,
    totalCost: a.totalCost,
    runsCount: a.runsCount,
    fallbackCount: a.fallbackCount,
    fallbackRate: a.runsCount > 0 ? a.fallbackCount / a.runsCount : 0,
    totalAttempts: a.totalAttempts,
    avgDurationMs: a.durationCount > 0 ? Math.round(a.durationSum / a.durationCount) : null,
  }));
}

export async function listPipelineRuns(opts: ListPipelineRunsOptions = {}): Promise<ListPipelineRunsResult> {
  await maybeSweepStaleRuns();
  const where = buildPipelineWhere(opts);
  const take = opts.limit !== undefined && opts.limit > 0 ? opts.limit : undefined;
  const skip = opts.offset !== undefined && opts.offset > 0 ? opts.offset : undefined;

  const [runs, total] = await Promise.all([
    prisma.pipelineRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      ...(take !== undefined ? { take } : {}),
      ...(skip !== undefined ? { skip } : {}),
      select: {
        id: true,
        source: true,
        modelProfile: true,
        type: true,
        anchorId: true,
        topic: true,
        format: true,
        status: true,
        finalTitle: true,
        durationMs: true,
        costs: true,
        createdAt: true,
        validations: {
          where: { targetKind: "generated" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { costs: true },
        },
      },
    }),
    prisma.pipelineRun.count({ where }),
  ]);

  const anchorIds = [...new Set(runs.map((r) => r.anchorId).filter((v): v is string => !!v))];
  const chunks = anchorIds.length
    ? await prisma.chunk.findMany({
        where: { id: { in: anchorIds } },
        select: { id: true, type: true, topic: true },
      })
    : [];
  const anchorById = new Map(chunks.map((c) => [c.id, c]));

  return {
    total,
    runs: runs.map((r) => ({
      id: r.id,
      source: r.source,
      modelProfile: r.modelProfile ?? null,
      type: r.type,
      anchorId: r.anchorId,
      topic: r.topic,
      format: r.format,
      status: r.status,
      finalTitle: r.finalTitle ?? null,
      durationMs: r.durationMs ?? null,
      costs: mergePipelineAndValidationCosts(r.costs, r.validations[0]?.costs),
      createdAt: r.createdAt.toISOString(),
      anchor: r.anchorId ? (anchorById.get(r.anchorId) ?? null) : null,
    })),
  };
}

export async function getPipelineOverviewStats(filter: AnalyticsFilter = {}): Promise<PipelineOverviewStats> {
  await maybeSweepStaleRuns();
  const where = buildPipelineWhere(filter);

  const runs = await prisma.pipelineRun.findMany({
    where,
    select: {
      id: true,
      status: true,
      costs: true,
      stepErrors: true,
      durationMs: true,
      validations: {
        where: { targetKind: "generated" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { costs: true, stepErrors: true, durationMs: true },
      },
    },
  });

  const byStatus: Record<string, number> = {};
  const durations: number[] = [];
  const stepAcc = new Map<string, StepAccumulator>();
  const errAcc = new Map<string, StepErrorAggregate>();
  let totalCost = 0;

  for (const r of runs) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    if (typeof r.durationMs === "number" && Number.isFinite(r.durationMs)) {
      durations.push(r.durationMs);
    }

    const pMap = normalizeStepCostsMap(r.costs, LEGACY_ALL_COST_STEPS);
    const valRow = r.validations[0];
    const vMap = normalizeStepCostsMap(valRow?.costs, VALIDATION_COST_STEPS);
    const hasAutonomousValCosts = Object.keys(vMap).length > 0;

    for (const [step, entry] of Object.entries(pMap)) {
      if (!entry) continue;
      if (step === "validation" && hasAutonomousValCosts) continue;
      accumulateStepEntry(stepAcc, step, entry);
      totalCost += entry.cost;
    }

    if (hasAutonomousValCosts) {
      const valCost = sumStepCosts(vMap);
      const valEntries = Object.values(vMap).filter((e): e is StepCostEntry => Boolean(e));
      accumulateStepEntry(stepAcc, "validation", {
        cost: valCost,
        fallback: valEntries.some((e) => e.fallback === true),
        attempts: valEntries.reduce((s, e) => s + (e.attempts ?? 1), 0),
        durationMs: valRow?.durationMs ?? undefined,
      });
      totalCost += valCost;
    }

    for (const pe of normalizePipelineStepErrors(r.stepErrors)) {
      const key = `pipeline:${pe.step}`;
      const agg = errAcc.get(key) ?? { source: "pipeline", step: pe.step, total: 0, fatal: 0, nonFatal: 0 };
      agg.total += 1;
      if (pe.fatal) agg.fatal += 1;
      else agg.nonFatal += 1;
      errAcc.set(key, agg);
    }

    for (const ve of normalizeValidationStepErrors(valRow?.stepErrors)) {
      const key = `validation:${ve.subStep}`;
      const agg = errAcc.get(key) ?? { source: "validation", step: ve.subStep, total: 0, fatal: 0, nonFatal: 0 };
      agg.total += 1;
      if (ve.fatal) agg.fatal += 1;
      else agg.nonFatal += 1;
      errAcc.set(key, agg);
    }
  }

  durations.sort((a, b) => a - b);
  const generatedCount = byStatus.generated ?? 0;

  return {
    totalRuns: runs.length,
    byStatus,
    successRate: runs.length > 0 ? generatedCount / runs.length : 0,
    totalCost,
    avgCostPerRun: runs.length > 0 ? totalCost / runs.length : 0,
    durationMs: {
      count: durations.length,
      avg: durations.length > 0 ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : null,
      p50: percentile(durations, 50),
      p95: percentile(durations, 95),
    },
    byStep: finalizeStepAggregates(stepAcc),
    errors: [...errAcc.values()].sort((a, b) => b.total - a.total),
  };
}

export async function getValidationQualityStats(filter: AnalyticsFilter = {}): Promise<ValidationQualityStats> {
  await maybeSweepStaleRuns();
  const runWhere = buildPipelineWhere(filter);

  const rows = await prisma.validationRun.findMany({
    where: {
      targetKind: "generated",
      ...(Object.keys(runWhere).length > 0 ? { run: runWhere } : {}),
    },
    select: {
      verdict: true,
      costs: true,
      stepErrors: true,
    },
  });

  const byVerdict: Record<"pass" | "warn" | "fail" | "none", number> = {
    pass: 0,
    warn: 0,
    fail: 0,
    none: 0,
  };
  const subStepAcc = new Map<string, StepAccumulator>();
  const errAcc = new Map<string, StepErrorAggregate>();
  let totalCost = 0;

  for (const row of rows) {
    if (row.verdict === "pass" || row.verdict === "warn" || row.verdict === "fail") {
      byVerdict[row.verdict] += 1;
    } else {
      byVerdict.none += 1;
    }

    const vMap = normalizeStepCostsMap(row.costs, VALIDATION_COST_STEPS);
    for (const [subStep, entry] of Object.entries(vMap)) {
      if (!entry) continue;
      accumulateStepEntry(subStepAcc, subStep, entry);
      totalCost += entry.cost;
    }

    for (const ve of normalizeValidationStepErrors(row.stepErrors)) {
      const key = `validation:${ve.subStep}`;
      const agg = errAcc.get(key) ?? { source: "validation", step: ve.subStep, total: 0, fatal: 0, nonFatal: 0 };
      agg.total += 1;
      if (ve.fatal) agg.fatal += 1;
      else agg.nonFatal += 1;
      errAcc.set(key, agg);
    }
  }

  return {
    totalValidations: rows.length,
    byVerdict,
    totalCost,
    bySubStep: finalizeStepAggregates(subStepAcc),
    errors: [...errAcc.values()].sort((a, b) => b.total - a.total),
  };
}

export async function getAngleWinRateStats(filter: AnalyticsFilter = {}): Promise<AngleWinRateItem[]> {
  await maybeSweepStaleRuns();
  const runWhere = buildPipelineWhere(filter);

  const grouped = await prisma.draftJudge.groupBy({
    by: ["winnerAngleId"],
    where: {
      winnerAngleId: { not: null },
      ...(Object.keys(runWhere).length > 0 ? { generatedPost: { run: runWhere } } : {}),
    },
    _count: { _all: true },
  });

  const total = grouped.reduce((sum, g) => sum + g._count._all, 0);
  return grouped
    .filter((g): g is typeof g & { winnerAngleId: string } => typeof g.winnerAngleId === "string")
    .map((g) => ({
      angleId: g.winnerAngleId,
      wins: g._count._all,
      winRate: total > 0 ? g._count._all / total : 0,
    }))
    .sort((a, b) => b.wins - a.wins);
}

export async function getChunkStockStats(): Promise<ChunkStockItem[]> {
  const [byType, humanFinals, available] = await Promise.all([
    prisma.chunk.groupBy({
      by: ["type"],
      _count: { _all: true },
      _avg: { depletion: true },
    }),
    prisma.chunk.groupBy({
      by: ["type"],
      where: { isHumanFinal: true },
      _count: { _all: true },
    }),
    prisma.chunk.groupBy({
      by: ["type"],
      where: { depletion: { lte: 0.7 } },
      _count: { _all: true },
    }),
  ]);

  const humanMap = new Map(humanFinals.map((r) => [r.type, r._count._all]));
  const availMap = new Map(available.map((r) => [r.type, r._count._all]));

  return byType.map((row) => ({
    type: row.type,
    total: row._count._all,
    humanFinalCount: humanMap.get(row.type) ?? 0,
    avgDepletion: Number((row._avg.depletion ?? 0).toFixed(4)),
    availableCount: availMap.get(row.type) ?? 0,
  }));
}
