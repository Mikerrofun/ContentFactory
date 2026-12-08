// Оркестратор eval: tracker → judge → report + EvalRun.
import { config } from "../../../config/env";
import { JUDGE_PROMPT_VERSION } from "./config";
import { judgeBundle, type JudgeDeps } from "./judge";
import { toMetrics } from "./metrics";
import { buildTrackerSnapshot, writeReport } from "./report";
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

  const date = new Date();
  const snapshot = buildTrackerSnapshot(result, trace, date);

  // Сбой judge не роняет retrieve — отчёт с error + частичная цена.
  let report = null;
  let judgeError: string | null = null;
  let partialCost = 0;
  try {
    const judge = await judgeBundle(result, trace, deps);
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
    partialCost = typeof (e as { cost?: unknown }).cost === "number" ? ((e as { cost: number }).cost) : 0;
    console.error(`[eval] bundle judge failed: ${judgeError}`);
  }


  const reportPath = await writeReport(snapshot, report, judgeError ?? undefined);
  await saveEvalRun(snapshot, report, judgeError ?? undefined, opts.pipelineRunId);

  if (!report) {
    return {
      ok: false,
      metrics: null,
      reasoning: null,
      judgeModel: null,
      error: judgeError,
      reportPath,
      cost: partialCost,
    };
  }
  return {
    ok: true,
    metrics: report.metrics,
    reasoning: report.reasoning,
    judgeModel: report.judgeModel,
    error: null,
    reportPath,
    cost: report.cost,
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