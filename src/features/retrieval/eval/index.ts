// Оркестратор eval: tracker → judge → final. Ничего не дублирует из воронки — читает BundleResult + trace.
// Порядок записи: tracker (всегда) → judge → final (только при успехе judge).
// Единственный гейт EVAL_KIT_ENABLED — здесь: выключено → возвращаем null (тихий skip, ничего не пишем).
import { config } from "../../../config/env";
import { JUDGE_PROMPT_VERSION } from "./config";
import { judgeBundle, type JudgeDeps } from "./judge";
import { toMetrics } from "./metrics";
import { buildTrackerSnapshot, writeTracker } from "./tracker";
import { writeFinal } from "./final";
import type { BundleResult } from "../types/retrieval.types";
import type { EvalResult, Trace } from "./types";

export async function evalRetrieve(
  result: BundleResult,
  trace: Trace | null = null,
  deps: JudgeDeps = {},
): Promise<EvalResult | null> {
  // Единственный гейт: eval выключен → тихий skip (null), tracker/final не пишем, judge не зовём.
  if (!config.EVAL_KIT_ENABLED) return null;

  const date = new Date();

  // 1. Tracker — пишется первым и всегда (тихий skip внутри, если папка недоступна).
  const snapshot = buildTrackerSnapshot(result, trace, date);
  const trackerPath = await writeTracker(snapshot);

  // 2. Judge. Сбой (обе модели/транспорт/JSON/лимит/валидация) НЕ роняет retrieve.
  let judge;
  try {
    judge = await judgeBundle(result, trace, deps);
  } catch (e) {
    console.error(`[eval] bundle judge failed: ${(e as Error).message}`);
    return {
      ok: false,
      metrics: null,
      reasoning: null,
      judgeModel: null,
      error: (e as Error).message,
      trackerPath,
      finalPath: null,
    };
  }

  // 3. Final — tracker + 5 метрик + разбор.
  const metrics = toMetrics(judge.answer);
  const finalPath = await writeFinal({
    tracker: snapshot,
    metrics,
    reasoning: judge.answer.reasoning,
    judgeModel: judge.model,
    promptVersion: JUDGE_PROMPT_VERSION,
  });

  return {
    ok: true,
    metrics,
    reasoning: judge.answer.reasoning,
    judgeModel: judge.model,
    error: null,
    trackerPath,
    finalPath,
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