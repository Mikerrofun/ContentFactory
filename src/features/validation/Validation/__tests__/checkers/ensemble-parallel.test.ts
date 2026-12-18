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

test("runChecker (ensemble): независимые находки A и B не схлопываются, ai_tells понижает одиночный не-M20 medium до low", async () => {
  const chatA: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "ai_tells",
      issues: [{ quote: "доход 500 000 рублей", paragraph: "P1", reason: "находка A", severity: "medium" }],
    }),
    model: "deepseek-1214",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "ai_tells",
      issues: [{ quote: "без воды и без гарантий", paragraph: "P2", reason: "находка B", severity: "low" }],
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
  assert.equal(result.conclusion.issues[0].severity, "low", "одиночный не-M20 medium в ai_tells понижается до low");
  assert.equal(result.conclusion.issues[0].agreedByBoth, false);
  assert.equal(result.conclusion.issues[1].reason, "находка B");
  assert.equal(result.conclusion.issues[1].severity, "low");
  assert.equal(result.conclusion.issues[1].agreedByBoth, false);
  // Калиброванный ai_tells (V3): 2 low -> 1.0 - 0.08 * 2 = 0.84
  assert.equal(result.conclusion.score, 0.84);
  assert.ok(Math.abs(result.cost - 0.03) < 1e-9);
  assert.equal(result.model, "deepseek-1214 + glm-5.3");

  const entry = toCheckerEntry({ checkerId: "ai_tells", round: 1 }, result);
  assert.equal(entry.score, 0.84);
  assert.equal(entry.model, "deepseek-1214 + glm-5.3");
});

test("runChecker (ensemble): Span-Overlap (точное совпадение + containment >= 0.5) схлопывает пары с agreedByBoth=true и сохранением обоих reason; независимые в одном абзаце не сливаются", async () => {
  const paraText =
    "Если алкоголь имеет место в вашей жизни, пора остановиться и принять взвешенное решение сегодня.";

  const chatA: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "voice_tone",
      issues: [
        { quote: "алкоголь имеет место", paragraph: "P1", reason: "Причина A1: канцелярит", severity: "low" },
        { quote: "принять взвешенное решение", paragraph: "P1", reason: "Причина A2: отдельный фрагмент", severity: "medium" },
      ],
    }),
    model: "m-a",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "voice_tone",
      issues: [
        { quote: "Если алкоголь имеет место в вашей жизни", paragraph: "P1", reason: "Причина B1: глагол-костыль", severity: "low" },
      ],
    }),
    model: "m-b",
    fallback: false,
    cost: 0.01,
  });

  const result = await runChecker(
    {
      checkerId: "voice_tone",
      round: 1,
      text: paraText,
      claimIds: new Set(),
      loadCheckerPrompt: baseDeps.loadCheckerPrompt,
      buildMessages: () => [{ role: "user", content: "check" }],
    },
    chatA,
    { ...baseDeps, chatB },
  );

  assert.equal(result.conclusion.issues.length, 2, "подстрока схлопнулась, независимая цитата в том же абзаце сохранена отдельно");
  const [merged, single] = result.conclusion.issues;
  assert.equal(merged.agreedByBoth, true);
  assert.equal(merged.quote, "Если алкоголь имеет место в вашей жизни");
  assert.equal(merged.paragraph, "P1");
  assert.equal(merged.severity, "low", "voice_tone: low + low остаётся low (без искусственного надувания)");
  assert.match(merged.reason, /Причина A1: канцелярит/);
  assert.match(merged.reason, /Причина B1: глагол-костыль/);

  assert.equal(single.agreedByBoth, false);
  assert.equal(single.quote, "принять взвешенное решение");
  assert.equal(single.severity, "low", "voice_tone: одиночный medium понижается до low");
});

test("runChecker (ensemble): матрица severity — Safety-Union (groundedness/compliance), ai_tells (М01–М19 vs M20) и warn-only (voice_tone/structure)", async () => {
  const mkRun = async (
    checkerId: string,
    issuesA: Array<{ quote: string; reason: string; severity: string }>,
    issuesB: Array<{ quote: string; reason: string; severity: string }>,
  ) =>
    runChecker(
      {
        checkerId,
        round: 1,
        text: TEXT,
        claimIds: new Set(),
        loadCheckerPrompt: baseDeps.loadCheckerPrompt,
        buildMessages: () => [{ role: "user", content: "check" }],
      },
      async () => ({ text: JSON.stringify({ checkerId, issues: issuesA }), model: "a", fallback: false, cost: 0 }),
      {
        ...baseDeps,
        chatB: async () => ({ text: JSON.stringify({ checkerId, issues: issuesB }), model: "b", fallback: false, cost: 0 }),
      },
    );

  // 1. Safety-Union (groundedness/compliance): одиночный high -> high, low+low -> low, medium+medium -> medium
  const gSingleHigh = await mkRun(
    "groundedness",
    [{ quote: "доход 500 000 рублей", reason: "нет в бандле", severity: "high" }],
    [],
  );
  assert.equal(gSingleHigh.conclusion.issues[0].severity, "high");
  assert.equal(gSingleHigh.conclusion.issues[0].agreedByBoth, false);

  const cPairLow = await mkRun(
    "compliance",
    [{ quote: "доход 500 000 рублей", reason: "rA", severity: "low" }],
    [{ quote: "доход 500 000 рублей", reason: "rB", severity: "low" }],
  );
  assert.equal(cPairLow.conclusion.issues[0].severity, "low");
  assert.equal(cPairLow.conclusion.issues[0].agreedByBoth, true);

  const cPairMed = await mkRun(
    "compliance",
    [{ quote: "доход 500 000 рублей", reason: "rA", severity: "medium" }],
    [{ quote: "доход 500 000 рублей", reason: "rB", severity: "medium" }],
  );
  assert.equal(cPairMed.conclusion.issues[0].severity, "medium");

  // 1b. compliance (High-Only Safety-Union) vs groundedness (полный Safety-Union) для одиночных и парных находок
  const q = "доход 500 000 рублей";
  const cSingle = async (severity: string) =>
    (await mkRun("compliance", [{ quote: q, reason: "rA", severity }], [])).conclusion.issues[0];
  assert.equal((await cSingle("high")).severity, "high");
  assert.equal((await cSingle("medium")).severity, "low", "compliance: одиночный medium -> low");
  assert.equal((await cSingle("medium")).agreedByBoth, false);
  assert.equal((await cSingle("low")).severity, "low");

  const cLowMed = await mkRun(
    "compliance",
    [{ quote: q, reason: "rA", severity: "low" }],
    [{ quote: q, reason: "rB", severity: "medium" }],
  );
  assert.equal(cLowMed.conclusion.issues[0].severity, "medium");
  assert.equal(cLowMed.conclusion.issues[0].agreedByBoth, true);

  const cLowHigh = await mkRun(
    "compliance",
    [{ quote: q, reason: "rA", severity: "low" }],
    [{ quote: q, reason: "rB", severity: "high" }],
  );
  assert.equal(cLowHigh.conclusion.issues[0].severity, "high");

  const gSingleMed = await mkRun("groundedness", [{ quote: q, reason: "rA", severity: "medium" }], []);
  assert.equal(gSingleMed.conclusion.issues[0].severity, "medium", "groundedness: одиночный medium сохраняется");
  assert.equal(gSingleMed.conclusion.issues[0].agreedByBoth, false);

  // 2. ai_tells (М01–М19): low+low -> low, low+medium -> medium, medium+medium -> high, одиночный не-M20 high -> low
  const aiLowLow = await mkRun(
    "ai_tells",
    [{ quote: "доход 500 000 рублей", reason: "М01 контраст", severity: "low" }],
    [{ quote: "доход 500 000 рублей", reason: "М01 контраст", severity: "low" }],
  );
  assert.equal(aiLowLow.conclusion.issues[0].severity, "low");

  const aiLowMed = await mkRun(
    "ai_tells",
    [{ quote: "доход 500 000 рублей", reason: "М01 контраст", severity: "low" }],
    [{ quote: "доход 500 000 рублей", reason: "М01 контраст", severity: "medium" }],
  );
  assert.equal(aiLowMed.conclusion.issues[0].severity, "medium");

  const aiMedMed = await mkRun(
    "ai_tells",
    [{ quote: "доход 500 000 рублей", reason: "М04 разгон", severity: "medium" }],
    [{ quote: "доход 500 000 рублей", reason: "М04 разгон", severity: "medium" }],
  );
  assert.equal(aiMedMed.conclusion.issues[0].severity, "high");

  const aiSingleNonM20High = await mkRun(
    "ai_tells",
    [{ quote: "доход 500 000 рублей", reason: "М04 разгон", severity: "high" }],
    [],
  );
  assert.equal(aiSingleNonM20High.conclusion.issues[0].severity, "low", "одиночный high не по M20 трактуется как medium -> понижается до low");

  // 3. ai_tells (явный M20): одиночный high сохраняется как high
  const aiSingleM20 = await mkRun(
    "ai_tells",
    [{ quote: "доход 500 000 рублей", reason: "М20 «Остатки чата»: фраза ассистента", severity: "high" }],
    [],
  );
  assert.equal(aiSingleM20.conclusion.issues[0].severity, "high");

  // 4. warn-only (voice_tone / structure): low+low -> low, low+medium -> medium, medium+medium -> medium (никогда не high), одиночный medium -> low
  const stLowLow = await mkRun(
    "structure",
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "low" }],
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "low" }],
  );
  assert.equal(stLowLow.conclusion.issues[0].severity, "low");

  const stLowMed = await mkRun(
    "structure",
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "low" }],
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "medium" }],
  );
  assert.equal(stLowMed.conclusion.issues[0].severity, "medium");

  const stMedMed = await mkRun(
    "structure",
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "medium" }],
    [{ quote: "доход 500 000 рублей", reason: "С01 разрыв", severity: "medium" }],
  );
  assert.equal(stMedMed.conclusion.issues[0].severity, "medium", "warn-only чекер никогда не получает high");

  const vtSingleMed = await mkRun(
    "voice_tone",
    [{ quote: "доход 500 000 рублей", reason: "канцелярит", severity: "medium" }],
    [],
  );
  assert.equal(vtSingleMed.conclusion.issues[0].severity, "low");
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
  let basePromptCalls = 0;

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
      loadSubAgentsBasePrompt: async () => {
        basePromptCalls += 1;
        return { text: "BASE", version: "4" };
      },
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
  assert.equal(basePromptCalls, 1, "Validation_SubAgents_Base_Prompt должен грузиться ровно один раз на прогон");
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

test("runChecker (ensemble): внутрислотовый дедуп склеивает пересекающиеся span без потери reason и без метки [Модель B]:", async () => {
  const text =
    "Если алкоголь имеет место в вашей жизни, пора остановиться и принять решение.";
  const chatA: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "voice_tone",
      issues: [
        { quote: "алкоголь имеет место", paragraph: "P1", claimId: "C2", reason: "Причина A1: канцелярит", severity: "low" },
        { quote: "Если алкоголь имеет место в вашей жизни", paragraph: "P1", reason: "Причина A2: конструкция", severity: "medium" },
      ],
    }),
    model: "m-a",
    fallback: false,
    cost: 0.01,
  });
  const chatB: ChatFn = async () => ({
    text: JSON.stringify({
      checkerId: "voice_tone",
      issues: [
        { quote: "алкоголь имеет место в вашей жизни", paragraph: "P1", reason: "Причина B1: тяжеловесность", severity: "low" },
      ],
    }),
    model: "m-b",
    fallback: false,
    cost: 0.01,
  });

  const result = await runChecker(
    {
      checkerId: "voice_tone",
      round: 1,
      text,
      claimIds: new Set(["C2"]),
      loadCheckerPrompt: baseDeps.loadCheckerPrompt,
      buildMessages: () => [{ role: "user", content: "check" }],
    },
    chatA,
    { ...baseDeps, chatB },
  );

  assert.equal(result.conclusion.issues.length, 1);
  const issue = result.conclusion.issues[0];
  assert.equal(issue.agreedByBoth, true);
  assert.equal(issue.quote, "Если алкоголь имеет место в вашей жизни");
  assert.equal(issue.claimId, "C2");
  assert.equal(issue.severity, "medium", "слот A дал max(low, medium)=medium, слот B дал low -> medium");
  assert.match(issue.reason, /Причина A1: канцелярит/);
  assert.match(issue.reason, /Причина A2: конструкция/);
  assert.match(issue.reason, /Причина B1: тяжеловесность/);
  assert.match(issue.reason, /\n\n---\n\n/);
  assert.doesNotMatch(issue.reason, /\[Модель B\]:/);
});

test("runChecker (ensemble): два непересекающихся вхождения одной фразы в одном абзаце внутри слота не склеиваются", async () => {
  const phrase = "Это важно.";
  const repeatedPara = `${phrase} Короткая пауза для контекста. ${phrase}`;
  const firstStart = repeatedPara.indexOf(phrase);
  const secondStart = repeatedPara.lastIndexOf(phrase);

  const { mergeEnsembleIssues } = await import("../../steps/checkers/dedup");
  const merged = mergeEnsembleIssues(
    "ai_tells",
    repeatedPara,
    [
      { quote: phrase, paragraph: "P1", reason: "Первое вхождение", severity: "low", span: { start: firstStart, end: firstStart + phrase.length } },
      { quote: phrase, paragraph: "P1", reason: "Второе вхождение", severity: "low", span: { start: secondStart, end: secondStart + phrase.length } },
    ],
    [],
  );
  assert.equal(merged.length, 2, "непересекающиеся span одной фразы в одном абзаце должны остаться двумя находками");
  assert.equal(merged[0].reason, "Первое вхождение");
  assert.equal(merged[1].reason, "Второе вхождение");
});

test("mergeEnsembleIssues: одинаковые reason склеиваются через нейтральный разделитель без [Модель B]:", async () => {
  const { mergeEnsembleIssues } = await import("../../steps/checkers/dedup");
  const phrase = "доход 500 000 рублей";
  const start = TEXT.indexOf(phrase);
  const span = { start, end: start + phrase.length };

  const merged = mergeEnsembleIssues(
    "groundedness",
    TEXT,
    [{ quote: phrase, paragraph: "P1", reason: "Нет в бандле", severity: "high", span }],
    [{ quote: phrase, paragraph: "P1", reason: "Нет в бандле", severity: "high", span }],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].reason, "Нет в бандле\n\n---\n\nНет в бандле");
  assert.doesNotMatch(merged[0].reason, /\[Модель B\]:/);

  const withEmpty = mergeEnsembleIssues(
    "groundedness",
    TEXT,
    [{ quote: phrase, paragraph: "P1", reason: "Только A", severity: "high", span }],
    [{ quote: phrase, paragraph: "P1", reason: "   ", severity: "high", span }],
  );
  assert.equal(withEmpty[0].reason, "Только A", "при пустом втором reason разделитель не добавляется");
});
