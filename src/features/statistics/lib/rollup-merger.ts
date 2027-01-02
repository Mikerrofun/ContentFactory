// Чистый мерджер строк StatsDailyRollup в готовые срезы дашборда (без БД).
import { PIPELINE_COST_STEPS, roundUsd, VALIDATION_COST_STEPS } from "@/shared/lib/costs";
import { isValidErrorCode, type ErrorCode } from "@/shared/lib/error-codes";
import type { PostType, RunSource } from "@/generated/prisma/client";
import {
  CHECKER_LABELS,
  ERROR_STEP_LABELS,
  MAX_DAILY_TREND_POINTS,
  MODEL_PROFILE_LABELS,
  MONTHLY_CRON_TARGET_RUNS,
  PILLAR_ORDER,
  PIPELINE_STEP_LABELS,
  RUN_SOURCE_LABELS,
  VALIDATION_CHECKERS,
  VALIDATION_SUBSTEP_LABELS,
  WEEKLY_CRON_TARGET_RUNS,
  type ValidationCheckerId,
} from "../config/statistics.config";
import type {
  CheckerQualityItem,
  CheckerRollupBucket,
  ContourComparisonItem,
  DraftAngleHeadToHeadItem,
  DraftDimensionRollupBucket,
  DraftJudgeStageStats,
  DraftPairScoreItem,
  DraftScoreStatItem,
  ErrorCodeBreakdownItem,
  ErrorsRollupJson,
  ErrorStepMatrixItem,
  ErrorStreamSummary,
  HeadToHeadRollupBucket,
  ModelRadarRow,
  ModelRollupBucket,
  ModelsRollupJson,
  PillarVerdictItem,
  ProfileComparisonRow,
  PromptConfigRollupBucket,
  PromptConfigSummaryRow,
  QualityRollupJson,
  RecentErrorItem,
  StatsDailyRollupRow,
  StatsDraftJudgeData,
  StatsEconomicsData,
  StatsModelRadarData,
  StatsPeriod,
  StatsQualityData,
  StatsReliabilityData,
  StatsSummaryOverview,
  StepCostShareItem,
  StepRollupBucket,
  StepsRollupJson,
  TopIssueItem,
  TrendPointItem,
  VerdictsRollupBucket,
} from "../types/statistics.types";
import {
  formatShortDateLabel,
  percentile,
  roundNum,
  safeDiv,
  safePct,
  toUtcDateKey,
  toUtcWeekStartKey,
} from "./markers";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function emptyStepBucket(): StepRollupBucket {
  return {
    runs: 0,
    cost: 0,
    goodCost: 0,
    wastedCost: 0,
    attempts: 0,
    fallbacks: 0,
    durationSumMs: 0,
    durationCount: 0,
  };
}

function mergeStepBucket(acc: StepRollupBucket, raw: unknown): void {
  if (!isRecord(raw)) return;
  acc.runs += asNum(raw.runs);
  acc.cost = roundUsd(acc.cost + asNum(raw.cost));
  acc.goodCost = roundUsd(acc.goodCost + asNum(raw.goodCost));
  acc.wastedCost = roundUsd(acc.wastedCost + asNum(raw.wastedCost));
  acc.attempts += asNum(raw.attempts);
  acc.fallbacks += asNum(raw.fallbacks);
  acc.durationSumMs += asNum(raw.durationSumMs);
  acc.durationCount += asNum(raw.durationCount);
}

function emptyModelBucket(): ModelRollupBucket {
  return {
    calls: 0,
    cost: 0,
    goodCost: 0,
    wastedCost: 0,
    attempts: 0,
    fallbacks: 0,
    errorsTotal: 0,
    errorsFatal: 0,
    errorCodes: {},
    durationSumMs: 0,
    durationCount: 0,
  };
}

function mergeModelsMap(target: ModelsRollupJson, raw: unknown): void {
  if (!isRecord(raw)) return;
  for (const [model, rawBucket] of Object.entries(raw)) {
    if (!isRecord(rawBucket)) continue;
    const acc = target[model] ?? (target[model] = emptyModelBucket());
    acc.calls += asNum(rawBucket.calls);
    acc.cost = roundUsd(acc.cost + asNum(rawBucket.cost));
    acc.goodCost = roundUsd(acc.goodCost + asNum(rawBucket.goodCost));
    acc.wastedCost = roundUsd(acc.wastedCost + asNum(rawBucket.wastedCost));
    acc.attempts += asNum(rawBucket.attempts);
    acc.fallbacks += asNum(rawBucket.fallbacks);
    acc.errorsTotal += asNum(rawBucket.errorsTotal);
    acc.errorsFatal += asNum(rawBucket.errorsFatal);
    acc.durationSumMs += asNum(rawBucket.durationSumMs);
    acc.durationCount += asNum(rawBucket.durationCount);
    if (isRecord(rawBucket.errorCodes)) {
      for (const [code, cnt] of Object.entries(rawBucket.errorCodes)) {
        acc.errorCodes[code] = (acc.errorCodes[code] ?? 0) + asNum(cnt);
      }
    }
  }
}

function emptyErrorsJson(): ErrorsRollupJson {
  return { total: 0, fatal: 0, nonFatal: 0, byCode: {}, byStep: {} };
}

function mergeErrorsJson(target: ErrorsRollupJson, raw: unknown): void {
  if (!isRecord(raw)) return;
  target.total += asNum(raw.total);
  target.fatal += asNum(raw.fatal);
  target.nonFatal += asNum(raw.nonFatal);
  if (isRecord(raw.byCode)) {
    for (const [code, cnt] of Object.entries(raw.byCode)) {
      target.byCode[code] = (target.byCode[code] ?? 0) + asNum(cnt);
    }
  }
  if (isRecord(raw.byStep)) {
    for (const [step, rawStep] of Object.entries(raw.byStep)) {
      if (!isRecord(rawStep)) continue;
      const acc =
        target.byStep[step] ?? (target.byStep[step] = { total: 0, fatal: 0, nonFatal: 0, byCode: {} });
      acc.total += asNum(rawStep.total);
      acc.fatal += asNum(rawStep.fatal);
      acc.nonFatal += asNum(rawStep.nonFatal);
      if (isRecord(rawStep.byCode)) {
        for (const [code, cnt] of Object.entries(rawStep.byCode)) {
          acc.byCode[code] = (acc.byCode[code] ?? 0) + asNum(cnt);
        }
      }
    }
  }
}

function finalizeErrorStream(raw: ErrorsRollupJson): ErrorStreamSummary {
  // Считаем фатальные/нефатальные по каждому коду через агрегацию byStep (где хранятся byCode).
  // Приближённо распределяем fatal пропорционально, если шаг смешанный; точный счётчик total/byCode всегда точен.
  const codeTotals = Object.entries(raw.byCode)
    .filter(([code, cnt]) => isValidErrorCode(code) && cnt > 0)
    .sort((a, b) => b[1] - a[1]);

  // По шагам вычисляем точную долю fatal/nonFatal по каждому коду.
  const fatalByCode: Record<string, number> = {};
  const nonFatalByCode: Record<string, number> = {};
  for (const stepBucket of Object.values(raw.byStep)) {
    const stepTotal = stepBucket.total;
    if (stepTotal <= 0) continue;
    const fatalRatio = stepBucket.fatal / stepTotal;
    for (const [code, cnt] of Object.entries(stepBucket.byCode)) {
      if (!isValidErrorCode(code) || cnt <= 0) continue;
      const estFatal =
        stepBucket.fatal === stepTotal
          ? cnt
          : stepBucket.fatal === 0
            ? 0
            : Math.round(cnt * fatalRatio);
      fatalByCode[code] = (fatalByCode[code] ?? 0) + estFatal;
      nonFatalByCode[code] = (nonFatalByCode[code] ?? 0) + Math.max(0, cnt - estFatal);
    }
  }

  const byCode: ErrorCodeBreakdownItem[] = codeTotals.map(([code, count]) => ({
    code: code as ErrorCode,
    count,
    sharePct: safePct(count, raw.total, 1),
    fatal: fatalByCode[code] ?? 0,
    nonFatal: nonFatalByCode[code] ?? Math.max(0, count - (fatalByCode[code] ?? 0)),
  }));

  const byStep: ErrorStepMatrixItem[] = Object.entries(raw.byStep)
    .filter(([, b]) => b.total > 0)
    .map(([step, b]) => ({
      step,
      label: ERROR_STEP_LABELS[step] ?? step,
      total: b.total,
      fatal: b.fatal,
      nonFatal: b.nonFatal,
      topCodes: Object.entries(b.byCode)
        .filter(([code, cnt]) => isValidErrorCode(code) && cnt > 0)
        .sort((a, b2) => b2[1] - a[1])
        .slice(0, 4)
        .map(([code, count]) => ({ code: code as ErrorCode, count })),
    }))
    .sort((a, b) => b.total - a.total);

  return {
    total: raw.total,
    fatal: raw.fatal,
    nonFatal: raw.nonFatal,
    byCode,
    byStep,
  };
}

function finalizeModelRadarRows(map: ModelsRollupJson): ModelRadarRow[] {
  return Object.entries(map)
    .filter(([, b]) => b.calls > 0 || b.errorsTotal > 0)
    .map(([model, b]) => {
      const denom = Math.max(b.calls, b.errorsTotal, 1);
      const topErrorCodes = Object.entries(b.errorCodes)
        .filter(([code, cnt]) => isValidErrorCode(code) && cnt > 0)
        .sort((a, b2) => b2[1] - a[1])
        .slice(0, 3)
        .map(([code, count]) => ({ code: code as ErrorCode, count }));

      return {
        model,
        calls: b.calls,
        cost: roundUsd(b.cost),
        goodCost: roundUsd(b.goodCost),
        wastedCost: roundUsd(b.wastedCost),
        wastedSharePct: safePct(b.wastedCost, b.cost, 1),
        avgCostPerCall: b.calls > 0 ? roundUsd(b.cost / b.calls) : 0,
        avgAttempts: b.calls > 0 ? roundNum(b.attempts / b.calls, 2) : 0,
        fallbacks: b.fallbacks,
        fallbackRatePct: safePct(b.fallbacks, b.calls, 1),
        errorsTotal: b.errorsTotal,
        errorsFatal: b.errorsFatal,
        errorRatePct: safePct(b.errorsTotal, denom, 1),
        topErrorCodes,
        avgDurationMs: b.durationCount > 0 ? Math.round(b.durationSumMs / b.durationCount) : null,
      };
    })
    .sort((a, b) => b.cost - a.cost || b.calls - a.calls);
}

interface TrendAccumulator {
  goodCost: number;
  wastedCost: number;
  totalCost: number;
  runs: number;
  generatedRuns: number;
  failedRuns: number;
  durationSumMs: number;
  durationCount: number;
}

function buildTrend(
  rows: readonly StatsDailyRollupRow[],
  period: StatsPeriod,
): { trend: TrendPointItem[]; granularity: "day" | "week" } {
  const uniqueDays = new Set<string>();
  for (const row of rows) uniqueDays.add(toUtcDateKey(row.bucketDate));

  const useWeekly = (period === "90d" || period === "all") && uniqueDays.size > MAX_DAILY_TREND_POINTS;
  const map = new Map<string, TrendAccumulator>();

  for (const row of rows) {
    const dayKey = toUtcDateKey(row.bucketDate);
    const key = useWeekly ? toUtcWeekStartKey(dayKey) : dayKey;
    const acc = map.get(key) ?? {
      goodCost: 0,
      wastedCost: 0,
      totalCost: 0,
      runs: 0,
      generatedRuns: 0,
      failedRuns: 0,
      durationSumMs: 0,
      durationCount: 0,
    };
    acc.goodCost = roundUsd(acc.goodCost + row.goodCost);
    acc.wastedCost = roundUsd(acc.wastedCost + row.wastedCost);
    acc.totalCost = roundUsd(acc.totalCost + row.totalCost);
    acc.runs += row.totalRuns;
    acc.generatedRuns += row.generatedRuns;
    acc.failedRuns += row.failedRuns;
    acc.durationSumMs += Number(row.durationSumMs);
    acc.durationCount += row.durationCount;
    map.set(key, acc);
  }

  const sortedKeys = [...map.keys()].sort();
  const trend: TrendPointItem[] = sortedKeys.map((dateKey) => {
    const acc = map.get(dateKey)!;
    return {
      dateKey,
      label: useWeekly ? `нед. ${formatShortDateLabel(dateKey)}` : formatShortDateLabel(dateKey),
      goodCost: acc.goodCost,
      wastedCost: acc.wastedCost,
      totalCost: acc.totalCost,
      runs: acc.runs,
      generatedRuns: acc.generatedRuns,
      failedRuns: acc.failedRuns,
      avgDurationSec:
        acc.durationCount > 0 ? Math.round(acc.durationSumMs / acc.durationCount / 1000) : null,
    };
  });

  return { trend, granularity: useWeekly ? "week" : "day" };
}

// Байесовское сглаживание среднего балла (приор 1.0, вес 2) для честной сортировки на малых выборках:
// случайный 1/1 (2.00 б.) не обгоняет стабильный 8/10 (1.80 б.), при этом в UI показываются фактические цифры.
const SCORE_PRIOR_MEAN = 1.0;
const SCORE_PRIOR_WEIGHT = 2;
const LOW_SAMPLE_THRESHOLD = 3;

function bayesianScore(points: number, appearances: number): number {
  return (points + SCORE_PRIOR_MEAN * SCORE_PRIOR_WEIGHT) / (appearances + SCORE_PRIOR_WEIGHT);
}

function emptyDimensionBucket(): DraftDimensionRollupBucket {
  return {
    wins: 0,
    matches: 0,
    points: 0,
    appearances: 0,
    first: 0,
    second: 0,
    third: 0,
    valPass: 0,
    valWarn: 0,
    valFail: 0,
  };
}

function mergeDimensionMap(target: Map<string, DraftDimensionRollupBucket>, raw: unknown): void {
  if (!isRecord(raw)) return;
  for (const [k, v] of Object.entries(raw)) {
    if (!isRecord(v)) continue;
    const acc = target.get(k) ?? emptyDimensionBucket();
    acc.wins += asNum(v.wins);
    acc.matches += asNum(v.matches);
    acc.points += asNum(v.points);
    acc.appearances += asNum(v.appearances);
    acc.first += asNum(v.first);
    acc.second += asNum(v.second);
    acc.third += asNum(v.third);
    acc.valPass += asNum(v.valPass);
    acc.valWarn += asNum(v.valWarn);
    acc.valFail += asNum(v.valFail);
    target.set(k, acc);
  }
}

function mergeCountMap(target: Map<string, number>, raw: unknown): void {
  if (!isRecord(raw)) return;
  for (const [k, v] of Object.entries(raw)) {
    const n = asNum(v);
    if (n > 0) target.set(k, (target.get(k) ?? 0) + n);
  }
}

function buildValidationSummary(v: DraftDimensionRollupBucket) {
  const total = v.valPass + v.valWarn + v.valFail;
  return {
    pass: v.valPass,
    warn: v.valWarn,
    fail: v.valFail,
    total,
    passPct: total > 0 ? safePct(v.valPass, total, 1) : null,
  };
}

function finalizeScoreList(
  map: Map<string, DraftDimensionRollupBucket>,
  instructions?: Map<string, string>,
): DraftScoreStatItem[] {
  return [...map.entries()]
    .filter(([, v]) => v.appearances > 0 || v.matches > 0)
    .map(([key, v]) => ({
      key,
      ...(instructions?.get(key) ? { instruction: instructions.get(key) } : {}),
      wins: v.wins,
      matches: v.matches,
      winRatePct: safePct(v.wins, v.matches, 1),
      points: v.points,
      appearances: v.appearances,
      avgPoints: v.appearances > 0 ? roundNum(v.points / v.appearances, 2) : 0,
      scorePct: v.appearances > 0 ? safePct(v.points, v.appearances * 2, 1) : 0,
      first: v.first,
      second: v.second,
      third: v.third,
      zeroPct: v.appearances > 0 ? safePct(v.third, v.appearances, 1) : 0,
      lowSample: v.appearances < LOW_SAMPLE_THRESHOLD,
      validation: buildValidationSummary(v),
    }))
    .sort(
      (a, b) =>
        bayesianScore(b.points, b.appearances) - bayesianScore(a.points, a.appearances) ||
        b.winRatePct - a.winRatePct ||
        b.appearances - a.appearances ||
        a.key.localeCompare(b.key),
    );
}

function finalizePairScoreList(map: Map<string, DraftDimensionRollupBucket>): DraftPairScoreItem[] {
  return [...map.entries()]
    .filter(([, v]) => v.appearances > 0 || v.matches > 0)
    .map(([rawKey, v]) => {
      const idx = rawKey.lastIndexOf("::");
      const primary = idx > 0 ? rawKey.slice(0, idx) : rawKey;
      const secondary = idx > 0 ? rawKey.slice(idx + 2) : "";
      return {
        primary,
        secondary,
        wins: v.wins,
        matches: v.matches,
        winRatePct: safePct(v.wins, v.matches, 1),
        points: v.points,
        appearances: v.appearances,
        avgPoints: v.appearances > 0 ? roundNum(v.points / v.appearances, 2) : 0,
        scorePct: v.appearances > 0 ? safePct(v.points, v.appearances * 2, 1) : 0,
        first: v.first,
        second: v.second,
        third: v.third,
        zeroPct: v.appearances > 0 ? safePct(v.third, v.appearances, 1) : 0,
        lowSample: v.appearances < LOW_SAMPLE_THRESHOLD,
        validation: buildValidationSummary(v),
      };
    })
    .sort(
      (a, b) =>
        bayesianScore(b.points, b.appearances) - bayesianScore(a.points, a.appearances) ||
        b.winRatePct - a.winRatePct ||
        b.appearances - a.appearances ||
        a.primary.localeCompare(b.primary) ||
        a.secondary.localeCompare(b.secondary),
    );
}

function finalizeCountList(map: Map<string, number>): Array<{ key: string; wins: number }> {
  return [...map.entries()]
    .filter(([, wins]) => wins > 0)
    .map(([key, wins]) => ({ key, wins }))
    .sort((a, b) => b.wins - a.wins || a.key.localeCompare(b.key));
}

interface DraftJudgeAccumulator {
  totalJudges: number;
  tiebreakerCount: number;
  pairwiseMatches: number;
  leftWins: number;
  rightWins: number;
  longerWins: number;
  shorterWins: number;
  tiebreakerPos1Wins: number;
  tiebreakerPos2Wins: number;
  tiebreakerPos3Wins: number;
  angleInstructions: Map<string, string>;
  angles: Map<string, DraftDimensionRollupBucket>;
  temperatures: Map<string, DraftDimensionRollupBucket>;
  models: Map<string, DraftDimensionRollupBucket>;
  angleByTemperature: Map<string, DraftDimensionRollupBucket>;
  modelByTemperature: Map<string, DraftDimensionRollupBucket>;
  modelByAngle: Map<string, DraftDimensionRollupBucket>;
  headToHeadAngles: Map<string, HeadToHeadRollupBucket>;
  tiebreakerAngles: Map<string, number>;
  tiebreakerTemperatures: Map<string, number>;
  tiebreakerModels: Map<string, number>;
}

function createDraftJudgeAcc(): DraftJudgeAccumulator {
  return {
    totalJudges: 0,
    tiebreakerCount: 0,
    pairwiseMatches: 0,
    leftWins: 0,
    rightWins: 0,
    longerWins: 0,
    shorterWins: 0,
    tiebreakerPos1Wins: 0,
    tiebreakerPos2Wins: 0,
    tiebreakerPos3Wins: 0,
    angleInstructions: new Map(),
    angles: new Map(),
    temperatures: new Map(),
    models: new Map(),
    angleByTemperature: new Map(),
    modelByTemperature: new Map(),
    modelByAngle: new Map(),
    headToHeadAngles: new Map(),
    tiebreakerAngles: new Map(),
    tiebreakerTemperatures: new Map(),
    tiebreakerModels: new Map(),
  };
}

function mergeDraftJudgeRaw(acc: DraftJudgeAccumulator, dj: Record<string, unknown>): void {
  acc.totalJudges += asNum(dj.totalJudges);
  acc.tiebreakerCount += asNum(dj.tiebreakerCount);
  acc.pairwiseMatches += asNum(dj.pairwiseMatches);
  acc.leftWins += asNum(dj.leftWins);
  acc.rightWins += asNum(dj.rightWins);
  acc.longerWins += asNum(dj.longerWins);
  acc.shorterWins += asNum(dj.shorterWins);
  acc.tiebreakerPos1Wins += asNum(dj.tiebreakerPos1Wins);
  acc.tiebreakerPos2Wins += asNum(dj.tiebreakerPos2Wins);
  acc.tiebreakerPos3Wins += asNum(dj.tiebreakerPos3Wins);

  if (isRecord(dj.angleInstructions)) {
    for (const [k, v] of Object.entries(dj.angleInstructions)) {
      if (typeof v === "string" && v.trim() && !acc.angleInstructions.has(k)) {
        acc.angleInstructions.set(k, v.trim());
      }
    }
  }

  mergeDimensionMap(acc.angles, dj.angles);
  mergeDimensionMap(acc.temperatures, dj.temperatures);
  mergeDimensionMap(acc.models, dj.models);
  mergeDimensionMap(acc.angleByTemperature, dj.angleByTemperature);
  mergeDimensionMap(acc.modelByTemperature, dj.modelByTemperature);
  mergeDimensionMap(acc.modelByAngle, dj.modelByAngle);

  if (isRecord(dj.headToHeadAngles)) {
    for (const [pairKey, rawPair] of Object.entries(dj.headToHeadAngles)) {
      if (!isRecord(rawPair)) continue;
      const pairAcc = acc.headToHeadAngles.get(pairKey) ?? { winsA: 0, matches: 0 };
      pairAcc.winsA += asNum(rawPair.winsA);
      pairAcc.matches += asNum(rawPair.matches);
      acc.headToHeadAngles.set(pairKey, pairAcc);
    }
  }

  mergeCountMap(acc.tiebreakerAngles, dj.tiebreakerAngles);
  mergeCountMap(acc.tiebreakerTemperatures, dj.tiebreakerTemperatures);
  mergeCountMap(acc.tiebreakerModels, dj.tiebreakerModels);
}

function finalizeDraftJudgeStats(acc: DraftJudgeAccumulator): DraftJudgeStageStats {
  const positionTotal = acc.leftWins + acc.rightWins;
  const lengthTotal = acc.longerWins + acc.shorterWins;
  const tiebreakerPosTotal =
    acc.tiebreakerPos1Wins + acc.tiebreakerPos2Wins + acc.tiebreakerPos3Wins;

  const headToHeadAngles: DraftAngleHeadToHeadItem[] = [...acc.headToHeadAngles.entries()]
    .filter(([, v]) => v.matches > 0)
    .map(([pairKey, v]) => {
      const idx = pairKey.indexOf("::");
      const angleA = idx > 0 ? pairKey.slice(0, idx) : pairKey;
      const angleB = idx > 0 ? pairKey.slice(idx + 2) : "";
      return {
        angleA,
        angleB,
        winsA: v.winsA,
        winsB: Math.max(0, v.matches - v.winsA),
        matches: v.matches,
        winRateAPct: safePct(v.winsA, v.matches, 1),
      };
    })
    .sort((a, b) => b.matches - a.matches || a.angleA.localeCompare(b.angleA));

  return {
    totalJudges: acc.totalJudges,
    tiebreakerCount: acc.tiebreakerCount,
    cycleRatePct: safePct(acc.tiebreakerCount, acc.totalJudges, 1),
    pairwiseMatches: acc.pairwiseMatches,
    bias: {
      leftWins: acc.leftWins,
      rightWins: acc.rightWins,
      leftWinPct: positionTotal > 0 ? safePct(acc.leftWins, positionTotal, 1) : null,
      longerWins: acc.longerWins,
      shorterWins: acc.shorterWins,
      longerWinPct: lengthTotal > 0 ? safePct(acc.longerWins, lengthTotal, 1) : null,
      tiebreakerPos1Wins: acc.tiebreakerPos1Wins,
      tiebreakerPos2Wins: acc.tiebreakerPos2Wins,
      tiebreakerPos3Wins: acc.tiebreakerPos3Wins,
      tiebreakerPosTotal,
    },
    byAngle: finalizeScoreList(acc.angles, acc.angleInstructions),
    byTemperature: finalizeScoreList(acc.temperatures),
    byModel: finalizeScoreList(acc.models),
    angleByTemperature: finalizePairScoreList(acc.angleByTemperature),
    modelByTemperature: finalizePairScoreList(acc.modelByTemperature),
    modelByAngle: finalizePairScoreList(acc.modelByAngle),
    headToHeadAngles,
    tiebreaker: {
      byAngle: finalizeCountList(acc.tiebreakerAngles),
      byTemperature: finalizeCountList(acc.tiebreakerTemperatures),
      byModel: finalizeCountList(acc.tiebreakerModels),
    },
  };
}

export interface MergedDetailedStats {
  economics: StatsEconomicsData;
  reliability: StatsReliabilityData;
  modelRadar: StatsModelRadarData;
  quality: StatsQualityData;
}

export function mergeDetailedRollups(
  rows: readonly StatsDailyRollupRow[],
  period: StatsPeriod,
  recentErrors: RecentErrorItem[] = [],
): MergedDetailedStats {
  let totalRuns = 0;
  let generatedRuns = 0;
  let failedRuns = 0;
  let zombieRuns = 0;
  let totalCost = 0;
  let goodCost = 0;
  let wastedCost = 0;
  let failedRunCost = 0;
  let retryWasteCost = 0;
  let reworkCost = 0;
  let durationSumMs = 0;
  let durationCount = 0;
  const durationsMs: number[] = [];

  const pipelineStepsMap = new Map<string, StepRollupBucket>();
  const validationSubStepsMap = new Map<string, StepRollupBucket>();
  const allModels: ModelsRollupJson = {};
  const modelsByProfile = new Map<string, ModelsRollupJson>();

  const pipelineErrors = emptyErrorsJson();
  const validationErrors = emptyErrorsJson();

  const verdicts: VerdictsRollupBucket = { pass: 0, warn: 0, fail: 0, none: 0 };
  const verdictsByPillar = new Map<PostType, VerdictsRollupBucket>();
  for (const p of PILLAR_ORDER) verdictsByPillar.set(p, { pass: 0, warn: 0, fail: 0, none: 0 });

  const checkers = {} as Record<ValidationCheckerId, CheckerRollupBucket>;
  for (const id of VALIDATION_CHECKERS) {
    checkers[id] = { scoreSum: 0, scoreCount: 0, issuesTotal: 0, agreedByBothCount: 0, droppedQuotesSum: 0 };
  }

  const synth = { runs: 0, degradedCount: 0, inputIssuesSum: 0, finalIssuesSum: 0 };
  const topIssuesMap: Record<string, number> = {};
  const evalAcc = {
    count: 0,
    errorCount: 0,
    scoredCount: 0,
    coherenceSum: 0,
    coverageSum: 0,
    legibilitySum: 0,
    noiseSum: 0,
    compositeSum: 0,
  };
  const bundleAcc = { count: 0, truncatedCount: 0 };
  const djAccAll = createDraftJudgeAcc();
  const djAccByProfile = new Map<string, DraftJudgeAccumulator>();
  const regenAcc = {
    done: 0,
    skipped: 0,
    failed: 0,
    surgical: 0,
    deep: 0,
    usedFullBundle: 0,
    antiDeltaSum: 0,
    antiDeltaCount: 0,
    editRatioSum: 0,
    editRatioCount: 0,
  };
  const punctAcc = {
    done: 0,
    clean: 0,
    failed: 0,
    errorCountSum: 0,
    scoreSum: 0,
    scoreCount: 0,
    durationSumMs: 0,
    durationCount: 0,
  };

  interface ProfileAcc {
    runs: number;
    generatedRuns: number;
    totalCost: number;
    wastedCost: number;
    failedRunCost: number;
    durationSumMs: number;
    durationCount: number;
    pass: number;
    scoredVerdicts: number;
  }
  const profileMap = new Map<string, ProfileAcc>();
  const promptConfigs = new Map<string, PromptConfigRollupBucket>();

  for (const row of rows) {
    totalRuns += row.totalRuns;
    generatedRuns += row.generatedRuns;
    failedRuns += row.failedRuns;
    zombieRuns += row.zombieRuns;
    totalCost = roundUsd(totalCost + row.totalCost);
    goodCost = roundUsd(goodCost + row.goodCost);
    wastedCost = roundUsd(wastedCost + row.wastedCost);
    failedRunCost = roundUsd(failedRunCost + row.failedRunCost);
    retryWasteCost = roundUsd(retryWasteCost + row.retryWasteCost);
    reworkCost = roundUsd(reworkCost + row.reworkCost);
    durationSumMs += Number(row.durationSumMs);
    durationCount += row.durationCount;

    if (Array.isArray(row.durationsMs)) {
      for (const d of row.durationsMs) {
        if (typeof d === "number" && Number.isFinite(d) && d >= 0) durationsMs.push(d);
      }
    }

    // Steps
    const stepsRaw = isRecord(row.stepsJson) ? (row.stepsJson as Partial<StepsRollupJson>) : {};
    if (isRecord(stepsRaw.pipeline)) {
      for (const [step, rawBucket] of Object.entries(stepsRaw.pipeline)) {
        const acc = pipelineStepsMap.get(step) ?? emptyStepBucket();
        mergeStepBucket(acc, rawBucket);
        pipelineStepsMap.set(step, acc);
      }
    }
    if (isRecord(stepsRaw.validation)) {
      for (const [subStep, rawBucket] of Object.entries(stepsRaw.validation)) {
        const acc = validationSubStepsMap.get(subStep) ?? emptyStepBucket();
        mergeStepBucket(acc, rawBucket);
        validationSubStepsMap.set(subStep, acc);
      }
    }

    // Models (общие + сгруппированные по профилю для мгновенного свитчера на фронте)
    mergeModelsMap(allModels, row.modelsJson);
    const profModels = modelsByProfile.get(row.modelProfile) ?? {};
    mergeModelsMap(profModels, row.modelsJson);
    modelsByProfile.set(row.modelProfile, profModels);

    // Errors
    mergeErrorsJson(pipelineErrors, row.pipelineErrorsJson);
    mergeErrorsJson(validationErrors, row.validationErrorsJson);

    // Profile comparison accumulator
    const pAcc = profileMap.get(row.modelProfile) ?? {
      runs: 0,
      generatedRuns: 0,
      totalCost: 0,
      wastedCost: 0,
      failedRunCost: 0,
      durationSumMs: 0,
      durationCount: 0,
      pass: 0,
      scoredVerdicts: 0,
    };
    pAcc.runs += row.totalRuns;
    pAcc.generatedRuns += row.generatedRuns;
    pAcc.totalCost = roundUsd(pAcc.totalCost + row.totalCost);
    pAcc.wastedCost = roundUsd(pAcc.wastedCost + row.wastedCost);
    pAcc.failedRunCost = roundUsd(pAcc.failedRunCost + row.failedRunCost);
    pAcc.durationSumMs += Number(row.durationSumMs);
    pAcc.durationCount += row.durationCount;
    profileMap.set(row.modelProfile, pAcc);

    // Quality
    const qRaw = isRecord(row.qualityJson) ? (row.qualityJson as Partial<QualityRollupJson>) : {};
    if (isRecord(qRaw.verdicts)) {
      const vp = asNum(qRaw.verdicts.pass);
      const vw = asNum(qRaw.verdicts.warn);
      const vf = asNum(qRaw.verdicts.fail);
      const vn = asNum(qRaw.verdicts.none);
      verdicts.pass += vp;
      verdicts.warn += vw;
      verdicts.fail += vf;
      verdicts.none += vn;

      const pv = verdictsByPillar.get(row.pillar);
      if (pv) {
        pv.pass += vp;
        pv.warn += vw;
        pv.fail += vf;
        pv.none += vn;
      }
      pAcc.pass += vp;
      pAcc.scoredVerdicts += vp + vw + vf;
    }

    if (isRecord(qRaw.checkers)) {
      for (const id of VALIDATION_CHECKERS) {
        const ch = (qRaw.checkers as Record<string, unknown>)[id];
        if (!isRecord(ch)) continue;
        checkers[id].scoreSum += asNum(ch.scoreSum);
        checkers[id].scoreCount += asNum(ch.scoreCount);
        checkers[id].issuesTotal += asNum(ch.issuesTotal);
        checkers[id].agreedByBothCount += asNum(ch.agreedByBothCount);
        checkers[id].droppedQuotesSum += asNum(ch.droppedQuotesSum);
      }
    }

    if (isRecord(qRaw.synthesizer)) {
      synth.runs += asNum(qRaw.synthesizer.runs);
      synth.degradedCount += asNum(qRaw.synthesizer.degradedCount);
      synth.inputIssuesSum += asNum(qRaw.synthesizer.inputIssuesSum);
      synth.finalIssuesSum += asNum(qRaw.synthesizer.finalIssuesSum);
    }

    if (isRecord(qRaw.topIssues)) {
      for (const [code, cnt] of Object.entries(qRaw.topIssues)) {
        topIssuesMap[code] = (topIssuesMap[code] ?? 0) + asNum(cnt);
      }
    }

    if (isRecord(qRaw.eval)) {
      evalAcc.count += asNum(qRaw.eval.count);
      evalAcc.errorCount += asNum(qRaw.eval.errorCount);
      evalAcc.scoredCount += asNum(qRaw.eval.scoredCount);
      evalAcc.coherenceSum += asNum(qRaw.eval.coherenceSum);
      evalAcc.coverageSum += asNum(qRaw.eval.coverageSum);
      evalAcc.legibilitySum += asNum(qRaw.eval.legibilitySum);
      evalAcc.noiseSum += asNum(qRaw.eval.noiseSum);
      evalAcc.compositeSum += asNum(qRaw.eval.compositeSum);
    }

    if (isRecord(qRaw.bundle)) {
      bundleAcc.count += asNum(qRaw.bundle.count);
      bundleAcc.truncatedCount += asNum(qRaw.bundle.truncatedCount);
    }

    if (isRecord(qRaw.draftJudge) && asNum(qRaw.draftJudge.totalJudges) > 0) {
      mergeDraftJudgeRaw(djAccAll, qRaw.draftJudge);
      const profAcc = djAccByProfile.get(row.modelProfile) ?? createDraftJudgeAcc();
      mergeDraftJudgeRaw(profAcc, qRaw.draftJudge);
      djAccByProfile.set(row.modelProfile, profAcc);
    }

    if (isRecord(qRaw.regeneration)) {
      regenAcc.done += asNum(qRaw.regeneration.done);
      regenAcc.skipped += asNum(qRaw.regeneration.skipped);
      regenAcc.failed += asNum(qRaw.regeneration.failed);
      regenAcc.surgical += asNum(qRaw.regeneration.surgical);
      regenAcc.deep += asNum(qRaw.regeneration.deep);
      regenAcc.usedFullBundle += asNum(qRaw.regeneration.usedFullBundle);
      regenAcc.antiDeltaSum += asNum(qRaw.regeneration.antiDeltaSum);
      regenAcc.antiDeltaCount += asNum(qRaw.regeneration.antiDeltaCount);
      regenAcc.editRatioSum += asNum(qRaw.regeneration.editRatioSum);
      regenAcc.editRatioCount += asNum(qRaw.regeneration.editRatioCount);
    }

    if (isRecord(qRaw.punctuation)) {
      punctAcc.done += asNum(qRaw.punctuation.done);
      punctAcc.clean += asNum(qRaw.punctuation.clean);
      punctAcc.failed += asNum(qRaw.punctuation.failed);
      punctAcc.errorCountSum += asNum(qRaw.punctuation.errorCountSum);
      punctAcc.scoreSum += asNum(qRaw.punctuation.scoreSum);
      punctAcc.scoreCount += asNum(qRaw.punctuation.scoreCount);
      punctAcc.durationSumMs += asNum(qRaw.punctuation.durationSumMs);
      punctAcc.durationCount += asNum(qRaw.punctuation.durationCount);
    }

    // Prompt configs
    if (isRecord(row.promptConfigsJson)) {
      for (const [hash, rawCfg] of Object.entries(row.promptConfigsJson)) {
        if (!isRecord(rawCfg)) continue;
        const acc = promptConfigs.get(hash) ?? {
          runs: 0,
          generated: 0,
          failed: 0,
          totalCost: 0,
          goodCost: 0,
          wastedCost: 0,
          durationSumMs: 0,
          durationCount: 0,
          verdicts: { pass: 0, warn: 0, fail: 0, none: 0 },
          checkerScoreSum: 0,
          checkerScoreCount: 0,
          topIssues: {},
          firstRunAt: typeof rawCfg.firstRunAt === "string" ? rawCfg.firstRunAt : "",
          lastRunAt: typeof rawCfg.lastRunAt === "string" ? rawCfg.lastRunAt : "",
          sampleRunId: typeof rawCfg.sampleRunId === "string" ? rawCfg.sampleRunId : "",
        };
        acc.runs += asNum(rawCfg.runs);
        acc.generated += asNum(rawCfg.generated);
        acc.failed += asNum(rawCfg.failed);
        acc.totalCost = roundUsd(acc.totalCost + asNum(rawCfg.totalCost));
        acc.goodCost = roundUsd(acc.goodCost + asNum(rawCfg.goodCost));
        acc.wastedCost = roundUsd(acc.wastedCost + asNum(rawCfg.wastedCost));
        acc.durationSumMs += asNum(rawCfg.durationSumMs);
        acc.durationCount += asNum(rawCfg.durationCount);
        if (isRecord(rawCfg.verdicts)) {
          acc.verdicts.pass += asNum(rawCfg.verdicts.pass);
          acc.verdicts.warn += asNum(rawCfg.verdicts.warn);
          acc.verdicts.fail += asNum(rawCfg.verdicts.fail);
          acc.verdicts.none += asNum(rawCfg.verdicts.none);
        }
        acc.checkerScoreSum += asNum(rawCfg.checkerScoreSum);
        acc.checkerScoreCount += asNum(rawCfg.checkerScoreCount);
        if (isRecord(rawCfg.topIssues)) {
          for (const [code, cnt] of Object.entries(rawCfg.topIssues)) {
            acc.topIssues[code] = (acc.topIssues[code] ?? 0) + asNum(cnt);
          }
        }
        const firstRunAt = typeof rawCfg.firstRunAt === "string" ? rawCfg.firstRunAt : "";
        const lastRunAt = typeof rawCfg.lastRunAt === "string" ? rawCfg.lastRunAt : "";
        const sampleRunId = typeof rawCfg.sampleRunId === "string" ? rawCfg.sampleRunId : "";
        if (firstRunAt && (!acc.firstRunAt || firstRunAt < acc.firstRunAt)) acc.firstRunAt = firstRunAt;
        if (lastRunAt && (!acc.lastRunAt || lastRunAt >= acc.lastRunAt)) {
          acc.lastRunAt = lastRunAt;
          if (sampleRunId) acc.sampleRunId = sampleRunId;
        }
        promptConfigs.set(hash, acc);
      }
    }
  }

  durationsMs.sort((a, b) => a - b);

  // Собираем сводную строку validation из 7 подэтапов для 8-шаговой диаграммы долей бюджета.
  const validationTotalBucket = emptyStepBucket();
  let validationSubStepTotalCost = 0;
  for (const subStep of VALIDATION_COST_STEPS) {
    const b = validationSubStepsMap.get(subStep);
    if (!b) continue;
    validationSubStepTotalCost = roundUsd(validationSubStepTotalCost + b.cost);
    validationTotalBucket.cost = roundUsd(validationTotalBucket.cost + b.cost);
    validationTotalBucket.goodCost = roundUsd(validationTotalBucket.goodCost + b.goodCost);
    validationTotalBucket.wastedCost = roundUsd(validationTotalBucket.wastedCost + b.wastedCost);
    validationTotalBucket.attempts += b.attempts;
    validationTotalBucket.fallbacks += b.fallbacks;
    validationTotalBucket.durationSumMs += b.durationSumMs;
    validationTotalBucket.durationCount += b.durationCount;
    validationTotalBucket.runs = Math.max(validationTotalBucket.runs, b.runs);
  }

  const pipelineSteps: StepCostShareItem[] = [];
  const orderedMainSteps: Array<{ key: string; bucket: StepRollupBucket | undefined }> = [
    ...PIPELINE_COST_STEPS.slice(0, 4).map((s) => ({ key: s, bucket: pipelineStepsMap.get(s) })),
    { key: "validation", bucket: validationTotalBucket.runs > 0 ? validationTotalBucket : undefined },
    ...PIPELINE_COST_STEPS.slice(4).map((s) => ({ key: s, bucket: pipelineStepsMap.get(s) })),
    { key: "depletion", bucket: pipelineStepsMap.get("depletion") },
  ];

  for (const { key, bucket } of orderedMainSteps) {
    const b = bucket ?? emptyStepBucket();
    pipelineSteps.push({
      step: key,
      label: PIPELINE_STEP_LABELS[key as keyof typeof PIPELINE_STEP_LABELS] ?? key,
      runs: b.runs,
      cost: b.cost,
      goodCost: b.goodCost,
      wastedCost: b.wastedCost,
      sharePct: safePct(b.cost, totalCost, 1),
      avgCost: b.runs > 0 ? roundUsd(b.cost / b.runs) : 0,
      avgDurationMs: b.durationCount > 0 ? Math.round(b.durationSumMs / b.durationCount) : null,
      fallbackRatePct: safePct(b.fallbacks, b.runs, 1),
      avgAttempts: b.runs > 0 ? roundNum(b.attempts / b.runs, 2) : 0,
    });
  }

  const validationSubSteps: StepCostShareItem[] = VALIDATION_COST_STEPS.map((subStep) => {
    const b = validationSubStepsMap.get(subStep) ?? emptyStepBucket();
    return {
      step: subStep,
      label: VALIDATION_SUBSTEP_LABELS[subStep],
      runs: b.runs,
      cost: b.cost,
      goodCost: b.goodCost,
      wastedCost: b.wastedCost,
      sharePct: safePct(b.cost, validationSubStepTotalCost, 1),
      avgCost: b.runs > 0 ? roundUsd(b.cost / b.runs) : 0,
      avgDurationMs: b.durationCount > 0 ? Math.round(b.durationSumMs / b.durationCount) : null,
      fallbackRatePct: safePct(b.fallbacks, b.runs, 1),
      avgAttempts: b.runs > 0 ? roundNum(b.attempts / b.runs, 2) : 0,
    };
  });

  // 100%-разложение бюджета: полезные расходы успешных прогонов + retryWaste + failedRunCost === totalCost.
  const goodOnGeneratedCost = roundUsd(Math.max(0, totalCost - retryWasteCost - failedRunCost));
  const avgSuccessCost =
    generatedRuns > 0 ? roundUsd(Math.max(0, totalCost - failedRunCost) / generatedRuns) : null;
  const effectiveCost = generatedRuns > 0 ? roundUsd(totalCost / generatedRuns) : null;

  const { trend, granularity: trendGranularity } = buildTrend(rows, period);

  const economics: StatsEconomicsData = {
    totalCost,
    goodCost,
    wastedCost,
    goodOnGeneratedCost,
    retryWasteCost,
    failedRunCost,
    reworkCost,
    validationCost: validationTotalBucket.cost,
    regenerationCost: pipelineStepsMap.get("regeneration")?.cost ?? 0,
    goodOnGeneratedPct: safePct(goodOnGeneratedCost, totalCost, 1),
    retryWastePct: safePct(retryWasteCost, totalCost, 1),
    failedRunPct: safePct(failedRunCost, totalCost, 1),
    reworkSharePct: safePct(reworkCost, totalCost, 1),
    totalRuns,
    generatedRuns,
    failedRuns,
    zombieRuns,
    successRatePct: safePct(generatedRuns, totalRuns, 1),
    avgSuccessCost,
    effectiveCost,
    weeklyForecastUsd: effectiveCost !== null ? roundUsd(effectiveCost * WEEKLY_CRON_TARGET_RUNS) : null,
    monthlyForecastUsd: effectiveCost !== null ? roundUsd(effectiveCost * MONTHLY_CRON_TARGET_RUNS) : null,
    durationMs: {
      avg: durationCount > 0 ? Math.round(durationSumMs / durationCount) : null,
      p50: percentile(durationsMs, 50),
      p95: percentile(durationsMs, 95),
    },
    pipelineSteps,
    validationSubSteps,
    trend,
    trendGranularity,
  };

  // Надёжность: общие fallback/attempts по всем выполненным шагам + воронка + пост-обработка.
  let totalStepCalls = 0;
  let totalStepFallbacks = 0;
  let totalStepAttempts = 0;
  for (const b of [...pipelineStepsMap.values(), ...validationSubStepsMap.values()]) {
    totalStepCalls += b.runs;
    totalStepFallbacks += b.fallbacks;
    totalStepAttempts += b.attempts;
  }

  const regenTotal = regenAcc.done + regenAcc.skipped + regenAcc.failed;
  const regenModeTotal = regenAcc.surgical + regenAcc.deep;
  const punctTotal = punctAcc.done + punctAcc.clean + punctAcc.failed;

  const reliability: StatsReliabilityData = {
    funnel: [
      { id: "total", label: "Запущено прогонов", count: totalRuns },
      { id: "generated", label: "Завершено успешно", count: generatedRuns },
      { id: "failed", label: "Упало с ошибкой", count: failedRuns },
      { id: "zombie", label: "Закрыто как зомби", count: zombieRuns },
    ],
    zombieRuns,
    fallbackRatePct: safePct(totalStepFallbacks, totalStepCalls, 1),
    avgAttemptsPerStep: totalStepCalls > 0 ? roundNum(totalStepAttempts / totalStepCalls, 2) : 0,
    pipelineErrors: finalizeErrorStream(pipelineErrors),
    validationErrors: finalizeErrorStream(validationErrors),
    recentErrors,
    regeneration: {
      total: regenTotal,
      done: regenAcc.done,
      skipped: regenAcc.skipped,
      failed: regenAcc.failed,
      surgical: regenAcc.surgical,
      deep: regenAcc.deep,
      surgicalPct: safePct(regenAcc.surgical, regenModeTotal, 1),
      usedFullBundle: regenAcc.usedFullBundle,
      avgAntiDelta:
        regenAcc.antiDeltaCount > 0 ? roundNum(regenAcc.antiDeltaSum / regenAcc.antiDeltaCount, 2) : null,
      avgEditRatioPct:
        regenAcc.editRatioCount > 0 ? roundNum((regenAcc.editRatioSum / regenAcc.editRatioCount) * 100, 1) : null,
    },
    punctuation: {
      total: punctTotal,
      done: punctAcc.done,
      clean: punctAcc.clean,
      failed: punctAcc.failed,
      avgErrorCount: punctTotal > 0 ? roundNum(punctAcc.errorCountSum / punctTotal, 1) : null,
      avgScore: punctAcc.scoreCount > 0 ? roundNum(punctAcc.scoreSum / punctAcc.scoreCount, 2) : null,
      avgDurationMs:
        punctAcc.durationCount > 0 ? Math.round(punctAcc.durationSumMs / punctAcc.durationCount) : null,
    },
  };

  // Радар моделей с разбивкой по профилям.
  const byProfileRadar: Record<string, ModelRadarRow[]> = {};
  for (const [profile, map] of modelsByProfile.entries()) {
    byProfileRadar[profile] = finalizeModelRadarRows(map);
  }
  const modelRadar: StatsModelRadarData = {
    all: finalizeModelRadarRows(allModels),
    byProfile: byProfileRadar,
    availableProfiles: [...modelsByProfile.keys()].sort(),
  };

  // Качество
  const scoredTotal = verdicts.pass + verdicts.warn + verdicts.fail;
  const byPillar: PillarVerdictItem[] = PILLAR_ORDER.map((pillar) => {
    const pv = verdictsByPillar.get(pillar)!;
    const pTotal = pv.pass + pv.warn + pv.fail;
    return {
      pillar,
      total: pTotal,
      pass: pv.pass,
      warn: pv.warn,
      fail: pv.fail,
      passPct: safePct(pv.pass, pTotal, 1),
      warnPct: safePct(pv.warn, pTotal, 1),
      failPct: safePct(pv.fail, pTotal, 1),
    };
  });

  const checkerItems: CheckerQualityItem[] = VALIDATION_CHECKERS.map((id) => {
    const c = checkers[id];
    return {
      id,
      label: CHECKER_LABELS[id],
      avgScore: c.scoreCount > 0 ? roundNum(c.scoreSum / c.scoreCount, 2) : null,
      scoreCount: c.scoreCount,
      issuesTotal: c.issuesTotal,
      agreedByBothCount: c.agreedByBothCount,
      agreedByBothPct: c.issuesTotal > 0 ? safePct(c.agreedByBothCount, c.issuesTotal, 1) : null,
      droppedQuotes: c.droppedQuotesSum,
    };
  });

  const totalTopIssuesCount = Object.values(topIssuesMap).reduce((s, n) => s + n, 0);
  const topIssues: TopIssueItem[] = Object.entries(topIssuesMap)
    .filter(([, cnt]) => cnt > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([code, count]) => ({
      code,
      count,
      sharePct: safePct(count, totalTopIssuesCount, 1),
    }));

  const profiles: ProfileComparisonRow[] = [...profileMap.entries()]
    .map(([profile, p]) => ({
      profile,
      label: MODEL_PROFILE_LABELS[profile] ?? profile,
      runs: p.runs,
      generatedRuns: p.generatedRuns,
      successRatePct: safePct(p.generatedRuns, p.runs, 1),
      totalCost: p.totalCost,
      wastedCost: p.wastedCost,
      avgSuccessCost:
        p.generatedRuns > 0 ? roundUsd(Math.max(0, p.totalCost - p.failedRunCost) / p.generatedRuns) : null,
      effectiveCost: p.generatedRuns > 0 ? roundUsd(p.totalCost / p.generatedRuns) : null,
      avgDurationMs: p.durationCount > 0 ? Math.round(p.durationSumMs / p.durationCount) : null,
      passPct: p.scoredVerdicts > 0 ? safePct(p.pass, p.scoredVerdicts, 1) : null,
    }))
    .sort((a, b) => b.runs - a.runs);

  const promptConfigRows: PromptConfigSummaryRow[] = [...promptConfigs.entries()]
    .map(([hash, c]) => {
      const cfgScoredVerdicts = c.verdicts.pass + c.verdicts.warn + c.verdicts.fail;
      return {
        hash,
        runs: c.runs,
        generated: c.generated,
        failed: c.failed,
        successRatePct: safePct(c.generated, c.runs, 1),
        totalCost: c.totalCost,
        wastedCost: c.wastedCost,
        avgCost: c.runs > 0 ? roundUsd(c.totalCost / c.runs) : 0,
        avgDurationMs: c.durationCount > 0 ? Math.round(c.durationSumMs / c.durationCount) : null,
        passPct: cfgScoredVerdicts > 0 ? safePct(c.verdicts.pass, cfgScoredVerdicts, 1) : null,
        avgCheckerScore:
          c.checkerScoreCount > 0 ? roundNum(c.checkerScoreSum / c.checkerScoreCount, 2) : null,
        topIssues: Object.entries(c.topIssues)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([code, count]) => ({ code, count })),
        firstRunAt: c.firstRunAt,
        lastRunAt: c.lastRunAt,
        sampleRunId: c.sampleRunId,
      };
    })
    .sort((a, b) => b.lastRunAt.localeCompare(a.lastRunAt));

  const djByProfile: Record<string, DraftJudgeStageStats> = {};
  for (const [profile, acc] of djAccByProfile.entries()) {
    djByProfile[profile] = finalizeDraftJudgeStats(acc);
  }
  const draftJudgeStats: StatsDraftJudgeData = {
    all: finalizeDraftJudgeStats(djAccAll),
    byProfile: djByProfile,
    availableProfiles: [...djAccByProfile.keys()].sort(),
  };

  const quality: StatsQualityData = {
    verdicts: {
      pass: verdicts.pass,
      warn: verdicts.warn,
      fail: verdicts.fail,
      none: verdicts.none,
      scoredTotal,
      passPct: safePct(verdicts.pass, scoredTotal, 1),
      warnPct: safePct(verdicts.warn, scoredTotal, 1),
      failPct: safePct(verdicts.fail, scoredTotal, 1),
    },
    byPillar,
    checkers: checkerItems,
    synthesizer: {
      runs: synth.runs,
      degradedCount: synth.degradedCount,
      degradedPct: safePct(synth.degradedCount, synth.runs, 1),
      avgInputIssues: synth.runs > 0 ? roundNum(synth.inputIssuesSum / synth.runs, 1) : null,
      avgFinalIssues: synth.runs > 0 ? roundNum(synth.finalIssuesSum / synth.runs, 1) : null,
    },
    topIssues,
    draftJudgeStats,
    eval: {
      count: evalAcc.count,
      errorCount: evalAcc.errorCount,
      scoredCount: evalAcc.scoredCount,
      coherence: safeDiv(evalAcc.coherenceSum, evalAcc.scoredCount) !== null
        ? roundNum(evalAcc.coherenceSum / evalAcc.scoredCount, 2)
        : null,
      coverage: safeDiv(evalAcc.coverageSum, evalAcc.scoredCount) !== null
        ? roundNum(evalAcc.coverageSum / evalAcc.scoredCount, 2)
        : null,
      legibility: safeDiv(evalAcc.legibilitySum, evalAcc.scoredCount) !== null
        ? roundNum(evalAcc.legibilitySum / evalAcc.scoredCount, 2)
        : null,
      noise: safeDiv(evalAcc.noiseSum, evalAcc.scoredCount) !== null
        ? roundNum(evalAcc.noiseSum / evalAcc.scoredCount, 2)
        : null,
      composite: safeDiv(evalAcc.compositeSum, evalAcc.scoredCount) !== null
        ? roundNum(evalAcc.compositeSum / evalAcc.scoredCount, 2)
        : null,
    },
    bundle: {
      count: bundleAcc.count,
      truncatedCount: bundleAcc.truncatedCount,
      truncatedPct: safePct(bundleAcc.truncatedCount, bundleAcc.count, 1),
    },
    profiles,
    promptConfigs: promptConfigRows,
  };

  return { economics, reliability, modelRadar, quality };
}

// Мерджер режима "Общий" (краткий срез бюджета и сравнение 3 контуров: cron vs dev vs calibration).
export function mergeSummaryRollups(
  rows: readonly StatsDailyRollupRow[],
  period: StatsPeriod,
): StatsSummaryOverview {
  const contourOrder: readonly RunSource[] = ["cron", "dev", "calibration"];
  const bySource = new Map<
    RunSource,
    {
      runs: number;
      generatedRuns: number;
      failedRuns: number;
      totalCost: number;
      failedRunCost: number;
      retryWasteCost: number;
    }
  >();

  for (const s of contourOrder) {
    bySource.set(s, {
      runs: 0,
      generatedRuns: 0,
      failedRuns: 0,
      totalCost: 0,
      failedRunCost: 0,
      retryWasteCost: 0,
    });
  }

  let totalCost = 0;
  let wastedAndFailedCost = 0;
  let totalRuns = 0;
  let generatedRuns = 0;
  let failedRuns = 0;

  for (const row of rows) {
    const acc = bySource.get(row.source)!;
    acc.runs += row.totalRuns;
    acc.generatedRuns += row.generatedRuns;
    acc.failedRuns += row.failedRuns;
    acc.totalCost = roundUsd(acc.totalCost + row.totalCost);
    acc.failedRunCost = roundUsd(acc.failedRunCost + row.failedRunCost);
    acc.retryWasteCost = roundUsd(acc.retryWasteCost + row.retryWasteCost);

    totalCost = roundUsd(totalCost + row.totalCost);
    wastedAndFailedCost = roundUsd(wastedAndFailedCost + row.retryWasteCost + row.failedRunCost);
    totalRuns += row.totalRuns;
    generatedRuns += row.generatedRuns;
    failedRuns += row.failedRuns;
  }

  const contours: ContourComparisonItem[] = contourOrder.map((source) => {
    const c = bySource.get(source)!;
    return {
      source,
      label: RUN_SOURCE_LABELS[source] ?? source,
      runs: c.runs,
      generatedRuns: c.generatedRuns,
      failedRuns: c.failedRuns,
      successRatePct: safePct(c.generatedRuns, c.runs, 1),
      totalCost: c.totalCost,
      budgetSharePct: safePct(c.totalCost, totalCost, 1),
      wastedAndFailedCost: roundUsd(c.retryWasteCost + c.failedRunCost),
      avgSuccessCost:
        c.generatedRuns > 0 ? roundUsd(Math.max(0, c.totalCost - c.failedRunCost) / c.generatedRuns) : null,
      effectiveCost: c.generatedRuns > 0 ? roundUsd(c.totalCost / c.generatedRuns) : null,
    };
  });

  const { trend, granularity: trendGranularity } = buildTrend(rows, period);

  return {
    totalCost,
    wastedAndFailedCost,
    totalRuns,
    generatedRuns,
    failedRuns,
    successRatePct: safePct(generatedRuns, totalRuns, 1),
    contours,
    trend,
    trendGranularity,
  };
}
