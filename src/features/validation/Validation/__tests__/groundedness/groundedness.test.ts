// Тесты чекера groundedness по фиче GroundednessFeature §8: mock-chat, без БД/сети.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkGroundedness } from "../../steps/checkers/groundedness";
import { computeVerdict } from "../../steps/checkers/verdict";
import { validateCheckerAnswer } from "../../steps/checkers/validate";
import { runValidation } from "../../index";
import { inputHash, saveValidationRun } from "../../../lib/persist-validation";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry } from "../../steps/checkers/types";
import type { TextPassport } from "../../steps/analyst/types";

const golden = JSON.parse(readFileSync(new URL("../fixtures/golden-passport.json", import.meta.url), "utf8")) as {
  text: string;
  passport: Record<string, unknown>;
};
// Синтетический бандл: 18 000 и 70 000 есть, 600 000 нет — находка ровно по нему.
const BUNDLE = "Первый клиент заплатил 18 000 в первый месяц. Через восемь месяцев выручка выросла до 70 000.";

function markerRules(): MarkerRule[] {
  return buildMarkerRules({
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  });
}

function passport(): TextPassport {
  // Золотой паспорт фикстуры + кодовые метрики (шаг аналитика их подмешивает после валидации).
  return { ...(golden.passport as unknown as Omit<TextPassport, "metrics">), metrics: undefined as never };
}

const deps = {
  loadCheckerPrompt: async () => ({ text: "SPECIFIC-PROMPT", version: "1" }),
  loadBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
};

const goodConclusion = {
  checkerId: "groundedness",
  score: 0.55,
  issues: [
    {
      quote: "я закрыл долги на 600 000",
      claimId: "C4",
      reason: "В бандле названы 18 000 и 70 000, суммы 600 000 нет ни в одном фрагменте. Число не выводится из названных: ни сумма, ни разность их не дают. Исправленное место должно убрать сумму или заменить её значением из бандла.",
      severity: "high",
    },
  ],
};

// 1. Счастливый путь: base+specific в system, находка по неподтверждённому, claimId сохранён.
test("checkGroundedness: валидное заключение, base+specific в system, claimId уцелел", async () => {
  const chat: ChatFn = async (messages) => {
    assert.match(messages[0].content, /BASE-PROMPT/);
    assert.match(messages[0].content, /SPECIFIC-PROMPT/);
    assert.doesNotMatch(
      messages[1].content,
      /Подозрительные места \(suspicious\):/,
      "groundedness не должен получать блок suspicious даже при непустом passport.suspicious",
    );
    assert.doesNotMatch(messages[1].content, /\(подозрительных мест нет\)/);
    assert.match(messages[1].content, /БАНДЛ/);
    assert.match(messages[1].content, /\[P1\]/);
    return { text: JSON.stringify(goodConclusion), model: "deepseek-x", fallback: false, cost: 0.02 };
  };
  const result = await checkGroundedness(
    { text: golden.text, passport: passport(), bundleContext: BUNDLE, pillar: "PROOF", topic: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 0.55);
  assert.equal(result.conclusion.issues.length, 1);
  assert.equal(result.conclusion.issues[0].claimId, "C4");
  assert.equal(result.conclusion.issues[0].severity, "high");
  assert.equal(result.promptVersion, "1");
  assert.equal(result.basePromptVersion, "3");
  assert.equal(result.attempts, 2);
});

// 2. Гигиена: битая цитата и чужой claimId — дропы; score вне [0,1] — ошибка валидации.
test("validateCheckerAnswer: битая цитата/чужой claimId/severity — дропы с счётчиком", () => {
  const claimIds = new Set(["C1", "C4"]);
  const raw = {
    score: 0.5,
    issues: [
      { quote: "этой фразы нет в тексте", reason: "x", severity: "low" },
      { quote: "я закрыл долги на 600 000", claimId: "C99", reason: "x", severity: "low" },
      { quote: "я закрыл долги на 600 000", reason: "x", severity: "critical" },
      { quote: "я закрыл долги на 600 000", claimId: "C4", reason: "полное объяснение", severity: "high" },
    ],
  };
  const v = validateCheckerAnswer(raw, golden.text, claimIds);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.value.issues.length, 1);
    assert.equal(v.droppedQuotes, 3);
  }
  const noScore = validateCheckerAnswer({ issues: [] }, golden.text, claimIds);
  assert.equal(noScore.ok, true, "score не требуется от модели — считается кодом");
  const extraScore = validateCheckerAnswer({ score: 1.4, issues: [] }, golden.text, claimIds);
  assert.equal(extraScore.ok, true, "лишнее поле score от модели игнорируется");
});

// 3. Retry в x2: мусор дважды в слоте A, затем валидный JSON -> 3 попытки A + 1 попытка B = 4.
test("checkGroundedness: мусор дважды, затем валидный -> попытка 3", async () => {
  let callsA = 0;
  const chatA: ChatFn = async () => {
    callsA += 1;
    if (callsA < 3) return { text: "проза без json", model: "m", fallback: false, cost: 0.01 };
    return { text: JSON.stringify(goodConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  const chatB: ChatFn = async () => ({ text: JSON.stringify(goodConclusion), model: "m-b", fallback: false, cost: 0.01 });
  const result = await checkGroundedness(
    { text: golden.text, passport: passport(), bundleContext: BUNDLE, pillar: "PROOF", topic: null },
    chatA,
    { ...deps, chatB },
  );
  assert.equal(callsA, 3);
  assert.equal(result.attempts, 4);
});

// 3b. Всегда мусор -> throw (пустого заключения дальше не уходит).
test("checkGroundedness: всегда мусор -> throw после всех попыток", async () => {
  const chat: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.01 });
  await assert.rejects(
    checkGroundedness(
      { text: golden.text, passport: passport(), bundleContext: BUNDLE, pillar: "PROOF", topic: null },
      chat,
      deps,
    ),
    /не удалось получить валидное заключение/,
  );
});

// 4. Вердикт кодом: high у hard-чекера при score 0.9 -> fail; 0.5 -> warn; чисто -> pass; все упали -> null.
test("computeVerdict: high(hard)->fail, score 0.5->warn, чисто->pass, все упали->null", () => {
  const entry = (over: Partial<CheckerEntry>): CheckerEntry => ({
    checkerId: "groundedness", round: 1, score: 0.9, issues: [], metrics: {}, model: "m",
    promptVersion: "1", basePromptVersion: "1", attempts: 1, droppedQuotes: 0, error: null, ...over,
  });
  assert.equal(computeVerdict([entry({ issues: [{ quote: "q", claimId: "C4", reason: "r", severity: "high" }] })]), "fail");
  assert.equal(computeVerdict([entry({ score: 0.5 })]), "warn");
  assert.equal(computeVerdict([entry({})]), "pass");
  assert.equal(computeVerdict([entry({ score: null, error: "boom" })]), null);
});

// 5. Нет бандла: шаг валидации падает исключением, persist не зовётся, пустых заключений нет.
test("runValidation без bundleContext: throw, persist не зван, chat чекера не зван", async () => {
  let chatCalls = 0;
  const chat: ChatFn = async (messages) => {
    chatCalls += 1;
    // Единственный вызов — аналитик с золотым паспортом.
    assert.match(messages[0].content, /SYSTEM-PROMPT/);
    return { text: JSON.stringify(golden.passport), model: "m", fallback: false, cost: 0.01 };
  };
  let persisted = false;
  await assert.rejects(
    runValidation(
      { text: golden.text, pillar: "PROOF", topic: null, generatedPostId: "post1", pipelineRunId: "run1" },
      {
        chat,
        loadMarkerRules: async () => markerRules(),
        loadAnalystPrompt: async () => ({ text: "SYSTEM-PROMPT", version: "1" }),
        persistValidationRun: async () => {
          persisted = true;
          return "vr1";
        },
      },
    ),
    /нет bundleContext/,
  );
  assert.equal(chatCalls, 1, "чекер не должен звать LLM без бандла");
  assert.equal(persisted, false, "при падении шага запись в ValidationRun не пишется");
});

// 6. Persist: тот же хеш при пустых checks — дописывает чеки update'ом, не пропускает.
test("saveValidationRun: тот же хеш + пустые checks -> update с чеками", async () => {
  const calls: string[] = [];
  const text = golden.text;
  const client = {
    validationRun: {
      findUnique: async () => ({ id: "vr1", inputHash: inputHash(text), verdict: null }),
      update: async () => { calls.push("update"); return { id: "vr1" }; },
      create: async () => { calls.push("create"); return { id: "vr2" }; },
    },
  } as never;
  const id = await saveValidationRun(
    {
      generatedPostId: "post1",
      pipelineRunId: "run1",
      pillar: "PROOF",
      inputText: text,
      analysis: [{ round: 1, model: "m", promptVersion: "1", passport: passport() }],
      checks: [{
        checkerId: "groundedness", round: 1, score: 0.9, issues: [], metrics: {}, model: "m",
        promptVersion: "1", basePromptVersion: "1", attempts: 1, droppedQuotes: 0, error: null,
      }],
      verdict: "pass",
    },
    { client },
  );
  assert.equal(id, "vr1");
  assert.deepEqual(calls, ["update"]);
});

test("saveValidationRun: без generatedPostId + validationRunId -> update вместо дубля create", async () => {
  const calls: string[] = [];
  let updatedWhereId: string | null = null;
  const client = {
    validationRun: {
      findUnique: async () => { calls.push("findUnique"); return null; },
      update: async (args: { where: { id: string } }) => {
        calls.push("update");
        updatedWhereId = args.where.id;
        return { id: args.where.id };
      },
      create: async () => { calls.push("create"); return { id: "vr-dup" }; },
    },
  } as never;
  const id = await saveValidationRun(
    {
      validationRunId: "vr-regen-1",
      generatedPostId: null,
      pipelineRunId: "run1",
      targetKind: "regenerated",
      pillar: "PROOF",
      inputText: golden.text,
      analysis: [{ round: 1, model: "m", promptVersion: "1", passport: passport() }],
      checks: [],
      verdict: "pass",
      durationMs: 1234,
    },
    { client },
  );
  assert.equal(id, "vr-regen-1");
  assert.equal(updatedWhereId, "vr-regen-1");
  assert.deepEqual(calls, ["update"]);
});
