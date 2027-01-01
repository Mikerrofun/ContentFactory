// Чистый сборщик дневных бакетов StatsDailyRollup из завершённых PipelineRun (без зависимостей от БД).
import {
  DEPLETION_COST_STEPS,
  normalizeStepCostsMap,
  PIPELINE_COST_STEPS,
  roundUsd,
  sumStepCostBreakdown,
  VALIDATION_COST_STEPS,
  type StepCostEntry,
} from "@/shared/lib/costs";
import { normalizeStepErrors, type StepErrorEntry } from "@/shared/lib/step-errors";
import { VALIDATION_CHECKERS, type ValidationCheckerId } from "../config/statistics.config";
import type {
  BuiltDailyRollup,
  CheckerRollupBucket,
  DraftJudgeStatsRollupBucket,
  ErrorsRollupJson,
  ModelRollupBucket,
  ModelsRollupJson,
  PromptConfigRollupBucket,
  QualityRollupJson,
  RawRollupRunInput,
  StepRollupBucket,
  StepsRollupJson,
  WinMatchBucket,
} from "../types/statistics.types";
import { extractNormalizedIssueCodes, parseUtcDateKey, roundNum, toUtcDateKey } from "./markers";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function createEmptyStepBucket(): StepRollupBucket {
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

function createEmptyModelBucket(): ModelRollupBucket {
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

function createEmptyErrorsJson(): ErrorsRollupJson {
  return {
    total: 0,
    fatal: 0,
    nonFatal: 0,
    byCode: {},
    byStep: {},
  };
}

function createEmptyCheckerBucket(): CheckerRollupBucket {
  return {
    scoreSum: 0,
    scoreCount: 0,
    issuesTotal: 0,
    agreedByBothCount: 0,
    droppedQuotesSum: 0,
  };
}

function createEmptyDraftJudgeStats(): DraftJudgeStatsRollupBucket {
  return {
    totalJudges: 0,
    tiebreakerCount: 0,
    pairwiseMatches: 0,
    leftWins: 0,
    rightWins: 0,
    longerWins: 0,
    shorterWins: 0,
    angles: {},
    temperatures: {},
    models: {},
    modelByTemperature: {},
    modelByAngle: {},
    headToHeadAngles: {},
    tiebreakerAngles: {},
    tiebreakerTemperatures: {},
    tiebreakerModels: {},
  };
}

function addWinMatch(map: Record<string, WinMatchBucket>, key: string, won: boolean): void {
  const bucket = map[key] ?? (map[key] = { wins: 0, matches: 0 });
  bucket.matches += 1;
  if (won) bucket.wins += 1;
}

interface DraftMeta {
  label: string;
  angleId: string | null;
  temperatureKey: string | null;
  model: string | null;
  textLen: number | null;
}

function parseDraftMetaMap(rawDrafts: unknown): Map<string, DraftMeta> {
  const out = new Map<string, DraftMeta>();
  if (!Array.isArray(rawDrafts)) return out;
  for (const item of rawDrafts) {
    if (!isRecord(item) || typeof item.label !== "string") continue;
    const label = item.label.trim();
    if (!label) continue;
    const angleId = typeof item.angleId === "string" && item.angleId.trim() ? item.angleId.trim() : null;
    const temp =
      typeof item.temperature === "number" && Number.isFinite(item.temperature)
        ? String(roundNum(item.temperature, 2))
        : null;
    const model = typeof item.model === "string" && item.model.trim() ? item.model.trim() : null;
    const textLen =
      typeof item.textLen === "number" && Number.isFinite(item.textLen) && item.textLen >= 0
        ? Math.round(item.textLen)
        : typeof item.text === "string"
          ? item.text.length
          : null;
    out.set(label, { label, angleId, temperatureKey: temp, model, textLen });
  }
  return out;
}

function accumulateDraftJudgeSteps(
  q: QualityRollupJson,
  dj: NonNullable<RawRollupRunInput["draftJudge"]>,
): void {
  const stats = q.draftJudge ?? (q.draftJudge = createEmptyDraftJudgeStats());
  stats.totalJudges += 1;
  const steps = Array.isArray(dj.steps) ? dj.steps : [];
  if (steps.length === 0) return;

  const byLabel = parseDraftMetaMap(dj.drafts);

  for (const step of steps) {
    const winLabel = typeof step.winnerLabel === "string" ? step.winnerLabel.trim() : "";
    const leftLabel = typeof step.leftLabel === "string" ? step.leftLabel.trim() : "";
    const rightLabel = typeof step.rightLabel === "string" ? step.rightLabel.trim() : "";
    const isTiebreaker = step.step === 4;

    if (isTiebreaker) {
      stats.tiebreakerCount += 1;
      const winnerMeta = winLabel ? byLabel.get(winLabel) : undefined;
      if (winnerMeta?.angleId) {
        stats.tiebreakerAngles[winnerMeta.angleId] = (stats.tiebreakerAngles[winnerMeta.angleId] ?? 0) + 1;
      }
      if (winnerMeta?.temperatureKey) {
        stats.tiebreakerTemperatures[winnerMeta.temperatureKey] =
          (stats.tiebreakerTemperatures[winnerMeta.temperatureKey] ?? 0) + 1;
      }
      if (winnerMeta?.model) {
        stats.tiebreakerModels[winnerMeta.model] = (stats.tiebreakerModels[winnerMeta.model] ?? 0) + 1;
      }
      continue;
    }

    stats.pairwiseMatches += 1;
    if (winLabel && winLabel === leftLabel) stats.leftWins += 1;
    else if (winLabel && winLabel === rightLabel) stats.rightWins += 1;

    const left = leftLabel ? byLabel.get(leftLabel) : undefined;
    const right = rightLabel ? byLabel.get(rightLabel) : undefined;

    if (
      left &&
      right &&
      left.textLen !== null &&
      right.textLen !== null &&
      left.textLen !== right.textLen &&
      (winLabel === leftLabel || winLabel === rightLabel)
    ) {
      const winnerLen = winLabel === leftLabel ? left.textLen : right.textLen;
      const loserLen = winLabel === leftLabel ? right.textLen : left.textLen;
      if (winnerLen > loserLen) stats.longerWins += 1;
      else stats.shorterWins += 1;
    }

    for (const side of [left, right]) {
      if (!side) continue;
      const won = side.label === winLabel;
      if (side.angleId) addWinMatch(stats.angles, side.angleId, won);
      if (side.temperatureKey) addWinMatch(stats.temperatures, side.temperatureKey, won);
      if (side.model) addWinMatch(stats.models, side.model, won);
      if (side.model && side.temperatureKey) {
        addWinMatch(stats.modelByTemperature, `${side.model}::${side.temperatureKey}`, won);
      }
      if (side.model && side.angleId) {
        addWinMatch(stats.modelByAngle, `${side.model}::${side.angleId}`, won);
      }
    }

    if (
      left?.angleId &&
      right?.angleId &&
      left.angleId !== right.angleId &&
      (winLabel === leftLabel || winLabel === rightLabel)
    ) {
      const [angleA, angleB] =
        left.angleId < right.angleId ? [left.angleId, right.angleId] : [right.angleId, left.angleId];
      const h2hKey = `${angleA}::${angleB}`;
      const h2h = stats.headToHeadAngles[h2hKey] ?? (stats.headToHeadAngles[h2hKey] = { winsA: 0, matches: 0 });
      h2h.matches += 1;
      const winnerAngle = winLabel === leftLabel ? left.angleId : right.angleId;
      if (winnerAngle === angleA) h2h.winsA += 1;
    }
  }
}

function createEmptyQualityJson(): QualityRollupJson {
  const checkers = {} as Record<ValidationCheckerId, CheckerRollupBucket>;
  for (const id of VALIDATION_CHECKERS) {
    checkers[id] = createEmptyCheckerBucket();
  }
  return {
    verdicts: { pass: 0, warn: 0, fail: 0, none: 0 },
    checkers,
    synthesizer: { runs: 0, degradedCount: 0, inputIssuesSum: 0, finalIssuesSum: 0 },
    topIssues: {},
    eval: {
      count: 0,
      errorCount: 0,
      scoredCount: 0,
      coherenceSum: 0,
      coverageSum: 0,
      legibilitySum: 0,
      noiseSum: 0,
      compositeSum: 0,
    },
    bundle: { count: 0, truncatedCount: 0 },
    draftAngles: {},
    draftTemperatures: {},
    draftJudge: createEmptyDraftJudgeStats(),
    regeneration: {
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
    },
    punctuation: {
      done: 0,
      clean: 0,
      failed: 0,
      errorCountSum: 0,
      scoreSum: 0,
      scoreCount: 0,
      durationSumMs: 0,
      durationCount: 0,
    },
  };
}

function addStepEntry(target: StepRollupBucket, entry: StepCostEntry): void {
  target.runs += 1;
  target.cost = roundUsd(target.cost + entry.cost);
  target.goodCost = roundUsd(target.goodCost + entry.goodCost);
  target.wastedCost = roundUsd(target.wastedCost + entry.wastedCost);
  target.attempts += entry.attempts ?? 1;
  if (entry.fallback) target.fallbacks += 1;
  if (typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
    target.durationSumMs += Math.round(entry.durationMs);
    target.durationCount += 1;
  }
}

function addModelCall(
  models: ModelsRollupJson,
  modelName: string,
  params: {
    cost: number;
    goodCost: number;
    wastedCost: number;
    attempts: number;
    fallback: boolean;
    durationMs?: number;
  },
): void {
  const key = modelName.trim();
  if (!key) return;
  const bucket = models[key] ?? (models[key] = createEmptyModelBucket());
  bucket.calls += 1;
  bucket.cost = roundUsd(bucket.cost + params.cost);
  bucket.goodCost = roundUsd(bucket.goodCost + params.goodCost);
  bucket.wastedCost = roundUsd(bucket.wastedCost + params.wastedCost);
  bucket.attempts += params.attempts;
  if (params.fallback) bucket.fallbacks += 1;
  if (typeof params.durationMs === "number" && Number.isFinite(params.durationMs) && params.durationMs >= 0) {
    bucket.durationSumMs += Math.round(params.durationMs);
    bucket.durationCount += 1;
  }
}

// Правило атрибуции x2-чекеров ("modelA + modelB"): две разные модели делят стоимость и длительность 50/50,
// чтобы сумма по modelsJson совпадала с totalCost; одинаковые модели записываются одной строкой.
function addValidationModelEntry(models: ModelsRollupJson, entry: StepCostEntry): void {
  if (!entry.model || !entry.model.trim()) return;
  const rawModel = entry.model.trim();
  const attempts = entry.attempts ?? 1;
  const fallback = Boolean(entry.fallback);
  const durationMs =
    typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs) && entry.durationMs >= 0
      ? entry.durationMs
      : undefined;

  if (rawModel.includes(" + ")) {
    const parts = rawModel
      .split(" + ")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (parts.length === 2 && parts[0] !== parts[1]) {
      const halfCost = roundUsd(entry.cost / 2);
      const halfGood = roundUsd(entry.goodCost / 2);
      const halfWasted = roundUsd(entry.wastedCost / 2);
      const restCost = roundUsd(Math.max(0, entry.cost - halfCost));
      const restGood = roundUsd(Math.max(0, entry.goodCost - halfGood));
      const restWasted = roundUsd(Math.max(0, entry.wastedCost - halfWasted));
      const firstAttempts = Math.max(1, Math.ceil(attempts / 2));
      const secondAttempts = Math.max(1, Math.floor(attempts / 2));
      const halfDuration = durationMs !== undefined ? Math.round(durationMs / 2) : undefined;

      addModelCall(models, parts[0], {
        cost: halfCost,
        goodCost: halfGood,
        wastedCost: halfWasted,
        attempts: firstAttempts,
        fallback,
        durationMs: halfDuration,
      });
      addModelCall(models, parts[1], {
        cost: restCost,
        goodCost: restGood,
        wastedCost: restWasted,
        attempts: secondAttempts,
        fallback,
        durationMs: halfDuration,
      });
      return;
    }
    if (parts.length >= 1) {
      addModelCall(models, parts[0], {
        cost: entry.cost,
        goodCost: entry.goodCost,
        wastedCost: entry.wastedCost,
        attempts,
        fallback,
        durationMs,
      });
      return;
    }
  }

  addModelCall(models, rawModel, {
    cost: entry.cost,
    goodCost: entry.goodCost,
    wastedCost: entry.wastedCost,
    attempts,
    fallback,
    durationMs,
  });
}

function accumulateErrors(
  target: ErrorsRollupJson,
  models: ModelsRollupJson,
  entries: readonly StepErrorEntry[],
): void {
  for (const err of entries) {
    target.total += 1;
    if (err.fatal) target.fatal += 1;
    else target.nonFatal += 1;

    target.byCode[err.code] = (target.byCode[err.code] ?? 0) + 1;

    const stepBucket =
      target.byStep[err.step] ??
      (target.byStep[err.step] = { total: 0, fatal: 0, nonFatal: 0, byCode: {} });
    stepBucket.total += 1;
    if (err.fatal) stepBucket.fatal += 1;
    else stepBucket.nonFatal += 1;
    stepBucket.byCode[err.code] = (stepBucket.byCode[err.code] ?? 0) + 1;

    if (err.model && err.model.trim()) {
      const mKey = err.model.trim();
      const modelBucket = models[mKey] ?? (models[mKey] = createEmptyModelBucket());
      modelBucket.errorsTotal += 1;
      if (err.fatal) modelBucket.errorsFatal += 1;
      modelBucket.errorCodes[err.code] = (modelBucket.errorCodes[err.code] ?? 0) + 1;
    }
  }
}

interface ParsedCheckerIssue {
  quote: string;
  reason: string;
  severity: string;
  agreedByBoth: boolean;
}

interface ParsedCheckerEntry {
  checkerId: ValidationCheckerId;
  round: number;
  score: number | null;
  issues: ParsedCheckerIssue[];
  droppedQuotes: number;
}

const CHECKER_SET = new Set<string>(VALIDATION_CHECKERS);

function normalizeIssueQuote(quote: string): string {
  return quote.trim().replace(/\s+/g, " ");
}

function buildDroppedIssueKey(checkerId: string, quote: string): string {
  return `${checkerId}|${normalizeIssueQuote(quote)}`;
}

// Если в ValidationRun.checks несколько раундов, берём последний раунд по каждому чекеру.
function parseLatestCheckerEntries(raw: unknown): ParsedCheckerEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<ValidationCheckerId, ParsedCheckerEntry>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const checkerId = typeof item.checkerId === "string" ? item.checkerId : null;
    if (!checkerId || !CHECKER_SET.has(checkerId)) continue;
    const round = typeof item.round === "number" && Number.isFinite(item.round) ? item.round : 1;
    const prev = byId.get(checkerId as ValidationCheckerId);
    if (prev && prev.round > round) continue;

    const score =
      typeof item.score === "number" && Number.isFinite(item.score) ? item.score : null;
    const issues: ParsedCheckerIssue[] = Array.isArray(item.issues)
      ? item.issues.filter(isRecord).map((iss) => ({
          quote: typeof iss.quote === "string" ? iss.quote : "",
          reason: typeof iss.reason === "string" ? iss.reason : "",
          severity:
            typeof iss.severity === "string" && iss.severity.trim()
              ? iss.severity.trim()
              : "medium",
          agreedByBoth: iss.agreedByBoth === true,
        }))
      : [];
    const droppedQuotes =
      typeof item.droppedQuotes === "number" && Number.isFinite(item.droppedQuotes) && item.droppedQuotes >= 0
        ? Math.round(item.droppedQuotes)
        : 0;

    byId.set(checkerId as ValidationCheckerId, {
      checkerId: checkerId as ValidationCheckerId,
      round,
      score,
      issues,
      droppedQuotes,
    });
  }
  return [...byId.values()];
}

function parseSummaryMeta(rawSummary: unknown): {
  present: boolean;
  degraded: boolean;
  inputCount: number;
  finalCount: number;
  droppedKeys: Set<string>;
} {
  if (!isRecord(rawSummary)) {
    return {
      present: false,
      degraded: false,
      inputCount: 0,
      finalCount: 0,
      droppedKeys: new Set(),
    };
  }
  const degraded = rawSummary.degraded === true;
  const inputCount =
    typeof rawSummary.inputCount === "number" && Number.isFinite(rawSummary.inputCount)
      ? Math.max(0, Math.round(rawSummary.inputCount))
      : 0;
  const issues = Array.isArray(rawSummary.issues) ? rawSummary.issues.filter(isRecord) : [];
  const droppedKeys = new Set<string>();
  if (Array.isArray(rawSummary.dropped)) {
    for (const item of rawSummary.dropped) {
      if (!isRecord(item)) continue;
      const checkerId = typeof item.checkerId === "string" ? item.checkerId.trim() : "";
      const quote = typeof item.quote === "string" ? item.quote : "";
      if (checkerId && quote.trim()) {
        droppedKeys.add(buildDroppedIssueKey(checkerId, quote));
      }
    }
  }
  return {
    present: true,
    degraded,
    inputCount,
    finalCount: issues.length,
    droppedKeys,
  };
}

function resolveWinningDraftMeta(
  dj: NonNullable<RawRollupRunInput["draftJudge"]>,
): {
  angleId: string | null;
  instruction: string;
  temperatureKey: string | null;
} {
  const drafts = Array.isArray(dj.drafts) ? dj.drafts.filter(isRecord) : [];
  const winLabel = typeof dj.winnerLabel === "string" ? dj.winnerLabel.trim() : "";
  const winAngleId = typeof dj.winnerAngleId === "string" ? dj.winnerAngleId.trim() : "";

  const matched =
    (winLabel ? drafts.find((d) => typeof d.label === "string" && d.label.trim() === winLabel) : undefined) ??
    (winAngleId ? drafts.find((d) => typeof d.angleId === "string" && d.angleId.trim() === winAngleId) : undefined);

  const angleId =
    winAngleId ||
    (matched && typeof matched.angleId === "string" && matched.angleId.trim()
      ? matched.angleId.trim()
      : null);

  const instruction =
    (typeof dj.winnerInstruction === "string" && dj.winnerInstruction.trim()
      ? dj.winnerInstruction
      : matched && typeof matched.instruction === "string"
        ? matched.instruction
        : "") ?? "";

  const rawTemp = matched && typeof matched.temperature === "number" && Number.isFinite(matched.temperature)
    ? matched.temperature
    : null;
  const temperatureKey = rawTemp !== null ? String(roundNum(rawTemp, 2)) : null;

  return { angleId, instruction, temperatureKey };
}

export function buildDailyRollups(runs: readonly RawRollupRunInput[]): BuiltDailyRollup[] {
  const buckets = new Map<string, BuiltDailyRollup>();

  for (const run of runs) {
    const bucketDateKey = toUtcDateKey(run.createdAt);
    const modelProfile = run.modelProfile && run.modelProfile.trim() ? run.modelProfile.trim() : "unknown";
    const key = `${bucketDateKey}|${run.source}|${modelProfile}|${run.type}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        bucketDate: parseUtcDateKey(bucketDateKey),
        bucketDateKey,
        source: run.source,
        modelProfile,
        pillar: run.type,
        totalRuns: 0,
        generatedRuns: 0,
        failedRuns: 0,
        zombieRuns: 0,
        totalCost: 0,
        goodCost: 0,
        wastedCost: 0,
        failedRunCost: 0,
        retryWasteCost: 0,
        reworkCost: 0,
        durationSumMs: BigInt(0),
        durationCount: 0,
        durationsMs: [],
        stepsJson: { pipeline: {}, validation: {} } as StepsRollupJson,
        modelsJson: {},
        pipelineErrorsJson: createEmptyErrorsJson(),
        validationErrorsJson: createEmptyErrorsJson(),
        qualityJson: createEmptyQualityJson(),
        promptConfigsJson: {},
      };
      buckets.set(key, bucket);
    }

    // 1. Счётчики прогонов и длительность
    bucket.totalRuns += 1;
    if (run.status === "generated") bucket.generatedRuns += 1;
    else bucket.failedRuns += 1;

    const validDurationMs =
      typeof run.durationMs === "number" && Number.isFinite(run.durationMs) && run.durationMs >= 0
        ? Math.round(run.durationMs)
        : null;
    if (validDurationMs !== null) {
      bucket.durationSumMs += BigInt(validDurationMs);
      bucket.durationCount += 1;
      bucket.durationsMs.push(validDurationMs);
    }

    // 2. Деньги, шаги и модели (строго без legacy-адаптеров)
    const pMap = normalizeStepCostsMap(run.costs, PIPELINE_COST_STEPS);
    const vMap = normalizeStepCostsMap(run.validation?.costs, VALIDATION_COST_STEPS);
    const dMap = normalizeStepCostsMap(run.depletion?.costs, DEPLETION_COST_STEPS);

    const pBreakdown = sumStepCostBreakdown(pMap);
    const vBreakdown = sumStepCostBreakdown(vMap);
    const dBreakdown = sumStepCostBreakdown(dMap);

    const runTotalCost = roundUsd(pBreakdown.cost + vBreakdown.cost + dBreakdown.cost);
    const runGoodCost = roundUsd(pBreakdown.goodCost + vBreakdown.goodCost + dBreakdown.goodCost);
    const runWastedCost = roundUsd(pBreakdown.wastedCost + vBreakdown.wastedCost + dBreakdown.wastedCost);
    const runReworkCost = roundUsd(vBreakdown.cost + (pMap.regeneration?.cost ?? 0));

    bucket.totalCost = roundUsd(bucket.totalCost + runTotalCost);
    bucket.goodCost = roundUsd(bucket.goodCost + runGoodCost);
    bucket.wastedCost = roundUsd(bucket.wastedCost + runWastedCost);
    bucket.reworkCost = roundUsd(bucket.reworkCost + runReworkCost);
    if (run.status === "failed") {
      bucket.failedRunCost = roundUsd(bucket.failedRunCost + runTotalCost);
    } else {
      bucket.retryWasteCost = roundUsd(bucket.retryWasteCost + runWastedCost);
    }

    for (const step of PIPELINE_COST_STEPS) {
      const entry = pMap[step];
      if (!entry) continue;
      const stepBucket =
        bucket.stepsJson.pipeline[step] ?? (bucket.stepsJson.pipeline[step] = createEmptyStepBucket());
      addStepEntry(stepBucket, entry);

      // Для шагов со слотами (drafts 1/2/3, eval rerank/judge) учитываем каждый слот с его фактической моделью.
      if (entry.slots && Object.keys(entry.slots).length > 0) {
        for (const slotEntry of Object.values(entry.slots)) {
          if (!slotEntry.model) continue;
          addModelCall(bucket.modelsJson, slotEntry.model, {
            cost: slotEntry.cost,
            goodCost: slotEntry.goodCost,
            wastedCost: slotEntry.wastedCost,
            attempts: slotEntry.attempts ?? 1,
            fallback: Boolean(slotEntry.fallback),
            durationMs: slotEntry.durationMs,
          });
        }
      } else if (entry.model) {
        addModelCall(bucket.modelsJson, entry.model, {
          cost: entry.cost,
          goodCost: entry.goodCost,
          wastedCost: entry.wastedCost,
          attempts: entry.attempts ?? 1,
          fallback: Boolean(entry.fallback),
          durationMs: entry.durationMs,
        });
      }
    }

    for (const subStep of VALIDATION_COST_STEPS) {
      const entry = vMap[subStep];
      if (!entry) continue;
      const subBucket =
        bucket.stepsJson.validation[subStep] ??
        (bucket.stepsJson.validation[subStep] = createEmptyStepBucket());
      addStepEntry(subBucket, entry);
      addValidationModelEntry(bucket.modelsJson, entry);
    }

    const dEntries = DEPLETION_COST_STEPS.map((k) => dMap[k]).filter(
      (e): e is StepCostEntry => e !== undefined,
    );
    if (dEntries.length > 0) {
      const depBucket =
        bucket.stepsJson.pipeline.depletion ??
        (bucket.stepsJson.pipeline.depletion = createEmptyStepBucket());
      const depAttempts = dEntries.reduce((acc, e) => acc + (e.attempts ?? 1), 0);
      const depFallback = dEntries.some((e) => Boolean(e.fallback));
      const depDurationMs =
        typeof run.depletion?.durationMs === "number" &&
        Number.isFinite(run.depletion.durationMs) &&
        run.depletion.durationMs >= 0
          ? run.depletion.durationMs
          : dEntries.reduce((acc, e) => acc + (e.durationMs ?? 0), 0);
      addStepEntry(depBucket, {
        cost: dBreakdown.cost,
        goodCost: dBreakdown.goodCost,
        wastedCost: dBreakdown.wastedCost,
        attempts: depAttempts,
        fallback: depFallback,
        durationMs: depDurationMs,
      });

      for (const entry of dEntries) {
        if (!entry.model) continue;
        addModelCall(bucket.modelsJson, entry.model, {
          cost: entry.cost,
          goodCost: entry.goodCost,
          wastedCost: entry.wastedCost,
          attempts: entry.attempts ?? 1,
          fallback: Boolean(entry.fallback),
          durationMs: entry.durationMs,
        });
      }
    }

    // 3. Раздельные ошибки Pipeline (+ Depletion) vs Validation
    const pErrors = normalizeStepErrors(run.stepErrors);
    const dErrors = normalizeStepErrors(run.depletion?.stepErrors);
    const vErrors = normalizeStepErrors(run.validation?.stepErrors);
    accumulateErrors(bucket.pipelineErrorsJson, bucket.modelsJson, pErrors);
    if (dErrors.length > 0) {
      accumulateErrors(bucket.pipelineErrorsJson, bucket.modelsJson, dErrors);
    }
    accumulateErrors(bucket.validationErrorsJson, bucket.modelsJson, vErrors);
    if (pErrors.some((e) => e.code === "timeout_zombie")) {
      bucket.zombieRuns += 1;
    }

    // 4. Качество: валидация, eval, бандл, draftJudge, регенерация, пунктуация
    const q = bucket.qualityJson;
    let runCheckerScoreSum = 0;
    let runCheckerScoreCount = 0;
    const runIssueCodes: string[] = [];

    if (run.validation) {
      const v = run.validation.verdict;
      if (v === "pass" || v === "warn" || v === "fail") {
        q.verdicts[v] += 1;
      } else {
        q.verdicts.none += 1;
      }

      const summaryMeta = parseSummaryMeta(run.validation.summary);
      if (summaryMeta.present) {
        q.synthesizer.runs += 1;
        if (summaryMeta.degraded) q.synthesizer.degradedCount += 1;
        q.synthesizer.inputIssuesSum += summaryMeta.inputCount;
        q.synthesizer.finalIssuesSum += summaryMeta.finalCount;
      }

      // Синтезатор намеренно убирает номера правил из summary.issues[].reason,
      // поэтому точные M01..M22 / C01..C08 извлекаем из сырых ValidationRun.checks
      // с вычитанием отброшенных синтезатором находок (summary.dropped).
      const checkerEntries = parseLatestCheckerEntries(run.validation.checks);
      for (const ch of checkerEntries) {
        const chBucket = q.checkers[ch.checkerId];
        if (ch.score !== null) {
          chBucket.scoreSum += ch.score;
          chBucket.scoreCount += 1;
          runCheckerScoreSum += ch.score;
          runCheckerScoreCount += 1;
        }
        chBucket.issuesTotal += ch.issues.length;
        chBucket.agreedByBothCount += ch.issues.filter((i) => i.agreedByBoth === true).length;
        chBucket.droppedQuotesSum += ch.droppedQuotes;

        for (const issue of ch.issues) {
          if (
            summaryMeta.droppedKeys.size > 0 &&
            issue.quote.trim() &&
            summaryMeta.droppedKeys.has(buildDroppedIssueKey(ch.checkerId, issue.quote))
          ) {
            continue;
          }

          const codes =
            ch.checkerId === "ai_tells" || ch.checkerId === "structure"
              ? extractNormalizedIssueCodes(issue.reason, ch.checkerId, issue.severity)
              : [`${ch.checkerId}:${issue.severity}`];

          for (const code of codes) {
            runIssueCodes.push(code);
            q.topIssues[code] = (q.topIssues[code] ?? 0) + 1;
          }
        }
      }
    }

    if (run.bundle) {
      q.bundle.count += 1;
      if (run.bundle.truncated) q.bundle.truncatedCount += 1;
    }

    if (run.eval) {
      q.eval.count += 1;
      if (run.eval.error) {
        q.eval.errorCount += 1;
      } else if (
        typeof run.eval.coherence === "number" &&
        typeof run.eval.coverage === "number" &&
        typeof run.eval.legibility === "number" &&
        typeof run.eval.noise === "number" &&
        typeof run.eval.composite === "number"
      ) {
        q.eval.scoredCount += 1;
        q.eval.coherenceSum += run.eval.coherence;
        q.eval.coverageSum += run.eval.coverage;
        q.eval.legibilitySum += run.eval.legibility;
        q.eval.noiseSum += run.eval.noise;
        q.eval.compositeSum += run.eval.composite;
      }
    }

    if (run.draftJudge) {
      accumulateDraftJudgeSteps(q, run.draftJudge);
      const { angleId, instruction, temperatureKey } = resolveWinningDraftMeta(run.draftJudge);
      if (temperatureKey) {
        const tempBucket = q.draftTemperatures ?? (q.draftTemperatures = {});
        tempBucket[temperatureKey] = (tempBucket[temperatureKey] ?? 0) + 1;
      }
      if (angleId) {
        const existing = q.draftAngles[angleId];
        if (existing) {
          existing.wins += 1;
          if (!existing.instruction && instruction) {
            existing.instruction = instruction;
          }
          if (temperatureKey) {
            const byTemp = existing.byTemperature ?? (existing.byTemperature = {});
            byTemp[temperatureKey] = (byTemp[temperatureKey] ?? 0) + 1;
          }
        } else {
          q.draftAngles[angleId] = {
            wins: 1,
            instruction,
            ...(temperatureKey ? { byTemperature: { [temperatureKey]: 1 } } : {}),
          };
        }
      }
    }

    if (run.regeneration) {
      const r = run.regeneration;
      if (r.status === "done") q.regeneration.done += 1;
      else if (r.status === "skipped") q.regeneration.skipped += 1;
      else if (r.status === "failed") q.regeneration.failed += 1;

      if (r.mode === "surgical") q.regeneration.surgical += 1;
      else if (r.mode === "deep") q.regeneration.deep += 1;

      if (r.usedFullBundle) q.regeneration.usedFullBundle += 1;

      if (isRecord(r.diff)) {
        const before = r.diff.antiCountBefore;
        const after = r.diff.antiCountAfter;
        if (typeof before === "number" && Number.isFinite(before) && typeof after === "number" && Number.isFinite(after)) {
          q.regeneration.antiDeltaSum += after - before;
          q.regeneration.antiDeltaCount += 1;
        }
        const editRatio = r.diff.editRatio;
        if (typeof editRatio === "number" && Number.isFinite(editRatio)) {
          q.regeneration.editRatioSum += editRatio;
          q.regeneration.editRatioCount += 1;
        }
      }
    }

    if (run.punctuation) {
      const p = run.punctuation;
      if (p.status === "done") q.punctuation.done += 1;
      else if (p.status === "clean") q.punctuation.clean += 1;
      else if (p.status === "failed") q.punctuation.failed += 1;

      if (typeof p.errorCount === "number" && Number.isFinite(p.errorCount)) {
        q.punctuation.errorCountSum += p.errorCount;
      }
      if (typeof p.score === "number" && Number.isFinite(p.score)) {
        q.punctuation.scoreSum += p.score;
        q.punctuation.scoreCount += 1;
      }
      if (typeof p.durationMs === "number" && Number.isFinite(p.durationMs) && p.durationMs >= 0) {
        q.punctuation.durationSumMs += Math.round(p.durationMs);
        q.punctuation.durationCount += 1;
      }
    }

    // 5. Агрегация по promptConfigHash
    const cfgHash = run.promptConfigHash && run.promptConfigHash.trim() ? run.promptConfigHash.trim() : "unknown";
    const createdIso = run.createdAt.toISOString();
    let cfg: PromptConfigRollupBucket | undefined = bucket.promptConfigsJson[cfgHash];
    if (!cfg) {
      cfg = {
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
        firstRunAt: createdIso,
        lastRunAt: createdIso,
        sampleRunId: run.id,
      };
      bucket.promptConfigsJson[cfgHash] = cfg;
    }

    cfg.runs += 1;
    if (run.status === "generated") cfg.generated += 1;
    else cfg.failed += 1;
    cfg.totalCost = roundUsd(cfg.totalCost + runTotalCost);
    cfg.goodCost = roundUsd(cfg.goodCost + runGoodCost);
    cfg.wastedCost = roundUsd(cfg.wastedCost + runWastedCost);
    if (validDurationMs !== null) {
      cfg.durationSumMs += validDurationMs;
      cfg.durationCount += 1;
    }
    if (run.validation) {
      const v = run.validation.verdict;
      if (v === "pass" || v === "warn" || v === "fail") cfg.verdicts[v] += 1;
      else cfg.verdicts.none += 1;
    }
    cfg.checkerScoreSum += runCheckerScoreSum;
    cfg.checkerScoreCount += runCheckerScoreCount;
    for (const code of runIssueCodes) {
      cfg.topIssues[code] = (cfg.topIssues[code] ?? 0) + 1;
    }
    if (createdIso < cfg.firstRunAt) cfg.firstRunAt = createdIso;
    if (createdIso >= cfg.lastRunAt) {
      cfg.lastRunAt = createdIso;
      cfg.sampleRunId = run.id;
    }
  }

  return [...buckets.values()];
}
