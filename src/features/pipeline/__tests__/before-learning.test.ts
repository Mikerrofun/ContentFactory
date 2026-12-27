// Точечные unit-тесты инвариантов Этапа 0 (BeforeLearningNavigationPlan §6):
// 1) StepCostsMap (обратная совместимость, совмещение PipelineRun + ValidationRun, отсутствие двойного сложения onCost);
// 2) Ошибки и строгость Варианта А (Validation/Regeneration → failed без дублирования валидации; Punctuation → fatal=false + finalBody).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildStepCostEntry,
  flattenStepCosts,
  mergePipelineAndValidationCosts,
  normalizeStepCostsMap,
  sumStepCostBreakdown,
  sumStepCosts,
  type StepCostEntry,
} from "@/shared/lib/costs";
import { normalizeStepErrors } from "@/shared/lib/step-errors";
import { isTransientDbError, withDbRetry } from "@/shared/lib/net/db-retry";
import { PromptStaleSeedError } from "@/features/prompts/lib/prompt-service";
import { runValidation } from "@/features/validation/Validation";
import { chatWithFallback } from "@/shared/lib/llm";
import { runPipeline } from "../index";
import type { BundleResult } from "@/features/retrieval";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { PipelineDeps } from "../types";
import type { CreateRunMeta, UpdateRunPatch } from "../lib/pipeline-run";

test("StepCostsMap: строгий контракт тройной стоимости без legacy-адаптеров + merge PipelineRun и ValidationRun", () => {
  // Старый плоский формат и объекты без goodCost/wastedCost строго отбрасываются
  const legacy = { eval: 0.01, drafts: 0.05, validation: 0.03 };
  assert.equal(sumStepCosts(legacy), 0);
  assert.deepEqual(flattenStepCosts(legacy), {});
  assert.deepEqual(normalizeStepCostsMap({ eval: { cost: 0.01 } }), {});

  // Строгий формат StepCostEntry (одинаковый для PipelineRun.costs и ValidationRun.costs)
  const pipelineCosts = {
    eval: buildStepCostEntry({ totalCost: 0.002, goodCost: 0.002, model: "deepseek", fallback: false, attempts: 1, durationMs: 1200 }),
    drafts: buildStepCostEntry({
      totalCost: 0.03,
      goodCost: 0.025,
      fallback: false,
      attempts: 3,
      durationMs: 25000,
      slots: {
        "1": buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "m1", fallback: false, attempts: 1, durationMs: 20000 }),
        "2": buildStepCostEntry({ totalCost: 0.01, goodCost: 0.005, model: "m2", fallback: false, attempts: 2, durationMs: 22000 }),
        "3": buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "m1", fallback: false, attempts: 1, durationMs: 25000 }),
      },
    }),
    title: buildStepCostEntry({ totalCost: 0.001, goodCost: 0.001, model: "gpt", fallback: false, attempts: 1, durationMs: 900 }),
    // Даже если кто-то передаст validation внутри PipelineRun.costs — merge его игнорирует.
    validation: buildStepCostEntry({ totalCost: 0.99, goodCost: 0.99 }),
  };
  const validationCostsFlat = {
    analyst: buildStepCostEntry({ totalCost: 0.004, goodCost: 0.004, model: "gpt", fallback: false, attempts: 1, durationMs: 8000 }),
    groundedness: buildStepCostEntry({
      totalCost: 0.006,
      goodCost: 0.004,
      model: "gpt + glm",
      fallback: true,
      attempts: 3,
      durationMs: 12000,
    }),
  };

  const normPipe = normalizeStepCostsMap(pipelineCosts);
  assert.equal(normPipe.drafts?.slots?.["2"]?.model, "m2");
  assert.equal(normPipe.drafts?.wastedCost, 0.005);
  assert.ok(Math.abs(sumStepCosts(validationCostsFlat) - 0.01) < 1e-9);
  assert.deepEqual(sumStepCostBreakdown(validationCostsFlat), { cost: 0.01, goodCost: 0.008, wastedCost: 0.002 });

  // Совмещение PipelineRun.costs (7 шагов) + ValidationRun.costs (validation берётся ТОЛЬКО из validationCosts)
  const merged = mergePipelineAndValidationCosts(pipelineCosts, validationCostsFlat);
  assert.deepEqual(merged, { eval: 0.002, drafts: 0.03, title: 0.001, validation: 0.01 });

  // Без ValidationRun.costs ключ validation не появляется (fallback на PipelineRun.costs.validation удалён)
  const mergedWithoutVal = mergePipelineAndValidationCosts(pipelineCosts, null);
  assert.deepEqual(mergedWithoutVal, { eval: 0.002, drafts: 0.03, title: 0.001 });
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

test("ValidationRun.costs: чекеры пишут плоский StepCostEntry без slots + суммарную модель", async () => {
  const sampleText = "Первый абзац текста про доходные сайты.\n\nВторой абзац про личный опыт автора.";
  const validPassport = {
    summary: "Сводка",
    paragraphs: [
      { index: 1, function: "заход", linkToNeighbor: null },
      { index: 2, function: "пример", linkToNeighbor: "продолжение" },
    ],
    claims: [
      { id: "C1", type: "fact", text: "Доходные сайты", quote: "Первый абзац текста про доходные сайты.", paragraphIndex: 0 },
      { id: "C2", type: "fact", text: "Личный опыт", quote: "Второй абзац про личный опыт автора.", paragraphIndex: 1 },
    ],
    numbers: [],
    timeline: [],
    repetitions: [],
    transitions: { openings: ["Первый"], finale: ["Второй"] },
    voiceObservations: [],
    suspicious: [],
  };

  let persistedCosts: Partial<Record<string, StepCostEntry>> | null = null;
  const out = await runValidation(
    {
      text: sampleText,
      pillar: "PROOF",
      topic: "сайты",
      generatedPostId: "gp-flat",
      pipelineRunId: "pr-flat",
      bundleContext: "Фактура: доходные сайты и личный опыт автора.",
    },
    {
      loadMarkerRules: async () => [],
      loadAnalystPrompt: async () => ({ text: "analyst", version: "1" }),
      loadSubAgentsBasePrompt: async () => ({ text: "base", version: "1" }),
      loadGroundednessPrompt: async () => ({ text: "groundedness", version: "1" }),
      loadCompliancePrompt: async () => ({ text: "compliance", version: "1" }),
      loadGuardrails: async () => ({ text: "guardrails", version: "1" }),
      loadVoiceTonePrompt: async () => ({ text: "voice_tone", version: "1" }),
      loadAiTellsPrompt: async () => ({ text: "ai_tells", version: "1" }),
      loadStructurePrompt: async () => ({ text: "structure", version: "1" }),
      loadSynthesizerPrompt: async () => ({ text: "synth", version: "1" }),
      chat: async (messages) => {
        const sys = messages[0]?.content ?? "";
        if (sys === "analyst") {
          return { text: JSON.stringify(validPassport), model: "m-analyst", fallback: false, cost: 0.002 };
        }
        return { text: JSON.stringify({ checkerId: "x", issues: [] }), model: "m-chk", fallback: false, cost: 0.001 };
      },
      persistValidationRun: async (report) => {
        persistedCosts = (report.costs as Partial<Record<string, StepCostEntry>>) ?? null;
        return "vr-flat";
      },
    },
  );

  assert.equal(out.error, null);
  const costsMap = persistedCosts as Partial<Record<string, StepCostEntry>> | null;
  assert.ok(costsMap);
  for (const checker of ["groundedness", "compliance", "voice_tone", "ai_tells", "structure"] as const) {
    const entry: StepCostEntry | undefined = costsMap[checker];
    assert.ok(entry, `ожидали запись стоимости для ${checker}`);
    assert.equal("slots" in entry, false, `в ${checker} не должно быть поля slots`);
    assert.equal(entry.model, "m-chk + m-chk");
    assert.equal(entry.attempts, 2);
    assert.ok(Math.abs(entry.cost - 0.002) < 1e-9);
  }
});

test("normalizeStepErrors: строгий StepErrorEntry с обязательным code (legacy subStep/attempt без code отбрасывается)", () => {
  const mixed = [
    { step: "regeneration", code: "guard_rejected", attempts: 2, message: "guard rejected", fatal: true, model: "m1", at: "2026-12-26T10:00:00Z" },
    { subStep: "ai_tells", slot: "B", attempt: 3, message: "ai_tells/B: bad json", fatal: false, model: "m2", at: "2026-12-25T10:00:00Z" },
    { step: "punctuation", message: "без code — отбрасывается", fatal: false, at: "2026-12-26T10:00:00Z" },
    { step: "punctuation", code: "not_a_real_code", message: "невалидный code", fatal: false, at: "2026-12-26T10:00:00Z" },
    { message: "без шага — отбрасывается" },
    null,
  ];
  const normalized = normalizeStepErrors(mixed);
  assert.deepEqual(normalized, [
    { step: "regeneration", code: "guard_rejected", attempts: 2, message: "guard rejected", fatal: true, model: "m1", at: "2026-12-26T10:00:00Z" },
  ]);
});

test("withDbRetry: ретраит транзиентные ошибки (P1017/ECONNRESET/40P01) и сразу падает на P2002/P2025/PromptStaleSeedError", async () => {
  const noopSleep = async () => {};

  // 1. Транзиентные ошибки (P1017 → ECONNRESET → успех на 3-й попытке)
  let transientCalls = 0;
  const okVal = await withDbRetry(
    async () => {
      transientCalls += 1;
      if (transientCalls === 1) throw Object.assign(new Error("Server closed"), { code: "P1017" });
      if (transientCalls === 2) throw Object.assign(new Error("reset"), { code: "ECONNRESET" });
      return "ok";
    },
    { attempts: 3, sleep: noopSleep },
  );
  assert.equal(okVal, "ok");
  assert.equal(transientCalls, 3);

  // 2. Postgres deadlock 40P01 (вложенный в cause, как у PrismaPg) → успех на 2-й попытке
  let deadlockCalls = 0;
  const okDeadlock = await withDbRetry(
    async () => {
      deadlockCalls += 1;
      if (deadlockCalls === 1) {
        throw new Error("tx failed", { cause: Object.assign(new Error("deadlock"), { code: "40P01" }) });
      }
      return "recovered";
    },
    { attempts: 3, sleep: noopSleep },
  );
  assert.equal(okDeadlock, "recovered");
  assert.equal(deadlockCalls, 2);

  // 3. Нетранзиентные ошибки падают с 1-й попытки без повторов
  for (const err of [
    Object.assign(new Error("unique violation"), { code: "P2002" }),
    Object.assign(new Error("not found"), { code: "P2025" }),
    new PromptStaleSeedError("VOICE", 7, 8),
  ]) {
    let calls = 0;
    await assert.rejects(
      withDbRetry(
        async () => {
          calls += 1;
          throw err;
        },
        { attempts: 3, sleep: noopSleep },
      ),
    );
    assert.equal(calls, 1, `ошибка ${err.name}/${(err as { code?: string }).code ?? "—"} не должна ретраиться`);
  }

  // 4. preExecutionOnly (для create): P1001/P2024 ретраим, а P1017/ECONNRESET после отправки — нет
  assert.equal(isTransientDbError(Object.assign(new Error("unreachable"), { code: "P1001" }), { preExecutionOnly: true }), true);
  assert.equal(isTransientDbError(Object.assign(new Error("pool"), { code: "P2024" }), { preExecutionOnly: true }), true);
  assert.equal(isTransientDbError(Object.assign(new Error("closed"), { code: "P1017" }), { preExecutionOnly: true }), false);
  assert.equal(isTransientDbError(Object.assign(new Error("reset"), { code: "ECONNRESET" }), { preExecutionOnly: true }), false);
});
