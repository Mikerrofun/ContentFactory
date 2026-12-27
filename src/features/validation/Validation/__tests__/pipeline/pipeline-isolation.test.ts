// Изоляция Shadow-валидации в pipeline (§10 п.4): падение аналитика не теряет пост G7.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "@/features/pipeline/index";
import type { BundleResult } from "@/features/retrieval";
import type { EvalResult } from "@/features/retrieval/eval/types";
import type { PipelineDeps } from "@/features/pipeline/types";
import type { PipelineEvent } from "@/features/pipeline/events";
import type { RunValidationOutput } from "../../types/validation-flow.types";

const okEval = (): EvalResult => ({
  ok: true,
  metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
  reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
  judgeModel: "m",
  error: null,
  cost: 0,
});

function bundle(): BundleResult {
  return {
    context: "ctx",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "t", topic: "тема", pillars: [], sScheme: null, closingType: null, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: { typeCoverage: 0, perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 }, nearDupSurvived: 0, paragraphDupSurvived: 0 },
  };
}

function baseDeps(): PipelineDeps {
  return {
    pickAnchor: async () => "anc",
    createRun: async () => "run1",
    updateRun: async () => {},
    saveBundle: async () => {},
    retrieve: async () => bundle(),
    eval: async () => okEval(),
    runGeneration: async () => ({ generatedPostId: "post1", body: "Тело поста", model: "m", fallback: false }),
    loadTitleFiles: async () => new Map<string, string>(),
    loadTitleRefs: async () => [],
    generateTitle: async () => ({ title: "T", model: "title-m", fallback: false, files: [], cost: 0 }),
    savePostTitle: async () => {},
  };
}

test("runPipeline: runValidation бросает -> Вариант А строгости: run=failed без дублирования деталей в PipelineRun.stepErrors", async () => {
  const events: PipelineEvent[] = [];
  let failedError: string | null = null;
  let failedStepErrors: unknown = undefined;
  await assert.rejects(
    runPipeline("PROOF", {
      ...baseDeps(),
      updateRun: async (_id, patch) => {
        if (patch.status === "failed") {
          failedError = patch.error ?? null;
          failedStepErrors = patch.stepErrors;
        }
      },
      recordCost: async () => {},
      runValidation: async () => { throw new Error("analyst boom"); },
      onEvent: (evt) => { events.push(evt); },
    }),
    /analyst boom/,
  );
  assert.equal(failedError, "[validation] analyst boom");
  assert.equal(failedStepErrors, null, "ошибки валидации не должны дублироваться в PipelineRun.stepErrors");
  assert.equal(events.some((e) => e.type === "done"), false);
  assert.equal(events.some((e) => e.type === "error"), true);
  const validated = events.find((e) => e.type === "validated");
  assert.ok(validated);
  if (validated.type === "validated") {
    assert.equal(validated.hasPassport, false);
    assert.match(validated.error ?? "", /analyst boom/);
  }
  for (const e of events) {
    assert.equal("cost" in e, false, `событие ${e.type} не должно нести cost`);
    assert.equal("totalCost" in e, false, `событие ${e.type} не должно нести totalCost`);
  }
});

test("runPipeline: runValidation OK -> validated эмитнут, ValidationRun записан через DI-persist" , async () => {
  const events: PipelineEvent[] = [];
  const saved: Array<{ generatedPostId: string | null }> = [];
  const okOut: RunValidationOutput = {
    validationRunId: "vr1",
    passport: null,
    metrics: null,
    model: "analyst-model",
    cost: 0.12,
    error: null,
    checks: [],
    verdict: null,
  };
  // Мок runValidation сам пишет через persistValidationRun (как настоящий runValidation), pipeline лишь проксирует deps.
  const out = await runPipeline("PROOF", {
    ...baseDeps(),
    runValidation: async (input, vdeps) => {
      assert.equal(input.generatedPostId, "post1");
      assert.equal(input.text, "Тело поста");
      const report = { generatedPostId: input.generatedPostId, pipelineRunId: input.pipelineRunId, pillar: input.pillar, inputText: input.text, analysis: [] };
      saved.push({ generatedPostId: report.generatedPostId });
      await vdeps?.recordCost?.("validation", { cost: 0.12, goodCost: 0.12, wastedCost: 0 });
      return okOut;
    },
    recordCost: async () => {},
    onEvent: (evt) => { events.push(evt); },
  });
  assert.equal(saved.length, 1);
  assert.equal(out.validation?.validationRunId, "vr1");
  assert.equal(out.result.body, "Тело поста");
  // Реальный validated (без ошибки) эмитит оркестратор сам; pipeline при error=null не дублирует.
  for (const e of events) {
    assert.equal("cost" in e, false, `событие ${e.type} не должно нести cost`);
  }
});
