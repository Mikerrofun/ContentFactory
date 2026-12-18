// Тесты чекера compliance по фиче ComplianceFeature §8: mock-chat, без БД/сети.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkCompliance, complianceEntry } from "../../steps/checkers/compliance";
import { computeVerdict } from "../../steps/checkers/verdict";
import { validateCheckerAnswer } from "../../steps/checkers/validate";
import { runValidation } from "../../index";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry } from "../../steps/checkers/types";
import type { TextPassport } from "../../steps/analyst/types";

// Синтетический пост: история конкретного человека (не обещание) + обещание читателю.
const TEXT = [
  "Она вышла на 300 тысяч за полгода и закрыла долги.",
  "Ты тоже будешь получать 30–60 тысяч уже в первый месяц.",
  "Да это элементарно, чего тут бояться.",
].join("\n\n");

const golden = JSON.parse(readFileSync(new URL("../fixtures/golden-passport.json", import.meta.url), "utf8")) as {
  text: string;
  passport: Record<string, unknown>;
};

function markerRules(): MarkerRule[] {
  return buildMarkerRules({
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  });
}

function passport(): TextPassport {
  // Паспорт под синтетический пост: C2 — обещание читателю (promise).
  const base = {
    ...(golden.passport as unknown as Omit<TextPassport, "metrics">),
    summary: "Синтетический пост для тестов compliance",
    claims: [
      { id: "C1", type: "fact" as const, text: "Она вышла на 300 тысяч за полгода", quote: "Она вышла на 300 тысяч", paragraphIndex: 1 },
      { id: "C2", type: "promise" as const, text: "Читатель будет получать 30–60 тысяч в первый месяц", quote: "Ты тоже будешь получать 30–60 тысяч", paragraphIndex: 2 },
    ],
    numbers: [{ kind: "number" as const, value: "300 тысяч", quote: "на 300 тысяч", paragraphIndex: 1 }],
  };
  return { ...base, metrics: undefined as never };
}

const deps = {
  loadCheckerPrompt: async () => ({ text: "SPECIFIC-PROMPT", version: "1" }),
  loadBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
  loadGuardrails: async () => ({ text: "GUARDRAILS-TEXT", version: "4" }),
};

const promiseConclusion = {
  checkerId: "compliance",
  score: 0.4,
  issues: [
    {
      quote: "Ты тоже будешь получать 30–60 тысяч",
      claimId: "C2",
      reason: "Антипаттерн обещания: результат обращён к читателю в будущем (обещание скорости — «уже в первый месяц»), а не рассказ о прошлом конкретного человека. Формулировка пересекает красную линию GUARDRAILS о запрете гарантий результата читателю. Исправленное место должно оставить историю героини в прошлом времени без адресации результата читателю.",
      severity: "high",
    },
    {
      quote: "Да это элементарно",
      reason: "Антипаттерн обесценивания: страх аудитории обесценивается («да это элементарно, чего тут бояться»), хотя это находка именно compliance с явным названием антипаттерна, а не voice_tone. Исправленное место должно признать страх и дать мягкую опору без унижения опыта читателя.",
      severity: "medium",
    },
  ],
};

// 1. Счастливый путь: system = base + GUARDRAILS + специфичный (порядок частей), бандла в user нет.
test("checkCompliance: system из трёх частей в порядке base/GUARDRAILS/specific, без бандла", async () => {
  const chat: ChatFn = async (messages) => {
    const sys = messages[0].content;
    const baseAt = sys.indexOf("BASE-PROMPT");
    const guardAt = sys.indexOf("GUARDRAILS-TEXT");
    const specAt = sys.indexOf("SPECIFIC-PROMPT");
    assert.ok(baseAt >= 0 && guardAt > baseAt && specAt > guardAt, "порядок: base -> GUARDRAILS -> specific");
    assert.match(messages[1].content, /ТЕКСТ ПОСТА/);
    assert.match(messages[1].content, /\[P1\]/);
    assert.match(messages[1].content, /Подозрительные места \(suspicious\):/);
    assert.match(messages[1].content, /\[P3\] «я закрыл долги на 600 000»/);
    assert.doesNotMatch(messages[1].content, /БАНДЛ/, "бандла в запросе compliance нет");
    return { text: JSON.stringify(promiseConclusion), model: "deepseek-x", fallback: false, cost: 0.02 };
  };
  const result = await checkCompliance(
    { text: TEXT, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 0.5);
  assert.equal(result.conclusion.issues.length, 2);
  assert.equal(result.conclusion.issues[0].claimId, "C2");
  assert.equal(result.conclusion.issues[0].severity, "high");
  assert.equal(result.conclusion.issues[1].claimId, undefined, "обесценивание без привязки к реестру — допустимо");
  assert.equal(result.promptVersion, "1");
  assert.equal(result.basePromptVersion, "3");
  assert.equal(result.attempts, 2);
});

// 2. Гигиена валидатора общая с groundedness: битая цитата/чужой claimId/severity — дропы.
test("validateCheckerAnswer(compliance): битая цитата/чужой claimId/severity — дропы с счётчиком", () => {
  const claimIds = new Set(["C1", "C2"]);
  const raw = {
    score: 0.5,
    issues: [
      { quote: "этой фразы нет в тексте", reason: "x", severity: "low" },
      { quote: "Ты тоже будешь получать 30–60 тысяч", claimId: "C99", reason: "x", severity: "low" },
      { quote: "Ты тоже будешь получать 30–60 тысяч", reason: "x", severity: "critical" },
      { quote: "Ты тоже будешь получать 30–60 тысяч", claimId: "C2", reason: "полное объяснение", severity: "high" },
    ],
  };
  const v = validateCheckerAnswer(raw, TEXT, claimIds);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.value.issues.length, 1);
    assert.equal(v.droppedQuotes, 3);
  }
  const noScore = validateCheckerAnswer({ issues: [] }, TEXT, claimIds);
  assert.equal(noScore.ok, true, "score от модели не требуется");
  const extraScore = validateCheckerAnswer({ score: -0.2, issues: [] }, TEXT, claimIds);
  assert.equal(extraScore.ok, true, "лишнее поле score от модели игнорируется");
});

// 3. Retry общий: мусор дважды, затем валидный JSON -> успех на попытке 3; всегда мусор -> throw.
test("checkCompliance: мусор дважды, затем валидный -> попытка 3", async () => {
  let callsA = 0;
  const chatA: ChatFn = async () => {
    callsA += 1;
    if (callsA < 3) return { text: "проза без json", model: "m", fallback: false, cost: 0.01 };
    return { text: JSON.stringify(promiseConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  const chatB: ChatFn = async () => ({ text: JSON.stringify(promiseConclusion), model: "m-b", fallback: false, cost: 0.01 });
  const result = await checkCompliance(
    { text: TEXT, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chatA,
    { ...deps, chatB },
  );
  assert.equal(callsA, 3);
  assert.equal(result.attempts, 4);
});

test("checkCompliance: всегда мусор -> throw после всех попыток", async () => {
  const chat: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.01 });
  await assert.rejects(
    checkCompliance({ text: TEXT, passport: passport(), pillar: "PROOF", topic: null, format: null }, chat, deps),
    /не удалось получить валидное заключение/,
  );
});

// 4. Вердикт кодом: high у hard-чекера compliance при score 0.9 -> fail; medium -> warn; чисто -> pass.
test("computeVerdict(compliance): high(hard)->fail при 0.9, medium->warn, чисто->pass; entry несёт checkerId", () => {
  const entry = complianceEntry(1, {
    conclusion: { score: 0.9, issues: [{ quote: "Ты тоже будешь получать 30–60 тысяч", claimId: "C2", reason: "r", severity: "high" }] },
    model: "m",
    cost: 0.01,
    promptVersion: "1",
    basePromptVersion: "3",
    attempts: 1,
    droppedQuotes: 0,
  });
  assert.equal(entry.checkerId, "compliance");
  assert.equal(entry.score, 0.9);
  assert.deepEqual(entry.metrics, {}, "блока metrics нет — только score");
  assert.equal(computeVerdict([entry]), "fail", "high у hard-чекера compliance = fail без правки вердикт-кода");

  const mk = (over: Partial<CheckerEntry>): CheckerEntry => ({
    checkerId: "compliance", round: 1, score: 0.9, issues: [], metrics: {}, model: "m", cost: 0,
    promptVersion: "1", basePromptVersion: "1", attempts: 1, droppedQuotes: 0, error: null, ...over,
  });
  // После калибровки 1 medium при score >= 0.70 больше не форсирует warn; warn — при score < 0.70.
  assert.equal(computeVerdict([mk({ issues: [{ quote: "q", reason: "r", severity: "medium" }] })]), "pass");
  assert.equal(computeVerdict([mk({ score: 0.65, issues: [{ quote: "q", reason: "r", severity: "medium" }] })]), "warn");
  assert.equal(computeVerdict([mk({})]), "pass");
});


// 5. Сквозной runValidation: аналитик (golden) -> groundedness -> compliance -> voice_tone -> ai_tells -> structure.
// voice_tone, ai_tells и structure тут — чистые (ничего не находят), вердикт по-прежнему решает high у compliance.
test("runValidation: groundedness + compliance + voice_tone + ai_tells + structure в checks[], вердикт по всем пяти, persist один раз", async () => {
  const groundedConclusion = { checkerId: "groundedness", score: 0.85, issues: [] };
  let persistedChecks: CheckerEntry[] = [];
  let persistedVerdict: string | null = null;
  const costs: Array<[string, number]> = [];

  const chat: ChatFn = async (messages) => {
    const sys = messages[0].content;
    if (/SYSTEM-PROMPT/.test(sys)) {
      // Аналитик: золотой паспорт фикстуры.
      return { text: JSON.stringify(golden.passport), model: "analyst-m", fallback: false, cost: 0.01 };
    }
    if (/GUARDRAILS-TEXT/.test(sys)) {
      // Compliance: три части system, high-обещание по цитате из текста фикстуры.
      assert.match(sys, /BASE-PROMPT/);
      assert.match(sys, /SPECIFIC-PROMPT/);
      return {
        text: JSON.stringify({
          checkerId: "compliance",
          score: 0.9,
          issues: [{
            quote: "я закрыл долги на 600 000",
            reason: "Антипаттерн обещания: формулировка обращена к читателю как гарантия будущего результата. Исправленное место должно остаться рассказом о прошлом без обещания читателю.",
            severity: "high",
          }],
        }),
        model: "compliance-m",
        fallback: false,
        cost: 0.02,
      };
    }
    if (/STRUCTURE-PROMPT/.test(sys)) {
      // Structure: третья часть system ему не положена, GUARDRAILS в запросе нет.
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/);
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
      return { text: JSON.stringify({ checkerId: "structure", score: 1.0, issues: [] }), model: "struct-m", fallback: false, cost: 0.01 };
    }
    if (/AI-TELLS-PROMPT/.test(sys)) {
      // Ai_tells: третья часть system ему не положена, GUARDRAILS в запросе нет.
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/);
      assert.doesNotMatch(sys, /VOICE-TONE-PROMPT/);
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      return { text: JSON.stringify({ checkerId: "ai_tells", score: 1.0, issues: [] }), model: "tells-m", fallback: false, cost: 0.01 };
    }
    if (/VOICE-TONE-PROMPT/.test(sys)) {
      // Voice_tone: третья часть system ему не положена, GUARDRAILS в запросе нет.
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/);
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      return { text: JSON.stringify({ checkerId: "voice_tone", score: 1.0, issues: [] }), model: "voice-m", fallback: false, cost: 0.01 };
    }
    // Groundedness: base + specific, GUARDRAILS в system нет.
    assert.match(sys, /BASE-PROMPT/);
    assert.doesNotMatch(sys, /GUARDRAILS-TEXT/);
    assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
    assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
    return { text: JSON.stringify(groundedConclusion), model: "grounded-m", fallback: false, cost: 0.01 };
  };

  const out = await runValidation(
    {
      text: golden.text,
      title: null,
      pillar: "PROOF",
      topic: null,
      format: null,
      generatedPostId: "post1",
      pipelineRunId: "run1",
      bundleContext: "БАНДЛ: 18 000 и 70 000 есть.",
    },
    {
      chat,
      loadMarkerRules: async () => markerRules(),
      loadAnalystPrompt: async () => ({ text: "SYSTEM-PROMPT", version: "1" }),
      loadGroundednessPrompt: async () => ({ text: "SPECIFIC-PROMPT", version: "1" }),
      loadCompliancePrompt: async () => ({ text: "SPECIFIC-PROMPT", version: "1" }),
      loadVoiceTonePrompt: async () => ({ text: "VOICE-TONE-PROMPT", version: "1" }),
      loadAiTellsPrompt: async () => ({ text: "AI-TELLS-PROMPT", version: "1" }),
      loadStructurePrompt: async () => ({ text: "STRUCTURE-PROMPT", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARDRAILS-TEXT", version: "4" }),
      loadSubAgentsBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
      persistValidationRun: async (report) => {
        persistedChecks = report.checks;
        persistedVerdict = report.verdict;
        return "vr1";
      },
      recordCost: async (step, cost) => { costs.push([step, cost]); },
    },
  );

  assert.equal(out.validationRunId, "vr1");
  assert.equal(persistedChecks.length, 5, "groundedness + compliance + voice_tone + ai_tells + structure");
  assert.equal(persistedChecks[0].checkerId, "groundedness");
  assert.equal(persistedChecks[1].checkerId, "compliance");
  assert.equal(persistedChecks[2].checkerId, "voice_tone");
  assert.equal(persistedChecks[3].checkerId, "ai_tells");
  assert.equal(persistedChecks[4].checkerId, "structure");
  assert.equal(persistedVerdict, "fail", "high у compliance (hard) -> fail, хотя groundedness чистый 0.85, voice_tone, ai_tells и structure чистые");
  assert.equal(out.verdict, "fail");
  assert.equal(costs.length, 1);
  assert.equal(costs[0][0], "validation");
  assert.ok(costs[0][1] >= 0.06, `цена аналитика+всех чекеров в одном recordCost, получено ${costs[0][1]}`);
});

test("checkCompliance: при пустом suspicious[] секция и заглушка полностью опускаются", async () => {
  const emptySuspiciousPassport = { ...passport(), suspicious: [] };
  const chat: ChatFn = async (messages) => {
    const user = messages[1].content;
    assert.doesNotMatch(user, /Подозрительные места \(suspicious\):/);
    assert.doesNotMatch(user, /\(подозрительных мест нет\)/);
    assert.doesNotMatch(user, /\n\n\n/, "не должно оставаться лишних пустых строк на стыке секций");
    return { text: JSON.stringify({ checkerId: "compliance", issues: [] }), model: "m", fallback: false, cost: 0.01 };
  };
  await checkCompliance({ text: TEXT, passport: emptySuspiciousPassport, pillar: "PROOF", topic: null, format: null }, chat, deps);
});

