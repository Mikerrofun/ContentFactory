// Серверные запросы чтения статистики: дашборд (3 режима), сравнение промптов, реестр прогонов и предпросмотр.
import { prisma } from "@/db/prisma";
import { Prisma, type PostType, type RunSource } from "@/generated/prisma/client";
import {
  DEPLETION_COST_STEPS,
  mergePipelineAndValidationCosts,
  normalizeStepCostsMap,
  PIPELINE_COST_STEPS,
  roundUsd,
  sumStepCostBreakdown,
  VALIDATION_COST_STEPS,
} from "@/shared/lib/costs";
import { normalizeStepErrors } from "@/shared/lib/step-errors";
import type { ErrorCode } from "@/shared/lib/error-codes";
import { maybeSweepStaleRuns } from "@/features/pipeline/lib/zombie-guard";
import {
  RECENT_ERRORS_LIMIT,
  RUNS_PAGE_DEFAULT_LIMIT,
  RUNS_PAGE_MAX_LIMIT,
  STATS_SYNC_GLOBAL_ID,
} from "../config/statistics.config";
import { mergeDetailedRollups, mergeSummaryRollups } from "../lib/rollup-merger";
import { parseUtcDateKey, toUtcDateKey } from "../lib/markers";
import type {
  PromptDiffFileItem,
  RecentErrorItem,
  StatsDashboardPayload,
  StatsDashboardQuery,
  StatsMode,
  StatsPeriod,
  StatsPromptComparePayload,
  StatsRunListItem,
  StatsRunPreviewPayload,
  StatsRunsPagePayload,
  StatsRunsQuery,
} from "../types/statistics.types";
import { buildInventorySnapshot, fetchRevisionMarkers } from "./snapshots";
import { readActiveRunsBySource } from "./sync";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

interface ResolvedDateRange {
  fromDate: Date | null;
  toDate: Date | null;
  fromKey: string | null;
  toKey: string | null;
  periodLabel: string;
}

export function resolveDateRange(
  period: StatsPeriod,
  rawFrom?: string,
  rawTo?: string,
): ResolvedDateRange {
  const now = new Date();
  const todayKey = toUtcDateKey(now);
  const todayDate = parseUtcDateKey(todayKey);

  if (period === "all") {
    return { fromDate: null, toDate: null, fromKey: null, toKey: null, periodLabel: "Всё время" };
  }

  if (period === "custom") {
    const validRe = /^\d{4}-\d{2}-\d{2}$/;
    const fromKey = rawFrom && validRe.test(rawFrom) ? rawFrom : null;
    const toKey = rawTo && validRe.test(rawTo) ? rawTo : null;
    const fromDate = fromKey ? parseUtcDateKey(fromKey) : null;
    const toDate = toKey ? parseUtcDateKey(toKey) : null;
    const label =
      fromKey && toKey
        ? `${fromKey} — ${toKey}`
        : fromKey
          ? `с ${fromKey}`
          : toKey
            ? `до ${toKey}`
            : "Произвольный период";
    return { fromDate, toDate, fromKey, toKey, periodLabel: label };
  }

  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
  const fromDate = new Date(todayDate.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const fromKey = toUtcDateKey(fromDate);
  const periodLabel = period === "7d" ? "7 дней" : period === "30d" ? "30 дней" : "90 дней";
  return { fromDate, toDate: todayDate, fromKey, toKey: todayKey, periodLabel };
}

function resolveSourcesForMode(mode: StatsMode, includeCalibration?: boolean): RunSource[] | null {
  if (mode === "cron") return ["cron"];
  if (mode === "dev") return includeCalibration ? ["dev", "calibration"] : ["dev"];
  return null; // summary — все 3 контура
}

async function fetchRecentErrors(params: {
  sources: RunSource[] | null;
  fromDate: Date | null;
  toDate: Date | null;
  pillar?: PostType | "all";
  profile?: string | "all";
}): Promise<RecentErrorItem[]> {
  const where: Prisma.PipelineRunWhereInput = {
    status: { in: ["generated", "failed"] },
  };
  if (params.sources) where.source = { in: params.sources };
  if (params.pillar && params.pillar !== "all") where.type = params.pillar;
  if (params.profile && params.profile !== "all") {
    where.modelProfile = params.profile === "unknown" ? null : params.profile;
  }
  if (params.fromDate || params.toDate) {
    where.createdAt = {
      ...(params.fromDate ? { gte: params.fromDate } : {}),
      ...(params.toDate ? { lt: new Date(params.toDate.getTime() + 24 * 60 * 60 * 1000) } : {}),
    };
  }

  const runsWithErrors = await prisma.pipelineRun.findMany({
    where: {
      ...where,
      OR: [
        { stepErrors: { not: Prisma.DbNull } },
        { validations: { some: { targetKind: "generated", stepErrors: { not: Prisma.DbNull } } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: {
      id: true,
      source: true,
      createdAt: true,
      stepErrors: true,
      validations: {
        where: { targetKind: "generated" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { stepErrors: true },
      },
    },
  });

  const collected: RecentErrorItem[] = [];
  for (const run of runsWithErrors) {
    const fallbackAt = run.createdAt.toISOString();
    for (const err of normalizeStepErrors(run.stepErrors)) {
      collected.push({
        runId: run.id,
        source: run.source,
        stream: "pipeline",
        step: err.step,
        code: err.code,
        message: err.message,
        fatal: err.fatal,
        model: err.model ?? null,
        at: err.at || fallbackAt,
      });
    }
    for (const err of normalizeStepErrors(run.validations[0]?.stepErrors)) {
      collected.push({
        runId: run.id,
        source: run.source,
        stream: "validation",
        step: err.step,
        code: err.code,
        message: err.message,
        fatal: err.fatal,
        model: err.model ?? null,
        at: err.at || fallbackAt,
      });
    }
  }

  return collected.sort((a, b) => b.at.localeCompare(a.at)).slice(0, RECENT_ERRORS_LIMIT);
}

export async function getStatsDashboard(query: StatsDashboardQuery): Promise<StatsDashboardPayload> {
  const range = resolveDateRange(query.period, query.from, query.to);
  const sources = resolveSourcesForMode(query.mode, query.includeCalibration);

  const rollupWhere: Prisma.StatsDailyRollupWhereInput = {};
  if (sources) rollupWhere.source = { in: sources };
  if (range.fromDate || range.toDate) {
    rollupWhere.bucketDate = {
      ...(range.fromDate ? { gte: range.fromDate } : {}),
      ...(range.toDate ? { lte: range.toDate } : {}),
    };
  }
  if (query.mode !== "summary") {
    if (query.pillar && query.pillar !== "all") rollupWhere.pillar = query.pillar;
    if (query.profile && query.profile !== "all") rollupWhere.modelProfile = query.profile;
  }

  const [rows, syncState, activeRunsBySource, recentErrors, inventory, revisionMarkers] =
    await Promise.all([
      prisma.statsDailyRollup.findMany({
        where: rollupWhere,
        orderBy: { bucketDate: "asc" },
      }),
      prisma.statsSyncState.findUnique({
        where: { id: STATS_SYNC_GLOBAL_ID },
      }),
      readActiveRunsBySource(),
      query.mode === "summary"
        ? Promise.resolve<RecentErrorItem[]>([])
        : fetchRecentErrors({
            sources,
            fromDate: range.fromDate,
            toDate: range.toDate,
            pillar: query.pillar,
            profile: query.profile,
          }),
      buildInventorySnapshot(),
      fetchRevisionMarkers(range.fromDate, range.toDate),
    ]);

  const isEmpty = rows.length === 0;
  const basePayload = {
    mode: query.mode,
    period: query.period,
    periodLabel: range.periodLabel,
    fromDate: range.fromKey,
    toDate: range.toKey,
    syncToken: syncState?.syncToken ?? "empty",
    lastSyncedAt: syncState?.lastSyncedAt ? syncState.lastSyncedAt.toISOString() : null,
    activeRunsBySource,
    isEmpty,
    revisionMarkers,
    inventory,
  };

  if (query.mode === "summary") {
    return {
      ...basePayload,
      summary: mergeSummaryRollups(rows, query.period),
      economics: null,
      reliability: null,
      modelRadar: null,
      quality: null,
    };
  }

  const detailed = mergeDetailedRollups(rows, query.period, recentErrors);
  return {
    ...basePayload,
    summary: null,
    economics: detailed.economics,
    reliability: detailed.reliability,
    modelRadar: detailed.modelRadar,
    quality: detailed.quality,
  };
}

function parseSnapshotRegistry(raw: unknown, key: "generation" | "validation"): Record<string, string> {
  if (!isRecord(raw) || !isRecord(raw[key])) return {};
  const out: Record<string, string> = {};
  for (const [name, val] of Object.entries(raw[key] as Record<string, unknown>)) {
    if (typeof val === "string") out[name] = val;
    else if (typeof val === "number") out[name] = String(val);
  }
  return out;
}

export async function getPromptConfigComparison(
  hashA: string,
  hashB: string,
): Promise<StatsPromptComparePayload> {
  const [runA, runB] = await Promise.all([
    prisma.pipelineRun.findFirst({
      where: { promptConfigHash: hashA },
      orderBy: { createdAt: "desc" },
      select: { id: true, promptSnapshot: true },
    }),
    prisma.pipelineRun.findFirst({
      where: { promptConfigHash: hashB },
      orderBy: { createdAt: "desc" },
      select: { id: true, promptSnapshot: true },
    }),
  ]);

  const registries: ReadonlyArray<"generation" | "validation"> = ["generation", "validation"];
  const diffs: Array<{
    registry: "generation" | "validation";
    name: string;
    versionA: string | null;
    versionB: string | null;
  }> = [];
  let unchangedCount = 0;

  for (const registry of registries) {
    const mapA = parseSnapshotRegistry(runA?.promptSnapshot, registry);
    const mapB = parseSnapshotRegistry(runB?.promptSnapshot, registry);
    const names = [...new Set([...Object.keys(mapA), ...Object.keys(mapB)])].sort();
    for (const name of names) {
      const vA = mapA[name] ?? null;
      const vB = mapB[name] ?? null;
      if (vA === vB) unchangedCount += 1;
      else diffs.push({ registry, name, versionA: vA, versionB: vB });
    }
  }

  const changedFiles: PromptDiffFileItem[] = await Promise.all(
    diffs.map(async (item) => {
      const numA = item.versionA ? Number.parseInt(item.versionA, 10) : NaN;
      const numB = item.versionB ? Number.parseInt(item.versionB, 10) : NaN;
      const minV = Number.isFinite(numA) && Number.isFinite(numB) ? Math.min(numA, numB) : null;
      const maxV = Number.isFinite(numA) && Number.isFinite(numB) ? Math.max(numA, numB) : null;

      const revisions = await prisma.promptRevision.findMany({
        where: {
          registry: item.registry,
          name: item.name,
          ...(minV !== null && maxV !== null ? { version: { gt: minV, lte: maxV } } : {}),
        },
        orderBy: { version: "asc" },
        take: 10,
        select: {
          version: true,
          baseVersion: true,
          changeSource: true,
          comment: true,
          diffFromPrev: true,
          createdAt: true,
        },
      });

      return {
        registry: item.registry,
        name: item.name,
        versionA: item.versionA,
        versionB: item.versionB,
        revisions: revisions.map((r) => ({
          version: r.version,
          baseVersion: r.baseVersion,
          changeSource: r.changeSource,
          comment: r.comment,
          diffFromPrev: r.diffFromPrev,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    }),
  );

  return {
    hashA,
    hashB,
    sampleRunIdA: runA?.id ?? null,
    sampleRunIdB: runB?.id ?? null,
    changedFiles,
    unchangedCount,
  };
}

export async function listStatisticsRuns(query: StatsRunsQuery): Promise<StatsRunsPagePayload> {
  const range = resolveDateRange(query.period, query.from, query.to);
  const sources = resolveSourcesForMode(query.mode, query.includeCalibration);
  const page = Math.max(1, Math.round(query.page ?? 1));
  const limit = Math.min(
    RUNS_PAGE_MAX_LIMIT,
    Math.max(1, Math.round(query.limit ?? RUNS_PAGE_DEFAULT_LIMIT)),
  );

  const andFilters: Prisma.PipelineRunWhereInput[] = [];
  if (sources) andFilters.push({ source: { in: sources } });
  if (query.pillar && query.pillar !== "all") andFilters.push({ type: query.pillar });
  if (query.profile && query.profile !== "all") {
    andFilters.push({ modelProfile: query.profile === "unknown" ? null : query.profile });
  }
  if (query.status && query.status !== "all") andFilters.push({ status: query.status });
  if (query.promptConfigHash && query.promptConfigHash.trim()) {
    const h = query.promptConfigHash.trim();
    andFilters.push({ promptConfigHash: h === "unknown" ? null : h });
  }
  if (range.fromDate || range.toDate) {
    andFilters.push({
      createdAt: {
        ...(range.fromDate ? { gte: range.fromDate } : {}),
        ...(range.toDate ? { lt: new Date(range.toDate.getTime() + 24 * 60 * 60 * 1000) } : {}),
      },
    });
  }
  if (query.search && query.search.trim()) {
    const term = query.search.trim();
    andFilters.push({
      OR: [
        { id: { contains: term, mode: "insensitive" } },
        { finalTitle: { contains: term, mode: "insensitive" } },
        { topic: { contains: term, mode: "insensitive" } },
        { anchorId: { contains: term, mode: "insensitive" } },
      ],
    });
  }
  if (query.errorCode && query.errorCode !== "all") {
    const needle = [{ code: query.errorCode }];
    andFilters.push({
      OR: [
        { stepErrors: { array_contains: needle } },
        {
          validations: {
            some: {
              targetKind: "generated",
              stepErrors: { array_contains: needle },
            },
          },
        },
      ],
    });
  }

  const where: Prisma.PipelineRunWhereInput = andFilters.length > 0 ? { AND: andFilters } : {};

  const [rows, total] = await Promise.all([
    prisma.pipelineRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        createdAt: true,
        source: true,
        modelProfile: true,
        type: true,
        anchorId: true,
        topic: true,
        finalTitle: true,
        finalBody: true,
        status: true,
        durationMs: true,
        costs: true,
        stepErrors: true,
        promptConfigHash: true,
        validations: {
          where: { targetKind: "generated" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { verdict: true, costs: true, stepErrors: true },
        },
        regenerations: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { status: true },
        },
        punctuations: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { status: true },
        },
        depletionRuns: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { costs: true },
        },
      },
    }),
    prisma.pipelineRun.count({ where }),
  ]);

  const items: StatsRunListItem[] = rows.map((r) => {
    const val = r.validations[0];
    const dep = r.depletionRuns[0];
    const pBreak = sumStepCostBreakdown(normalizeStepCostsMap(r.costs, PIPELINE_COST_STEPS));
    const vBreak = sumStepCostBreakdown(normalizeStepCostsMap(val?.costs, VALIDATION_COST_STEPS));
    const dBreak = sumStepCostBreakdown(normalizeStepCostsMap(dep?.costs, DEPLETION_COST_STEPS));
    const pErrCodes = [...new Set(normalizeStepErrors(r.stepErrors).map((e) => e.code))];
    const vErrCodes = [...new Set(normalizeStepErrors(val?.stepErrors).map((e) => e.code))];

    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      source: r.source,
      modelProfile: r.modelProfile,
      pillar: r.type,
      anchorId: r.anchorId,
      topic: r.topic,
      finalTitle: r.finalTitle,
      hasFinalBody: Boolean(r.finalBody && r.finalBody.trim().length > 0),
      status: r.status,
      durationMs: r.durationMs,
      totalCost: roundUsd(pBreak.cost + vBreak.cost + dBreak.cost),
      wastedCost: roundUsd(pBreak.wastedCost + vBreak.wastedCost + dBreak.wastedCost),
      verdict: val?.verdict ?? null,
      regenerationStatus: r.regenerations[0]?.status ?? null,
      punctuationStatus: r.punctuations[0]?.status ?? null,
      promptConfigHash: r.promptConfigHash,
      pipelineErrorCodes: pErrCodes as ErrorCode[],
      validationErrorCodes: vErrCodes as ErrorCode[],
    };
  });

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getRunPreview(runId: string): Promise<StatsRunPreviewPayload | null> {
  const row = await prisma.pipelineRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      createdAt: true,
      source: true,
      modelProfile: true,
      type: true,
      anchorId: true,
      topic: true,
      status: true,
      durationMs: true,
      promptConfigHash: true,
      finalTitle: true,
      finalBody: true,
      costs: true,
      stepErrors: true,
      validations: {
        where: { targetKind: "generated" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { verdict: true, costs: true, stepErrors: true },
      },
      depletionRuns: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { costs: true },
      },
    },
  });

  if (!row) return null;
  const val = row.validations[0];
  const dep = row.depletionRuns[0];
  const pBreak = sumStepCostBreakdown(normalizeStepCostsMap(row.costs, PIPELINE_COST_STEPS));
  const vBreak = sumStepCostBreakdown(normalizeStepCostsMap(val?.costs, VALIDATION_COST_STEPS));
  const dBreak = sumStepCostBreakdown(normalizeStepCostsMap(dep?.costs, DEPLETION_COST_STEPS));

  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    source: row.source,
    modelProfile: row.modelProfile,
    pillar: row.type,
    anchorId: row.anchorId,
    topic: row.topic,
    status: row.status,
    durationMs: row.durationMs,
    promptConfigHash: row.promptConfigHash,
    finalTitle: row.finalTitle,
    finalBody: row.finalBody,
    verdict: val?.verdict ?? null,
    totalCost: roundUsd(pBreak.cost + vBreak.cost + dBreak.cost),
    goodCost: roundUsd(pBreak.goodCost + vBreak.goodCost + dBreak.goodCost),
    wastedCost: roundUsd(pBreak.wastedCost + vBreak.wastedCost + dBreak.wastedCost),
    pipelineErrors: normalizeStepErrors(row.stepErrors).map((e) => ({
      step: e.step,
      code: e.code,
      message: e.message,
      fatal: e.fatal,
      model: e.model ?? null,
      at: e.at,
    })),
    validationErrors: normalizeStepErrors(val?.stepErrors).map((e) => ({
      step: e.step,
      code: e.code,
      message: e.message,
      fatal: e.fatal,
      model: e.model ?? null,
      at: e.at,
    })),
  };
}

// Унифицированный список прогонов для /api/runs (Dev Workbench), чтобы не дублировать модуль analytics.
export interface DevListPipelineRunsOptions {
  from?: Date;
  to?: Date;
  source?: RunSource;
  pillar?: PostType;
  modelProfile?: string;
  status?: "pending" | "retrieved" | "evaluated" | "generated" | "failed";
  limit?: number;
  offset?: number;
}

export async function listPipelineRuns(opts: DevListPipelineRunsOptions = {}) {
  await maybeSweepStaleRuns();
  const where: Prisma.PipelineRunWhereInput = {};
  if (opts.source) where.source = opts.source;
  if (opts.pillar) where.type = opts.pillar;
  if (opts.modelProfile) where.modelProfile = opts.modelProfile;
  if (opts.status) where.status = opts.status;
  if (opts.from || opts.to) {
    where.createdAt = {
      ...(opts.from ? { gte: opts.from } : {}),
      ...(opts.to ? { lte: opts.to } : {}),
    };
  }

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
        depletionRuns: {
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
      status: r.status,
      finalTitle: r.finalTitle ?? null,
      durationMs: r.durationMs ?? null,
      costs: mergePipelineAndValidationCosts(r.costs, r.validations[0]?.costs, r.depletionRuns[0]?.costs),
      createdAt: r.createdAt.toISOString(),
      anchor: r.anchorId ? (anchorById.get(r.anchorId) ?? null) : null,
    })),
  };
}
