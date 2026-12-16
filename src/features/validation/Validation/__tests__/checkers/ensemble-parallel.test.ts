import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { runChecker, toCheckerEntry } from "../../steps/checkers/run-checker";
import { runValidation } from "../../index";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { TextPassport } from "../../steps/analyst/types";
import type { ValidationStepEvent } from "@/features/pipeline/events";

const TEXT = "Первый абзац про доход 500 000 рублей.\n\nВторой абзац без воды и без гарантий.";

const baseDeps = {
  loadBasePrompt: async () => ({ text: "BASE", version: "4" }),
  loadCheckerPrompt: async () => ({ text: "CHECKER", version: "2" }),
  ensembleEnabled: true,
};

test("runChecker (ensemble): оба прогона чистые -> score 1.0, пустые issues, costA + costB", async () => {
  const chatA: ChatFn = async () => ({
    text: JSON.stringify({ checkerId: "structure", issues: [] }),
    model: "model-a",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: JSON.stringify({ checkerId: "structure", issues: [] }),
    model: "model-b",
    fallback: false,
    cost: 0.02,
  });

  const result = await runChecker(
    {
      checkerId: "structure",
      round: 1,
      text: TEXT,
      claimIds: new Set(["C1"]),
      loadCheckerPrompt: baseDeps.loadCheckerPrompt,
      buildMessages: () => [{ role: "user", content: "check" }],
    },
    chatA,
    { ...baseDeps, chatB },
  );

  assert.equal(result.conclusion.score, 1.0);
  assert.deepEqual(result.conclusion.issues, []);
  assert.equal(result.cost, 0.03);
  assert.equal(result.model, "model-a + model-b");
});

test("runChecker (ensemble): есть находки -> простое сложение issuesA + issuesB кодом, суммирует cost, считает score кодом", async () => {
  const chatA: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "ai_tells",
      issues: [{ quote: "доход 500 000 рублей", reason: "находка A", severity: "medium" }],
    }),
    model: "deepseek-1214",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "ai_tells",
      issues: [{ quote: "без воды и без гарантий", reason: "находка B", severity: "low" }],
    }),
    model: "glm-5.3",
    fallback: false,
    cost: 0.02,
  });

  const result = await runChecker(
    {
      checkerId: "ai_tells",
      round: 1,
      text: TEXT,
      claimIds: new Set(["C1"]),
      loadCheckerPrompt: baseDeps.loadCheckerPrompt,
      buildMessages: () => [{ role: "user", content: "check" }],
    },
    chatA,
    { ...baseDeps, chatB },
  );

  assert.equal(result.conclusion.issues.length, 2);
  assert.equal(result.conclusion.issues[0].reason, "находка A");
  assert.equal(result.conclusion.issues[1].reason, "находка B");
  // ai_tells (строгий профиль): 1 medium + 1 low -> 0.65 - 0.06 = 0.59
  assert.equal(result.conclusion.score, 0.59);
  assert.ok(Math.abs(result.cost - 0.03) < 1e-9);
  assert.equal(result.model, "deepseek-1214 + glm-5.3");

  const entry = toCheckerEntry({ checkerId: "ai_tells", round: 1 }, result);
  assert.equal(entry.score, 0.59);
  assert.equal(entry.model, "deepseek-1214 + glm-5.3");
});

test("runChecker (ensemble): падение одного из прогонов роняет чекер", async () => {
  const chatA: ChatFn = async () => ({
    text: JSON.stringify({ checkerId: "structure", issues: [] }),
    model: "model-a",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: "invalid json",
    model: "model-b",
    fallback: false,
    cost: 0.01,
  });

  await assert.rejects(
    runChecker(
      {
        checkerId: "structure",
        round: 1,
        text: TEXT,
        claimIds: new Set(),
        loadCheckerPrompt: baseDeps.loadCheckerPrompt,
        buildMessages: () => [{ role: "user", content: "check" }],
      },
      chatA,
      { ...baseDeps, chatB },
    ),
    /structure\/B: не удалось получить валидное заключение/,
  );
});

test("runValidation: параллельный запуск 5 чекеров, фиксированный порядок и AbortSignal при падении одного", async () => {
  const validPassport: TextPassport = {
    summary: "Короткий пост про доход.",
    paragraphs: [
      { index: 1, chars: 38, function: "тезис", linkToNeighbor: "продолжение" },
      { index: 2, chars: 36, function: "финал", linkToNeighbor: "конец" },
    ],
    claims: [
      { id: "C1", type: "fact", quote: "доход 500 000 рублей", text: "доход 500 000 рублей", paragraphIndex: 0 },
      { id: "C2", type: "evaluation", quote: "без воды и без гарантий", text: "без воды и без гарантий", paragraphIndex: 1 },
    ],
    numbers: [{ value: "500 000", kind: "number", quote: "доход 500 000 рублей", paragraphIndex: 0 }],
    timeline: [],
    repetitions: [],
    voiceObservations: [],
    transitions: { openings: ["Первый абзац"], finale: ["Второй абзац"] },
    suspicious: [],
    metrics: {
      textLen: TEXT.length,
      paragraphCount: 2,
      paragraphs: [
        { chars: 38 },
        { chars: 36 },
      ],
      avgSentenceWords: 6,
      longSentenceShare: 0,
      antiCount: 0,
      bioCount: 0,
      emotionalCount: 0,
      fearClosedCount: 0,
      fearClosed: [],
      dashDensity: 0,
    },
  };

  const startedSteps: string[] = [];
  let recordedCost = 0;

  const chatOk: ChatFn = async (messages) => {
    const sys = messages[0].content;
    if (sys.includes("ANALYST")) {
      return { text: JSON.stringify(validPassport), model: "analyst-m", fallback: false, cost: 0.01 };
    }
    return { text: JSON.stringify({ checkerId: "any", issues: [] }), model: "checker-m", fallback: false, cost: 0.01 };
  };

  const out = await runValidation(
    {
      text: TEXT,
      pillar: "PROOF",
      topic: null,
      format: null,
      generatedPostId: null,
      pipelineRunId: "run-1",
      bundleContext: "доход 500 000 рублей",
    },
    {
      chat: chatOk,
      loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
      loadSubAgentsBasePrompt: async () => ({ text: "BASE", version: "4" }),
      loadGroundednessPrompt: async () => ({ text: "G", version: "1" }),
      loadCompliancePrompt: async () => ({ text: "C", version: "1" }),
      loadVoiceTonePrompt: async () => ({ text: "V", version: "1" }),
      loadAiTellsPrompt: async () => ({ text: "A", version: "1" }),
      loadStructurePrompt: async () => ({ text: "S", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARDRAILS", version: "1" }),
      loadMarkerRules: async () => [],
      persistValidationRun: async () => "val-1",
      recordCost: async (_step, cost) => {
        recordedCost = cost;
      },
      onEvent: (evt) => {
        if (evt.type === "validation_step" && evt.status === "started") {
          startedSteps.push((evt as ValidationStepEvent).step);
        }
      },
    },
  );

  assert.equal(out.error, null);
  assert.equal(out.verdict, "pass");
  assert.deepEqual(
    out.checks.map((c) => c.checkerId),
    ["groundedness", "compliance", "voice_tone", "ai_tells", "structure"],
  );
  assert.deepEqual(startedSteps, ["analyst", "groundedness", "compliance", "voice_tone", "ai_tells", "structure", "synthesizer"]);
  // analyst (0.01) + 5 checkers * 2 runs * 0.01 = 0.11
  assert.ok(Math.abs(recordedCost - 0.11) < 1e-9);
});

test("runValidation: падение одного чекера отменяет остальные через AbortSignal", async () => {
  const validPassport: TextPassport = {
    summary: "Короткий пост про доход.",
    paragraphs: [
      { index: 1, chars: 38, function: "тезис", linkToNeighbor: "продолжение" },
      { index: 2, chars: 36, function: "финал", linkToNeighbor: "конец" },
    ],
    claims: [
      { id: "C1", type: "fact", quote: "доход 500 000 рублей", text: "доход 500 000 рублей", paragraphIndex: 0 },
      { id: "C2", type: "evaluation", quote: "без воды и без гарантий", text: "без воды и без гарантий", paragraphIndex: 1 },
    ],
    numbers: [{ value: "500 000", kind: "number", quote: "доход 500 000 рублей", paragraphIndex: 0 }],
    timeline: [],
    repetitions: [],
    voiceObservations: [],
    transitions: { openings: ["Первый абзац"], finale: ["Второй абзац"] },
    suspicious: [],
    metrics: {
      textLen: TEXT.length,
      paragraphCount: 2,
      paragraphs: [{ chars: 38 }, { chars: 36 }],
      avgSentenceWords: 6,
      longSentenceShare: 0,
      antiCount: 0,
      bioCount: 0,
      emotionalCount: 0,
      fearClosedCount: 0,
      fearClosed: [],
      dashDensity: 0,
    },
  };

  const chatFailOne: ChatFn = async (messages) => {
    const sys = messages[0].content;
    if (sys.includes("ANALYST")) {
      return { text: JSON.stringify(validPassport), model: "analyst-m", fallback: false, cost: 0.01 };
    }
    if (sys.includes("FAIL_CHECKER")) {
      return { text: "not json", model: "fail-m", fallback: false, cost: 0.01 };
    }
    return { text: JSON.stringify({ checkerId: "any", issues: [] }), model: "ok-m", fallback: false, cost: 0.01 };
  };

  await assert.rejects(
    runValidation(
      {
        text: TEXT,
        pillar: "PROOF",
        topic: null,
        format: null,
        generatedPostId: null,
        pipelineRunId: "run-abort",
        bundleContext: "доход 500 000 рублей",
      },
      {
        chat: chatFailOne,
        loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
        loadSubAgentsBasePrompt: async () => ({ text: "BASE", version: "4" }),
        loadGroundednessPrompt: async () => ({ text: "FAIL_CHECKER", version: "1" }),
        loadCompliancePrompt: async () => ({ text: "C", version: "1" }),
        loadVoiceTonePrompt: async () => ({ text: "V", version: "1" }),
        loadAiTellsPrompt: async () => ({ text: "A", version: "1" }),
        loadStructurePrompt: async () => ({ text: "S", version: "1" }),
        loadGuardrails: async () => ({ text: "GUARDRAILS", version: "1" }),
        loadMarkerRules: async () => [],
        persistValidationRun: async () => "val-abort",
        recordCost: async () => {},
      },
    ),
    /groundedness\/[AB]: не удалось получить валидное заключение/,
  );
});
