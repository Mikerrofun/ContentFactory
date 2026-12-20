import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "../index";
import type { BundleResult } from "@/features/retrieval";
import type { GenerationResult } from "@/features/generation/BodyGeneration/types/generation.types";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { PipelineDeps } from "../types";

const okEval = (cost = 0): EvalResult => ({
  ok: true,
  metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
  reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
  judgeModel: "m",
  error: null,
  reportPath: "report.md",
  cost,
});

function bundle(topic: string | null, format: string | null): BundleResult {
  return {
    context: "ctx",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "t", topic, pillars: [], sScheme: null, closingType: null, format, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: {
      typeCoverage: 0,
      perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };
}

const genOut = { generatedPostId: "post1", body: "Тело поста", model: "m", fallback: false };

const titleOut = (title = "T", cost = 0) => ({
  title,
  model: "title-m",
  fallback: false,
  files: [{ name: "title-skill", version: "1" }],
  cost,
});

const runDeps = () => ({
  createRun: async () => "run1",
  updateRun: async () => {},
  saveBundle: async () => {},
  recordCost: async () => {},
  loadTitleFiles: async () => new Map<string, string>(),
  loadTitleRefs: async () => [{ name: "title-skill", version: "1" }],
  savePostTitle: async () => {},
});

const deps = (): PipelineDeps => ({
  pickAnchor: async () => "anc",
  retrieve: async () => bundle("тема", "A"),
  eval: async () => okEval(),
  runGeneration: async () => genOut,
  // Shadow-мок: без него в прогон протекает реальный runValidation (цена validation в costs).
  // Как настоящий оркестратор, мок сам пишет цену через переданные deps.
  runValidation: async (_input, vdeps) => {
    await vdeps?.recordCost?.("validation", 0);
    return {
      validationRunId: "vr-test",
      passport: null,
      metrics: null,
      model: "analyst-mock",
      cost: 0,
      error: null,
      checks: [],
      verdict: null,
    };
  },
  runPunctuation: async () => ({
    punctuationRunId: null,
    status: "clean",
    correctedText: null,
    diff: null,
    errorCount: 0,
    score: 1,
    durationMs: 1,
    model: "punct-mock",
    promptVersion: "1.0.0",
    cost: 0,
    attempts: 1,
    error: null,
  }),
  generateTitle: async () => titleOut("T", 0),
  ...runDeps(),
});

test("runPipeline: порядок pick → createRun → retrieve → saveBundle → eval → generation → validation → regeneration → punctuation → title → savePostTitle", async () => {
  const calls: string[] = [];
  const events: Array<{ type: string; [key: string]: unknown }> = [];
  let seenPunctuationInput = "";
  let titleInputBody = "";
  const out = await runPipeline("PROOF", {
    pickAnchor: async (p) => { calls.push(`pick:${p}`); return "anc1"; },
    createRun: async (m) => { calls.push(`createRun:${m.anchorId}`); return "run1"; },
    retrieve: async ({ anchorId }) => { calls.push(`retrieve:${anchorId}`); return bundle("тема", "A"); },
    saveBundle: async (id) => { calls.push(`saveBundle:${id}`); },
    updateRun: async (id, patch) => { calls.push(`updateRun:${patch.status ?? "-"}:${id}`); },
    eval: async () => { calls.push("eval"); return okEval(); },
    runGeneration: async (input) => { calls.push(`generation:${input.pillar}`); return { ...genOut, generatedPostId: "post1" }; },
    runValidation: async () => {
      calls.push("validation");
      return {
        validationRunId: "vr1",
        passport: null,
        metrics: null,
        model: "analyst-m",
        cost: 0,
        error: null,
        checks: [],
        verdict: "warn",
        summary: {
          round: 1,
          inputCount: 1,
          issues: [],
          dropped: [],
          degraded: false,
          error: null,
          model: "synth-m",
          cost: 0,
          promptVersion: "1",
          attempts: 1,
        },
      };
    },
    runRegeneration: async () => {
      calls.push("regeneration");
      return {
        regenerationRunId: "reg1",
        status: "done",
        mode: "surgical",
        usedFullBundle: false,
        oldText: "Тело поста",
        regeneratedText: "Перегенерированное тело",
        diff: null,
        inputIssues: [],
        bestExampleIds: [],
        model: "regen-m",
        promptVersion: "1",
        cost: 0.02,
        attempts: 1,
        error: null,
      };
    },
    runPunctuation: async (input) => {
      calls.push("punctuation");
      seenPunctuationInput = input.text;
      return {
        punctuationRunId: null,
        status: "done",
        correctedText: "Вычитанное перегенерированное тело",
        diff: null,
        errorCount: 1,
        score: 0.96,
        durationMs: 5,
        model: "punct-m",
        promptVersion: "1.0.0",
        cost: 0.005,
        attempts: 1,
        error: null,
      };
    },
    loadTitleFiles: async () => new Map<string, string>(),
    loadTitleRefs: async () => [{ name: "title-skill", version: "1" }],
    generateTitle: async (input) => {
      calls.push("title");
      titleInputBody = input.body;
      return titleOut("Итоговый заголовок", 0.01);
    },
    savePostTitle: async (id, title) => { calls.push(`savePostTitle:${id}:${title}`); },
    recordCost: async () => {},
    onEvent: (evt) => { events.push(evt as unknown as { type: string; [key: string]: unknown }); },
  });
  assert.deepEqual(
    calls.filter((c) => !c.startsWith("updateRun")),
    [
      "pick:PROOF",
      "createRun:anc1",
      "retrieve:anc1",
      "saveBundle:run1",
      "eval",
      "generation:PROOF",
      "validation",
      "regeneration",
      "punctuation",
      "title",
      "savePostTitle:post1:Итоговый заголовок",
    ],
  );
  assert.ok(
    calls.indexOf("savePostTitle:post1:Итоговый заголовок") < calls.indexOf("updateRun:generated:run1"),
    "PipelineRun.status=generated должен ставиться только после savePostTitle",
  );
  assert.equal(seenPunctuationInput, "Перегенерированное тело");
  assert.equal(titleInputBody, "Вычитанное перегенерированное тело");
  assert.equal(out.id, "post1");
  assert.equal(out.result.title, "Итоговый заголовок");
  assert.equal(out.result.body, "Вычитанное перегенерированное тело");

  const types = events.map((e) => e.type);
  assert.ok(types.indexOf("regenerated") < types.indexOf("punctuated"));
  assert.ok(types.indexOf("punctuated") < types.indexOf("title"));
  assert.ok(types.indexOf("title") < types.indexOf("done"));
  const doneEvt = events.find((e) => e.type === "done");
  assert.equal(doneEvt?.title, "Итоговый заголовок");
  assert.equal(doneEvt?.body, "Вычитанное перегенерированное тело");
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

test("runPipeline: цена eval пишется в систему (recordCost), в события cost не попадает; evalContext проброшен в generation", async () => {
  const recorded: Array<[string, string, number]> = [];
  const events: Array<Record<string, unknown>> = [];
  let seenEvalContext: unknown = null;
  await runPipeline("PROOF", {
    ...deps(),
    eval: async () => okEval(0.42),
    runGeneration: async (input) => {
      seenEvalContext = input.evalContext;
      return genOut;
    },
    recordCost: async (runId, step, cost) => { recorded.push([runId, step, cost]); },
    onEvent: (evt) => { events.push(evt as unknown as Record<string, unknown>); },
  });
  // validation-мок из фабрики deps пишет свою цену (0), punctuation и title — в конце пайплайна.
  assert.deepEqual(recorded, [["run1", "eval", 0.42], ["run1", "validation", 0], ["run1", "punctuation", 0], ["run1", "title", 0]]);
  // В cleaner уходит только смысловая часть: metrics + reasoning, без judgeModel/cost/reportPath.
  assert.deepEqual(seenEvalContext, {
    metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
    reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
  });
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
    eval: async () => okEval(0),
    recordCost: async (_runId, step, cost) => { recorded.push([step, cost]); },
    runGeneration: async (_input, gdeps) => {
      seenRecordCost = typeof gdeps?.recordCost;
      await gdeps?.recordCost?.("drafts", 0.07);
      return genOut;
    },
  });
  assert.equal(seenRecordCost, "function");
  // Eval пишется до генерации, validation, punctuation и title — после; порядок не гарантирован.
  assert.deepEqual([...recorded].sort(), [["drafts", 0.07], ["eval", 0], ["punctuation", 0], ["title", 0], ["validation", 0]].sort());
});

test("runPipeline: сбой eval → цена пишется, generation не вызвана, run=failed", async () => {
  const recorded: Array<[string, number]> = [];
  let reachedGeneration = false;
  let failed: string | null = null;
  await assert.rejects(
    runPipeline("PROOF", {
      ...deps(),
      eval: async () => ({ ok: false, metrics: null, reasoning: null, judgeModel: null, error: "boom", reportPath: "r.md", cost: 0.11 }),
      updateRun: async (_id, patch) => { if (patch.status === "failed") failed = patch.error ?? null; },
      recordCost: async (_runId, step, cost) => { recorded.push([step, cost]); },
      runGeneration: async () => { reachedGeneration = true; return genOut; },
    }),
    /EvalKit-контекста/,
  );
  assert.deepEqual(recorded, [["eval", 0.11]]);
  assert.equal(reachedGeneration, false);
  assert.match(failed ?? "", /EvalKit-контекста/);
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

test("runPipeline: результат содержит тело из generation и заголовок из шага title", async () => {
  const out = await runPipeline("PROOF", {
    ...deps(),
    runGeneration: async () => ({ generatedPostId: "p", body: "тело", model: "bm", fallback: true }),
    generateTitle: async () => titleOut("Заголовок", 0.01),
    recordCost: async () => {},
  });
  const r: GenerationResult = out.result;
  assert.equal(r.title, "Заголовок");
  assert.equal(r.body, "тело");
  assert.equal(r.model, "bm");
  assert.equal(r.fallback, true);
});

test("runPipeline: при skipped/failed перегенерации и падении валидации title получает gen.body", async () => {
  // 1. Валидация упала (Shadow) → regeneration не запускается, title получает gen.body.
  let bodyOnValidationErr = "";
  const outShadow = await runPipeline("PROOF", {
    ...deps(),
    runValidation: async () => { throw new Error("validation boom"); },
    generateTitle: async (input) => {
      bodyOnValidationErr = input.body;
      return titleOut("Заголовок после Shadow", 0.01);
    },
    recordCost: async () => {},
  });
  assert.equal(bodyOnValidationErr, "Тело поста");
  assert.equal(outShadow.result.title, "Заголовок после Shadow");
  assert.equal(outShadow.result.body, "Тело поста");

  // 2. Перегенерация skipped → title получает gen.body.
  let bodyOnSkipped = "";
  const outSkipped = await runPipeline("PROOF", {
    ...deps(),
    runValidation: async () => ({
      validationRunId: "vr-skip",
      passport: null,
      metrics: null,
      model: "m",
      cost: 0,
      error: null,
      checks: [],
      verdict: "pass",
      summary: {
        round: 1,
        inputCount: 0,
        issues: [],
        dropped: [],
        degraded: false,
        error: null,
        model: "synth",
        cost: 0,
        promptVersion: "1",
        attempts: 1,
      },
    }),
    runRegeneration: async () => ({
      regenerationRunId: "reg-skip",
      status: "skipped",
      mode: null,
      usedFullBundle: false,
      oldText: "Тело поста",
      regeneratedText: null,
      diff: null,
      inputIssues: [],
      bestExampleIds: [],
      model: null,
      promptVersion: null,
      cost: 0,
      attempts: 0,
      error: null,
    }),
    generateTitle: async (input) => {
      bodyOnSkipped = input.body;
      return titleOut("Заголовок после skipped", 0.01);
    },
    recordCost: async () => {},
  });
  assert.equal(bodyOnSkipped, "Тело поста");
  assert.equal(outSkipped.result.title, "Заголовок после skipped");

  // 3. Перегенерация skipped, но punctuation упал → title и DoneEvent получают исходный gen.body.
  let punctSeen = "";
  let bodyOnPunctFail = "";
  const events: Array<{ type: string; body?: string }> = [];
  const outPunctFail = await runPipeline("PROOF", {
    ...deps(),
    runPunctuation: async (input) => {
      punctSeen = input.text;
      throw new Error("punctuation boom");
    },
    generateTitle: async (input) => {
      bodyOnPunctFail = input.body;
      return titleOut("Заголовок после punct fail", 0.01);
    },
    onEvent: (evt) => { events.push(evt as unknown as { type: string; body?: string }); },
    recordCost: async () => {},
  });
  assert.equal(punctSeen, "Тело поста");
  assert.equal(bodyOnPunctFail, "Тело поста");
  assert.equal(outPunctFail.result.body, "Тело поста");
  assert.equal(outPunctFail.punctuation?.status, "failed");
  const doneEvt = events.find((e) => e.type === "done");
  assert.equal(doneEvt?.body, "Тело поста");
});

test("runPipeline: сбой generateTitle → частичная цена title пишется, run=failed, error.step=title", async () => {
  const recorded: Array<[string, number]> = [];
  const events: Array<{ type: string; step?: string; message?: string }> = [];
  const statuses: string[] = [];
  let savedTitleCalled = false;

  await assert.rejects(
    runPipeline("PROOF", {
      ...deps(),
      chat: async () => ({ text: "", model: "m", fallback: false, cost: 0.015 }),
      generateTitle: async (_input, chat) => {
        await chat([{ role: "user", content: "attempt 1" }]);
        await chat([{ role: "user", content: "attempt 2" }]);
        throw new Error("title: не удалось получить валидный заголовок за 3 попыток");
      },
      savePostTitle: async () => { savedTitleCalled = true; },
      recordCost: async (_id, step, cost) => { recorded.push([step, cost]); },
      updateRun: async (_id, patch) => {
        if (patch.status) statuses.push(patch.status);
      },
      onEvent: (evt) => { events.push(evt as unknown as { type: string; step?: string; message?: string }); },
    }),
    /не удалось получить валидный заголовок/,
  );

  assert.equal(savedTitleCalled, false);
  const titleCost = recorded.find(([step]) => step === "title");
  assert.ok(titleCost, "частичная цена шага title должна быть записана");
  assert.ok(Math.abs(titleCost[1] - 0.03) < 1e-9, `ожидали 0.03, получили ${titleCost[1]}`);
  assert.equal(statuses.includes("generated"), false, "упавший на title прогон не должен получать status=generated");
  assert.equal(statuses[statuses.length - 1], "failed");
  const errEvt = events.find((e) => e.type === "error");
  assert.ok(errEvt);
  assert.equal(errEvt.step, "title");
});