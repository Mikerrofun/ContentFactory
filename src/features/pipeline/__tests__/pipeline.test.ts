import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "../index";
import type { BundleResult } from "@/features/retrieval";
import type { GenerationResult } from "@/features/generation/BodyGeneration/types/generation.types";
import type { PipelineDeps } from "../types";

function bundle(topic: string | null, format: string | null): BundleResult {
  return {
    context: "ctx",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "t", topic, pillars: [], sScheme: null, closingType: null, format, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: { typeCoverage: 0, nearDupSurvived: 0 },
  };
}

const genOut = { generatedPostId: "post1", title: "T", body: "Тело поста", model: "m", fallback: false };

const runDeps = () => ({
  createRun: async () => "run1",
  updateRun: async () => {},
  saveBundle: async () => {},
});

const deps = (): PipelineDeps => ({
  pickAnchor: async () => "anc",
  retrieve: async () => bundle("тема", "A"),
  eval: async () => ({}),
  runGeneration: async () => genOut,
  ...runDeps(),
});

test("runPipeline: порядок pick → createRun → retrieve → saveBundle → eval → generation", async () => {
  const calls: string[] = [];
  const out = await runPipeline("PROOF", {
    pickAnchor: async (p) => { calls.push(`pick:${p}`); return "anc1"; },
    createRun: async (m) => { calls.push(`createRun:${m.anchorId}`); return "run1"; },
    retrieve: async ({ anchorId }) => { calls.push(`retrieve:${anchorId}`); return bundle("тема", "A"); },
    saveBundle: async (id) => { calls.push(`saveBundle:${id}`); },
    updateRun: async (id, patch) => { calls.push(`updateRun:${patch.status ?? "-"}:${id}`); },
    eval: async () => { calls.push("eval"); return {}; },
    runGeneration: async (input) => { calls.push(`generation:${input.pillar}`); return { ...genOut, generatedPostId: "post1" }; },
  });
  assert.deepEqual(
    calls.filter((c) => !c.startsWith("updateRun")),
    ["pick:PROOF", "createRun:anc1", "retrieve:anc1", "saveBundle:run1", "eval", "generation:PROOF"],
  );
  assert.equal(out.id, "post1");
  assert.equal(out.result.title, "T");
  assert.equal(out.result.body, "Тело поста");
});

test("runPipeline: topic/format берутся из якоря, type = pillar lowercase", async () => {
  let genInput: { pillar: string; format: string | null; description: string } | null = null;
  await runPipeline("METHOD", {
    ...deps(),
    retrieve: async () => bundle("тема X", "D"),
    runGeneration: async (input) => { genInput = { pillar: input.pillar, format: input.format, description: input.description }; return { ...genOut, generatedPostId: "post2" }; },
  });
  assert.deepEqual(genInput, { pillar: "METHOD", format: "D", description: "тема X" });
});

test("runPipeline: ошибка retrieval → падаем, run=failed", async () => {
  let reachedGeneration = false;
  let failed: string | null = null;
  await assert.rejects(
    runPipeline("TRUST", {
      ...deps(),
      retrieve: async () => { throw new Error("retrieval boom"); },
      updateRun: async (_id, patch) => { if (patch.status === "failed") failed = patch.error ?? null; },
      runGeneration: async () => { reachedGeneration = true; return genOut; },
    }),
    /retrieval boom/,
  );
  assert.equal(reachedGeneration, false);
  assert.equal(failed, "retrieval boom");
});

test("runPipeline: пустой topic → description пустая строка", async () => {
  let desc = "x";
  await runPipeline("HUMAN", {
    ...deps(),
    retrieve: async () => bundle(null, null),
    runGeneration: async (input) => { desc = input.description; return { ...genOut, generatedPostId: "post4" }; },
  });
  assert.equal(desc, "");
});

test("runPipeline: цена eval пишется в систему (recordCost), в события cost не попадает", async () => {
  const recorded: Array<[string, string, number]> = [];
  const events: Array<Record<string, unknown>> = [];
  await runPipeline("PROOF", {
    ...deps(),
    eval: async () => ({ ok: true, metrics: null, reasoning: null, judgeModel: null, error: null, cost: 0.42 }),
    recordCost: async (runId, step, cost) => { recorded.push([runId, step, cost]); },
    onEvent: (evt) => { events.push(evt as unknown as Record<string, unknown>); },
  });
  assert.deepEqual(recorded, [["run1", "eval", 0.42]]);
  for (const e of events) {
    assert.equal("cost" in e, false, `событие ${String(e.type)} не должно нести cost`);
    assert.equal("totalCost" in e, false, `событие ${String(e.type)} не должно нести totalCost`);
  }
});

test("runPipeline: recordCost пробрасывается в Generation (шаги пишут сами)", async () => {
  const recorded: Array<[string, number]> = [];
  let seenRecordCost: unknown = null;
  await runPipeline("PROOF", {
    ...deps(),
    eval: async () => ({ cost: 0 }),
    recordCost: async (_runId, step, cost) => { recorded.push([step, cost]); },
    runGeneration: async (_input, gdeps) => {
      seenRecordCost = typeof gdeps?.recordCost;
      await gdeps?.recordCost?.("drafts", 0.07);
      return genOut;
    },
  });
  assert.equal(seenRecordCost, "function");
  // Eval идёт параллельно с генерацией — порядок записи цен не гарантирован.
  assert.deepEqual([...recorded].sort(), [["drafts", 0.07], ["eval", 0]].sort());
});

test("runPipeline: частичная цена eval (сбой judge → cost>0) всё равно пишется", async () => {
  const recorded: Array<[string, number]> = [];
  await runPipeline("PROOF", {
    ...deps(),
    eval: async () => ({ ok: false, metrics: null, reasoning: null, judgeModel: null, error: "boom", cost: 0.11 }),
    recordCost: async (_runId, step, cost) => { recorded.push([step, cost]); },
  });
  assert.deepEqual(recorded, [["eval", 0.11]]);
});

test("normalizeStepCosts: null/мусор → {}, невалидные значения отбрасываются", async () => {
  const { normalizeStepCosts } = await import("../lib/pipeline-run");
  assert.deepEqual(normalizeStepCosts(null), {});
  assert.deepEqual(normalizeStepCosts(undefined), {});
  assert.deepEqual(normalizeStepCosts("x"), {});
  assert.deepEqual(normalizeStepCosts([1, 2]), {});
  assert.deepEqual(
    normalizeStepCosts({ eval: 0.1, cleaned: -1, judge: "x", title: Number.NaN, drafts: 0 }),
    { eval: 0.1, drafts: 0 },
  );
  assert.deepEqual(normalizeStepCosts({ bundle: 5, eval: 1 }), { eval: 1 });
});

test("runPipeline: результат содержит тело и заголовок из generation", async () => {
  const out = await runPipeline("PROOF", {
    ...deps(),
    runGeneration: async () => ({ generatedPostId: "p", title: "Заголовок", body: "тело", model: "bm", fallback: true }),
  });
  const r: GenerationResult = out.result;
  assert.equal(r.title, "Заголовок");
  assert.equal(r.body, "тело");
  assert.equal(r.model, "bm");
  assert.equal(r.fallback, true);
});