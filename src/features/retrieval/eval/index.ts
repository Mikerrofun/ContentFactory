// Оркестратор eval: tracker → judge → EvalRun (БД).
import { config } from "../../../config/env";
import { JUDGE_PROMPT_VERSION } from "./config";
import { judgeBundle, type JudgeDeps } from "./judge";
import { toMetrics } from "./metrics";
import { buildTrackerSnapshot } from "./report";
import { saveEvalRun } from "./db";
import type { BundleResult } from "../types/retrieval.types";
import type { EvalResult, Trace } from "./types";

export async function evalRetrieve(
  result: BundleResult,
  trace: Trace | null = null,
  deps: JudgeDeps = {},
  opts: { force?: boolean; pipelineRunId?: string | null } = {},
): Promise<EvalResult | null> {

  if (!config.EVAL_KIT_ENABLED && !opts.force) return null;

  const startedAt = Date.now();
  const date = new Date();
  const snapshot = buildTrackerSnapshot(result, trace, date);

  // Сбой judge не роняет retrieve — отчёт с error + частичная цена.
  let report = null;
  let judgeError: string | null = null;
  let partialCost = 0;
  let goodCost = 0;
  let wastedCost = 0;
  let fallback = false;
  let attempts = 0;
  let lastModel: string | null = null;
  try {
    const judge = await judgeBundle(result, trace, deps);
    fallback = judge.fallback;
    attempts = judge.attempts ?? 1;
    lastModel = judge.model;
    goodCost = judge.goodCost ?? judge.cost;
    wastedCost = judge.wastedCost ?? Math.max(0, judge.cost - goodCost);
    report = {
      tracker: snapshot,
      metrics: toMetrics(judge.answer),
      reasoning: judge.answer.reasoning,
      judgeModel: judge.model,
      promptVersion: JUDGE_PROMPT_VERSION,
      cost: judge.cost,
    };
  } catch (e) {
    judgeError = (e as Error).message;
    const errMeta = e as { cost?: unknown; attempts?: unknown; fallback?: unknown; model?: unknown };
    partialCost = typeof errMeta.cost === "number" ? errMeta.cost : 0;
    attempts = typeof errMeta.attempts === "number" ? errMeta.attempts : 0;
    fallback = errMeta.fallback === true;
    lastModel = typeof errMeta.model === "string" ? errMeta.model : null;
    console.error(`[eval] bundle judge failed: ${judgeError}`);
  }

  const durationMs = Date.now() - startedAt;
  await saveEvalRun(snapshot, report, judgeError ?? undefined, opts.pipelineRunId);

  if (!report) {
    return {
      ok: false,
      metrics: null,
      reasoning: null,
      judgeModel: lastModel,
      error: judgeError,
      cost: partialCost,
      goodCost: 0,
      wastedCost: partialCost,
      fallback,
      attempts,
      durationMs,
    };
  }
  return {
    ok: true,
    metrics: report.metrics,
    reasoning: report.reasoning,
    judgeModel: report.judgeModel,
    error: null,
    cost: report.cost,
    goodCost,
    wastedCost,
    fallback,
    attempts,
    durationMs,
  };
}

export type {
  EvalMetrics,
  EvalResult,
  FinalReport,
  JudgeAnswer,
  JudgeResult,
  JudgeScores,
  Trace,
  TraceItem,
  TraceStage,
  TraceStageSnapshot,
  TrackerSnapshot,
} from "./types";