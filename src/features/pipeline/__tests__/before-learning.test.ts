// Точечные unit-тесты инвариантов Этапа 0 (BeforeLearningNavigationPlan §6):
// 1) StepCostsMap (обратная совместимость, совмещение PipelineRun + ValidationRun, отсутствие двойного сложения onCost);
// 2) Ошибки и строгость Варианта А (Validation/Regeneration → failed без дублирования валидации; Punctuation → fatal=false + finalBody).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  flattenStepCosts,
  mergePipelineAndValidationCosts,
  normalizeStepCostsMap,
  sumStepCosts,
} from "@/shared/lib/costs";
import { chatWithFallback } from "@/shared/lib/llm";
import { runPipeline } from "../index";
import type { BundleResult } from "@/features/retrieval";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { PipelineDeps } from "../types";
import type { CreateRunMeta, UpdateRunPatch } from "../lib/pipeline-run";

test("StepCostsMap: обратная совместимость плоских чисел и StepCostEntry + merge PipelineRun и ValidationRun", () => {
  // Старый плоский формат
  const legacy = { eval: 0.01, drafts: 0.05, validation: 0.03 };
  assert.equal(Math.abs(sumStepCosts(legacy) - 0.09) < 1e-9, true);
  assert.deepEqual(flattenStepCosts(legacy), { eval: 0.01, drafts: 0.05, validation: 0.03 });

  // Новый формат StepCostEntry (одинаковый для PipelineRun.costs и ValidationRun.costs)
  const pipelineCosts = {
    eval: { cost: 0.002, model: "deepseek", fallback: false, attempts: 1, durationMs: 1200 },
    drafts: {
      cost: 0.03,
      fallback: false,
      attempts: 3,
      durationMs: 25000,
      slots: {
        "1": { cost: 0.01, model: "m1", fallback: false, attempts: 1, durationMs: 20000 },
        "2": { cost: 0.01, model: "m2", fallback: false, attempts: 1, durationMs: 22000 },
        "3": { cost: 0.01, model: "m1", fallback: false, attempts: 1, durationMs: 25000 },
      },
    },
    title: { cost: 0.001, model: "gpt", fallback: false, attempts: 1, durationMs: 900 },
  };
  const validationCosts = {
    analyst: { cost: 0.004, model: "gpt", fallback: false, attempts: 1, durationMs: 8000 },
    groundedness: {
      cost: 0.006,
      fallback: true,
      attempts: 3,
      durationMs: 12000,
      slots: {
        A: { cost: 0.002, model: "gpt", fallback: false, attempts: 1, durationMs: 10000 },
        B: { cost: 0.004, model: "glm", fallback: true, attempts: 2, durationMs: 12000 },
      },
    },
  };

  const normPipe = normalizeStepCostsMap(pipelineCosts);
  assert.equal(normPipe.drafts?.slots?.["2"]?.model, "m2");
  assert.ok(Math.abs(sumStepCosts(validationCosts) - 0.01) < 1e-9);

  // Совмещение PipelineRun.costs + sumStepCosts(ValidationRun.costs)
  const merged = mergePipelineAndValidationCosts(pipelineCosts, validationCosts);
  assert.deepEqual(merged, { eval: 0.002, drafts: 0.03, title: 0.001, validation: 0.01 });

  // Fallback для исторических прогонов (ValidationRun.costs === null -> остаётся старый PipelineRun.costs.validation)
  const mergedLegacy = mergePipelineAndValidationCosts(legacy, null);
  assert.deepEqual(mergedLegacy, { eval: 0.01, drafts: 0.05, validation: 0.03 });
});

test("chatWithFallback: onCost учитывает сгоревшую попытку primary при переходе на fallback строго без двойного сложения", async () => {
  const costs: number[] = [];
  const res = await chatWithFallback([{ role: "user", content: "ping" }], {
    responseFormat: { type: "json_object" },
    retryAttempts: 1,
    onCost: (c) => costs.push(c),
    // primary вернул битый JSON, но сжёг $0.007 → переход на fallback ($0.004)
    primary: async () => ({ text: "не json", model: "p", fallback: false, cost: 0.007 }),
    fallback: async () => ({ text: '{"ok":true}', model: "fb", fallback: true, cost: 0.004 }),
  });

  assert.equal(res.fallback, true);
  assert.deepEqual(costs, [0.007, 0.004]);
  const total = costs.reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(total - 0.011) < 1e-9, `ожидали 0.011 без двойного сложения, получили ${total}`);
});

function makeBundle(): BundleResult {
  return {
    context: "ctx",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: {
      id: "A",
      profile: {
        id: "A",
        type: "knowledge",
        text: "t",
        topic: "тема",
        pillars: [],
        sScheme: null,
        closingType: null,
        format: "A",
        fearClosed: [],
        markers: null,
        emotion: null,
        depletion: 0,
        embedding: null,
        factEmbeddings: null,
      },
    },
    proxy: {
      typeCoverage: 0,
      perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };
}

const okEval: EvalResult = {
  ok: true,
  metrics: { coherence: 3, coverage: 3, legibility: 3, noise: 3, composite: 3 },
  reasoning: { coherence: "ok", coverage: "ok", legibility: "ok", noise: "ok" },
  judgeModel: "eval-m",
  error: null,
  cost: 0.001,
  fallback: false,
  attempts: 1,
};

function makeBaseDeps(): PipelineDeps {
  return {
    source: "cron",
    modelProfile: "claudehub",
    warmupPromptCache: async () => ({
      generation: { Body_Base_Prompt: 1, VOICE: 5 },
      validation: { Eval_Judge_Prompt: 1 },
    }),
    pickAnchor: async () => "anc",
    retrieve: async () => makeBundle(),
    eval: async () => okEval,
    saveBundle: async () => {},
    recordCost: async () => {},
    runGeneration: async () => ({ generatedPostId: "gp1", body: "Сырой пост G7", model: "gen-m", fallback: false }),
    runValidation: async () => ({
      validationRunId: "val1",
      passport: null,
      metrics: null,
      model: "val-m",
      cost: 0.02,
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
        model: null,
        cost: 0,
        promptVersion: null,
        attempts: 0,
      },
    }),
    runRegeneration: async () => ({
      regenerationRunId: "reg1",
      status: "done",
      mode: "surgical",
      usedFullBundle: false,
      oldText: "Сырой пост G7",
      regeneratedText: "Текст после перегенерации",
      diff: null,
      inputIssues: [],
      bestExampleIds: [],
      model: "regen-m",
      fallback: false,
      promptVersion: "5",
      cost: 0.01,
      attempts: 1,
      error: null,
    }),
    runPunctuation: async () => ({
      punctuationRunId: "p1",
      status: "done",
      correctedText: "Итоговый текст после пунктуации",
      diff: null,
      errorCount: 1,
      score: 0.99,
      durationMs: 120,
      model: "punct-m",
      fallback: false,
      promptVersion: "2",
      cost: 0.002,
      attempts: 1,
      error: null,
    }),
    loadTitleFiles: async () => new Map(),
    loadTitleRefs: async () => [],
    generateTitle: async () => ({ title: "Итоговый заголовок", model: "title-m", fallback: false, files: [], cost: 0.001 }),
    savePostTitle: async () => {},
  };
}

test("BeforeLearning: успешный прогон фиксирует promptSnapshot, source, modelProfile, finalTitle, finalBody и durationMs", async () => {
  let createdMeta: CreateRunMeta | null = null;
  let finalPatch: UpdateRunPatch | null = null;

  await runPipeline("PROOF", {
    ...makeBaseDeps(),
    createRun: async (meta) => {
      createdMeta = meta;
      return "run_ok";
    },
    updateRun: async (_id, patch) => {
      if (patch.status === "generated") finalPatch = patch;
    },
  });

  assert.equal(createdMeta!.source, "cron");
  assert.equal(createdMeta!.modelProfile, "claudehub");
  assert.deepEqual(createdMeta!.promptSnapshot, {
    generation: { Body_Base_Prompt: 1, VOICE: 5 },
    validation: { Eval_Judge_Prompt: 1 },
  });
  assert.equal(finalPatch!.finalTitle, "Итоговый заголовок");
  assert.equal(finalPatch!.finalBody, "Итоговый текст после пунктуации");
  assert.equal(typeof finalPatch!.durationMs, "number");
  assert.ok(finalPatch!.finishedAt instanceof Date);
});

test("BeforeLearning строгость: падение Punctuation сохраняет finalBody и пишет fatal=false; падение Regeneration → failed без finalBody", async () => {
  // 1. Punctuation упала → прогон generated, finalBody = textBeforePunctuation, в stepErrors fatal=false
  let okPatch: UpdateRunPatch | null = null;
  const out = await runPipeline("PROOF", {
    ...makeBaseDeps(),
    createRun: async () => "run_punct_fail",
    updateRun: async (_id, patch) => {
      if (patch.status === "generated") okPatch = patch;
    },
    runPunctuation: async () => ({
      punctuationRunId: "p_fail",
      status: "failed",
      correctedText: null,
      diff: null,
      errorCount: 0,
      score: null,
      durationMs: 50,
      model: "qwen",
      fallback: false,
      promptVersion: "2",
      cost: 0.001,
      attempts: 3,
      error: "Idle timeout",
    }),
  });
  assert.equal(out.result.body, "Текст после перегенерации");
  assert.equal(okPatch!.finalBody, "Текст после перегенерации");
  assert.ok(okPatch!.stepErrors?.some((e) => e.step === "punctuation" && e.fatal === false));

  // 2. Regeneration вернула status="failed" → PipelineRun=failed, finalBody нет, fatal=true в stepErrors
  let failPatch: UpdateRunPatch | null = null;
  await assert.rejects(
    runPipeline("PROOF", {
      ...makeBaseDeps(),
      createRun: async () => "run_regen_fail",
      updateRun: async (_id, patch) => {
        if (patch.status === "failed") failPatch = patch;
      },
      runRegeneration: async () => ({
        regenerationRunId: "reg_fail",
        status: "failed",
        mode: "surgical",
        usedFullBundle: false,
        oldText: "Сырой пост G7",
        regeneratedText: null,
        diff: null,
        inputIssues: [],
        bestExampleIds: [],
        model: "regen-m",
        fallback: false,
        promptVersion: "5",
        cost: 0.01,
        attempts: 3,
        error: "guard rejected",
      }),
    }),
    /guard rejected/,
  );
  assert.equal(failPatch!.status, "failed");
  assert.equal(failPatch!.finalBody, undefined);
  assert.match(failPatch!.error ?? "", /\[regeneration\]/);
  assert.ok(failPatch!.stepErrors?.some((e) => e.step === "regeneration" && e.fatal === true));
});
