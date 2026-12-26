import { test } from "node:test";
import assert from "node:assert/strict";
import { toEvalRunRow } from "../eval/types";
import type { FinalReport, TrackerSnapshot } from "../eval/types";

const snapshot: TrackerSnapshot = {
  date: "2026-12-01T00:00:00.000Z",
  anchorId: "KNOW-0007",
  composition: { anchor: 1, knowledge: 7, case: 0, fact: 10, best: 3, swipe: 2, audience: 5 },
  counters: {
    recallCore: 71, recallSpices: 20, union: 91, dedup: 85,
    gate: 60, mmr: 12, rerankOut: 12, context: 28,
  },
  truncated: false,
  trace: [{ stage: "recallCore", items: [{ id: "KNOW-0007", type: "knowledge", score: 1 }] }],
  proxy: {
    typeCoverage: 4,
    perType: { knowledge: 7, case: 0, fact: 10, best: 3, swipe: 2, audience: 5 },
    nearDupSurvived: 0,
    paragraphDupSurvived: 1,
  },
};

const report: FinalReport = {
  tracker: snapshot,
  metrics: { coherence: 2, coverage: 2, legibility: 2, noise: 1, composite: 1.75 },
  reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
  judgeModel: "deepseek/deepseek-v4.1-flash-1017",
  promptVersion: "retrieval-eval-judge-v2",
  cost: 0,
};

test("toEvalRunRow: успех — снимок + 4 шкалы + composite + proxy (без cost — цена живёт в PipelineRun.costs), error=false", () => {
  const row = toEvalRunRow(snapshot, report);
  assert.equal(row.anchorId, "KNOW-0007");
  assert.deepEqual(row.trace, snapshot.trace);
  assert.deepEqual(row.proxy, snapshot.proxy);
  assert.equal(row.coherence, 2);
  assert.equal(row.noise, 1);
  assert.equal(row.composite, 1.75);
  assert.equal("cost" in row, false);
  assert.deepEqual(row.reasoning, report.reasoning);
  assert.equal(row.error, false);
  assert.equal(row.errorMsg, undefined);
});

test("toEvalRunRow: сбой judge — снимок сохранён, метрики null, error=true, errorMsg", () => {
  const row = toEvalRunRow(snapshot, null, "обе модели недоступны");
  assert.equal(row.anchorId, "KNOW-0007");
  assert.deepEqual(row.trace, snapshot.trace); // снимок остаётся
  assert.deepEqual(row.proxy, snapshot.proxy); // прокси остаётся
  assert.equal(row.coherence, undefined); // метрик нет
  assert.equal(row.composite, undefined);
  assert.equal(row.error, true);
  assert.equal(row.errorMsg, "обе модели недоступны");
});
