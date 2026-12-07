// Оркестратор eval: tracker → judge → report. Ничего не дублирует из воронки — читает BundleResult + trace.
// Единственный гейт EVAL_KIT_ENABLED — здесь: выключено → возвращает null (тихий skip, ничего не пишем).
// Одна запись на прогон: файл-отчёт + строка EvalRun в БД (снимок всегда; метрики — при успехе judge).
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
  // Гейт: eval выключен и не форсирован → тихий skip (null), ничего не пишем, judge не зовём.
  if (!config.EVAL_KIT_ENABLED && !opts.force) return null;

  const date = new Date();
  const snapshot = buildTrackerSnapshot(result, trace, date);

  // Judge. Сбой (обе модели/транспорт/JSON/лимит/валидация) НЕ роняет retrieve.
  let report = null;
  let judgeError: string | null = null;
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
    console.error(`[eval] bundle judge failed: ${judgeError}`);
  }

  // Одна запись: файл-отчёт + строка EvalRun (снимок всегда; метрики при успехе).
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
      cost: 0,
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