// Тесты чекера structure по плану StructureAgent §8: mock-chat, без БД/сети.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkStructure, structureEntry } from "../../steps/checkers/structure";
import { computeVerdict } from "../../steps/checkers/verdict";
import { validateCheckerAnswer } from "../../steps/checkers/validate";
import { runValidation } from "../../index";
import type { ValidationDeps } from "../../index";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry } from "../../steps/checkers/types";
import type { TextPassport } from "../../steps/analyst/types";

// Синтетический пост по плану §8: разрыв отношения между фрагментами (С01: страх -> индексация
// без восстанавливаемой связи) + повтор числа без прироста (С05, второе вхождение в quote).
const TEXT_STRUCT = [
  "Я боялся вешать рекламу на канал. Мне казалось, что подписчики отвернутся, если я начну так делать.",
  "Индексация страниц в поиске требует корректного robots.txt и карты сайта.",
  "Первый клиент заплатил 18 000 в первый месяц.",
  "Через месяц я снова вспомнил: первый клиент заплатил 18 000 в первый месяц.",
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
  const base = {
    ...(golden.passport as unknown as Omit<TextPassport, "metrics">),
    summary: "Синтетический пост для тестов structure",
    paragraphs: [
      { index: 1, function: "переживание", linkToNeighbor: "страх перед рекламой", chars: 108 },
      { index: 2, function: "технический тезис", linkToNeighbor: null, chars: 83 },
      { index: 3, function: "эпизод", linkToNeighbor: "первый гонорар", chars: 45 },
      { index: 4, function: "возврат к эпизоду", linkToNeighbor: "повтор суммы без нового вывода", chars: 78 },
    ] as TextPassport["paragraphs"],
    claims: [
      { id: "C1", type: "fact" as const, text: "первый клиент заплатил 18 000", quote: "Первый клиент заплатил 18 000 в первый месяц", paragraphIndex: 2 },
      { id: "C2", type: "fact" as const, text: "первый клиент заплатил 18 000 (повторно)", quote: "первый клиент заплатил 18 000 в первый месяц", paragraphIndex: 3 },
    ],
    numbers: [
      { kind: "number" as const, value: "18 000", quote: "18 000 в первый месяц", paragraphIndex: 2 },
      { kind: "number" as const, value: "18 000", quote: "18 000 в первый месяц", paragraphIndex: 3 },
    ],
    timeline: [] as TextPassport["timeline"],
    repetitions: [{ kind: "fact" as const, quotes: ["18 000 в первый месяц"], paragraphIndexes: [2, 3] }],
    voiceObservations: [] as TextPassport["voiceObservations"],
    transitions: {
      openings: ["Я боялся вешать рекламу на канал"],
      finale: ["первый клиент заплатил 18 000 в первый месяц"],
    },
    suspicious: [
      { quote: "Индексация страниц в поиске требует корректного robots.txt", paragraphIndex: 1, reason: "абзац о индексации без заявленной связи с предыдущим" },
    ],
  };
  return {
    ...base,
    metrics: {
      textLen: TEXT_STRUCT.length,
      paragraphCount: 4,
      paragraphs: [{ chars: 108 }, { chars: 83 }, { chars: 45 }, { chars: 78 }],
      avgSentenceWords: 8,
      longSentenceShare: 0.05,
      antiCount: 0,
      bioCount: 0,
      emotionalCount: 0,
      fearClosedCount: 0,
      fearClosed: [],
      dashDensity: 0,
    },
  };
}
const deps = {
  loadCheckerPrompt: async () => ({ text: "STRUCTURE-PROMPT", version: "1" }),
  loadBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
};
const structConclusion = {
  checkerId: "structure",
  score: 0.68,
  issues: [
    {
      quote: "Индексация страниц в поиске требует корректного robots.txt и карты сайта",
      reason: "Маркер С01 «Разрыв между фрагментами — не восстанавливается отношение»: предыдущий фрагмент [P1] — переживание автора о страхе перед рекламой, а этот фрагмент [P2] внезапно вводит технический тезис об индексации. Из текста не выводимо никакое отношение между ними: ни причина, ни пример, ни контраст — читателю приходится выдумывать отсутствующее звено самому. Такая брешь ломает ход мысли именно в этом стыке, потому что следующий фрагмент уже опирается на эпизод, не связанный ни с одним из двух предыдущих. Естественного прочтения, при котором абзацы связаны, в тексте нет.",
      severity: "medium",
    },
    {
      quote: "первый клиент заплатил 18 000 в первый месяц",
      claimId: "C2",
      reason: "Маркер С05 «Повтор факта без новой функции или смыслового прироста»: факт впервые назван в [P3] («Первый клиент заплатил 18 000 в первый месяц»), а здесь, в [P4], повторяется дословно без условия, сравнения, следствия или новой функции. Читатель уже получил эту информацию, и повторное появление ничего не уточняет и не переосмысливает. Из-за этого фрагмент занимает место, не продвигая мысль, и ослабляет завершающую часть текста. Никакого естественного прироста повтор не несёт.",
      severity: "low",
    },
  ],
};

const cleanConclusion = { checkerId: "structure", score: 1.0, issues: [] as unknown[] };

// 1. Счастливый путь: system из ДВУХ частей (base -> специфичный, без GUARDRAILS), в user —
// пост с [Pn] и ПОЛНЫЙ паспорт целиком (все блоки, включая paragraphs/metrics), без бандла
// и без заголовка; номера маркеров в reason — только контракт мока (код их не гейтит).
test("checkStructure: system из двух частей base/specific, user без бандла, полный паспорт, находки С01/С05", async () => {
  const chat: ChatFn = async (messages) => {
    const sys = messages[0].content;
    const baseAt = sys.indexOf("BASE-PROMPT");
    const specAt = sys.indexOf("STRUCTURE-PROMPT");
    assert.ok(baseAt >= 0 && specAt > baseAt, "порядок: base -> specific");
    assert.equal(sys.split("---").length, 2, "ровно две части system (один разделитель), третьей нет");
    assert.doesNotMatch(sys, /GUARDRAILS/);

    const user = messages[1].content;
    assert.match(user, /ТЕКСТ ПОСТА/);
    assert.match(user, /\[P1\]/);
    assert.match(user, /Сводка:/);
    assert.match(user, /Абзацы \(paragraphs\)/);
    assert.match(user, /функция: переживание/);
    assert.match(user, /связь с соседом: страх перед рекламой/);
    assert.match(user, /Утверждения \(claims\)/);
    assert.match(user, /C2 \[fact\] \[P4\]/);
    assert.match(user, /Числа \(numbers\)/);
    assert.match(user, /Временная шкала \(timeline\)/);
    assert.match(user, /Повторы \(repetitions\)/);
    assert.match(user, /fact \[P3, P4\]: «18 000 в первый месяц»/);
    assert.match(user, /Наблюдения аналитика \(voiceObservations\)/);
    assert.match(user, /Переходы \(transitions\)/);
    assert.match(user, /Подозрительные места \(suspicious\)/);
    assert.match(user, /Кодовые метрики \(metrics/);
    assert.match(user, /paragraphs\[\]\.chars: 108, 83, 45, 78/);
    assert.match(user, /dashDensity: 0/);
    assert.match(user, /antiCount: 0/);
    assert.doesNotMatch(user, /БАНДЛ/, "бандла в запросе structure нет");
    assert.doesNotMatch(user, /Заголовок/, "заголовок в проверку не входит");

    return { text: JSON.stringify(structConclusion), model: "struct-x", fallback: false, cost: 0.02 };
  };
  const result = await checkStructure(
    { text: TEXT_STRUCT, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chat,
    deps,
  );
  // x2-ансамбль warn-only: medium+medium -> medium, low+low -> low -> 1 medium + 1 low = 0.68 - 0.02 = 0.66
  assert.equal(result.conclusion.score, 0.66);
  assert.equal(result.conclusion.issues.length, 2);
  assert.match(result.conclusion.issues[0].reason, /С01 «Разрыв между фрагментами/);
  assert.match(result.conclusion.issues[1].reason, /С05 «Повтор факта/);
  assert.equal(result.conclusion.issues[0].severity, "medium");
  assert.equal(result.conclusion.issues[1].severity, "low");
  assert.equal(result.conclusion.issues[1].claimId, "C2", "С05 — про конкретное повторное утверждение реестра");
  assert.equal(result.promptVersion, "1");
  assert.equal(result.basePromptVersion, "3");
  assert.equal(result.attempts, 2);
});

test("checkStructure: чистый пост -> пустые issues и score 1.0", async () => {
  const chat: ChatFn = async () => ({ text: JSON.stringify(cleanConclusion), model: "struct-x", fallback: false, cost: 0.01 });
  const result = await checkStructure(
    { text: TEXT_STRUCT, passport: passport(), pillar: "METHOD", topic: null, format: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 1.0);
  assert.deepEqual(result.conclusion.issues, []);
  assert.equal(result.attempts, 2);
});
// 2+. Гигиена общая: битая цитата/склейка через многоточие/чужой claimId/severity вне allowlist — дропы;
// score вне [0,1] — ошибка целиком (ретрай). Severity код не гейтит: high пройдёт валидацию —
// запрет high живёт только в промте (§5 плана); structure не hard.
test("validateCheckerAnswer(structure): битая цитата/склейка/чужой claimId/severity — дропы; score вне [0,1] — ретрай", () => {
  const claimIds = new Set(["C1", "C2"]);
  const raw = {
    score: 0.68,
    issues: [
      { quote: "этой фразы нет в тексте", reason: "x", severity: "medium" },
      { quote: "Индексация страниц в поиске требует. …Первый клиент заплатил", reason: "x", severity: "medium" },
      { quote: "первый клиент заплатил 18 000 в первый месяц", claimId: "C99", reason: "x", severity: "low" },
      { quote: "первый клиент заплатил 18 000 в первый месяц", reason: "x", severity: "critical" },
      { quote: "первый клиент заплатил 18 000 в первый месяц", claimId: "C2", reason: "полное объяснение", severity: "low" },
    ],
  };
  const v = validateCheckerAnswer(raw, TEXT_STRUCT, claimIds);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.value.issues.length, 1);
    assert.equal(v.value.issues[0].claimId, "C2");
    assert.equal(v.droppedQuotes, 4);
  }
  const noScore = validateCheckerAnswer({ issues: [] }, TEXT_STRUCT, claimIds);
  assert.equal(noScore.ok, true, "score от модели не требуется");
  const extraScore = validateCheckerAnswer({ score: 1.2, issues: [] }, TEXT_STRUCT, claimIds);
  assert.equal(extraScore.ok, true, "лишнее поле score от модели игнорируется");

  const highPasses = validateCheckerAnswer(
    { score: 0.9, issues: [{ quote: "первый клиент заплатил 18 000 в первый месяц", reason: "r", severity: "high" }] },
    TEXT_STRUCT,
    claimIds,
  );
  assert.equal(highPasses.ok, true, "код severity не гейтит — гейтит промт (позже, по данным Shadow, вопрос владельцу)");
});

test("checkStructure: мусор дважды, затем валидный -> попытка 3", async () => {
  let callsA = 0;
  const chatA: ChatFn = async () => {
    callsA += 1;
    if (callsA < 3) return { text: "проза без json", model: "m", fallback: false, cost: 0.01 };
    return { text: JSON.stringify(structConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  const chatB: ChatFn = async () => ({ text: JSON.stringify(structConclusion), model: "m-b", fallback: false, cost: 0.01 });
  const result = await checkStructure(
    { text: TEXT_STRUCT, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chatA,
    { ...deps, chatB },
  );
  assert.equal(callsA, 3);
  assert.equal(result.attempts, 4);
  assert.equal(result.conclusion.issues.length, 2);
});

test("checkStructure: всегда мусор -> throw после всех попыток", async () => {
  const chat: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.01 });
  await assert.rejects(
    checkStructure({ text: TEXT_STRUCT, passport: passport(), pillar: "PROOF", topic: null, format: null }, chat, deps),
    /не удалось получить валидное заключение/,
  );
});

test("computeVerdict(structure): medium -> warn (не fail), score 0.5 -> warn, чисто -> pass; entry несёт checkerId", () => {
  const entry = structureEntry(1, {
    conclusion: { score: 0.68, issues: [{ quote: "Индексация страниц в поиске требует корректного robots.txt и карты сайта", reason: "r", severity: "medium" }] },
    model: "m",
    cost: 0.01,
    promptVersion: "1",
    basePromptVersion: "3",
    attempts: 1,
    droppedQuotes: 0,
  });
  assert.equal(entry.checkerId, "structure");
  assert.equal(entry.score, 0.68);
  assert.deepEqual(entry.metrics, {}, "блока metrics нет — только score");
  assert.equal(computeVerdict([entry]), "warn", "medium у structure — warn, не fail");

  const mk = (over: Partial<CheckerEntry>): CheckerEntry => ({
    checkerId: "structure", round: 1, score: 1.0, issues: [], metrics: {}, model: "m", cost: 0,
    promptVersion: "1", basePromptVersion: "1", attempts: 1, droppedQuotes: 0, error: null, ...over,
  });
  assert.equal(computeVerdict([mk({ score: 0.5 })]), "warn");
  assert.equal(computeVerdict([mk({})]), "pass");
  assert.equal(
    computeVerdict([mk({ score: 0.9, issues: [{ quote: "q", reason: "r", severity: "high" }] })]),
    "pass",
    "structure не hard: даже гипотетический high от модели fail не даёт (код severity не гейтит)",
  );
});

test("checkStructure: без заголовка даже при title в паспорте, без бандла", async () => {
  const p: TextPassport = {
    ...passport(),
    title: { quote: "Стыдно было вешать рекламу", observations: ["судя по посту"] },
  };
  const chat: ChatFn = async (messages) => {
    const user = messages[1].content;
    assert.doesNotMatch(user, /Стыдно было вешать рекламу/, "заголовок в проверку не входит");
    assert.doesNotMatch(user, /БАНДЛ/);
    return { text: JSON.stringify(cleanConclusion), model: "struct-x", fallback: false, cost: 0.01 };
  };
  const result = await checkStructure(
    { text: TEXT_STRUCT, passport: p, pillar: "METHOD", topic: null, format: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 1.0);
});
// Маршрутизатор mock-chat сквозных тестов: аналитик (SYSTEM-PROMPT) -> groundedness
// (SPECIFIC-PROMPT, без GUARDRAILS/VOICE-TONE/AI-TELLS/STRUCTURE) -> compliance (GUARDRAILS-TEXT)
// -> voice_tone -> ai_tells (AI-TELLS-PROMPT) -> structure (STRUCTURE-PROMPT).
function orchestratorChat(structure: "clean" | "garbage"): ChatFn {
  return async (messages) => {
    const sys = messages[0].content;
    if (/SYSTEM-PROMPT/.test(sys)) {
      return { text: JSON.stringify(golden.passport), model: "analyst-m", fallback: false, cost: 0.01 };
    }
    if (/STRUCTURE-PROMPT/.test(sys)) {
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/, "третьей части system у structure нет");
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/, "чужих специфичных промтов в system нет");
      if (structure === "garbage") return { text: "мусор без json", model: "struct-m", fallback: false, cost: 0.01 };
      return { text: JSON.stringify(cleanConclusion), model: "struct-m", fallback: false, cost: 0.01 };
    }
    if (/AI-TELLS-PROMPT/.test(sys)) {
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/, "третьей части system у ai_tells нет");
      assert.doesNotMatch(sys, /VOICE-TONE-PROMPT/);
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      return { text: JSON.stringify({ checkerId: "ai_tells", score: 1.0, issues: [] }), model: "tells-m", fallback: false, cost: 0.01 };
    }
    if (/VOICE-TONE-PROMPT/.test(sys)) {
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/, "третьей части system у voice_tone нет");
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      return { text: JSON.stringify({ checkerId: "voice_tone", score: 1.0, issues: [] }), model: "voice-m", fallback: false, cost: 0.01 };
    }
    if (/GUARDRAILS-TEXT/.test(sys)) {
      assert.doesNotMatch(sys, /VOICE-TONE-PROMPT/);
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      return { text: JSON.stringify({ checkerId: "compliance", score: 1.0, issues: [] }), model: "compliance-m", fallback: false, cost: 0.01 };
    }
    assert.match(sys, /BASE-PROMPT/);
    assert.doesNotMatch(sys, /GUARDRAILS-TEXT/);
    assert.doesNotMatch(sys, /VOICE-TONE-PROMPT/);
    assert.doesNotMatch(sys, /AI-TELLS-PROMPT/);
    assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
    return { text: JSON.stringify({ checkerId: "groundedness", score: 0.85, issues: [] }), model: "grounded-m", fallback: false, cost: 0.01 };
  };
}

function skillsDeps(
  persistValidationRun: NonNullable<ValidationDeps["persistValidationRun"]>,
  recordCost: NonNullable<ValidationDeps["recordCost"]>,
) {
  return {
    loadMarkerRules: async () => markerRules(),
    loadAnalystPrompt: async () => ({ text: "SYSTEM-PROMPT", version: "1" }),
    loadGroundednessPrompt: async () => ({ text: "SPECIFIC-PROMPT", version: "1" }),
    loadCompliancePrompt: async () => ({ text: "COMPLIANCE-PROMPT", version: "1" }),
    loadGuardrails: async () => ({ text: "GUARDRAILS-TEXT", version: "4" }),
    loadVoiceTonePrompt: async () => ({ text: "VOICE-TONE-PROMPT", version: "1" }),
    loadAiTellsPrompt: async () => ({ text: "AI-TELLS-PROMPT", version: "1" }),
    loadStructurePrompt: async () => ({ text: "STRUCTURE-PROMPT", version: "1" }),
    loadSubAgentsBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
    persistValidationRun,
    recordCost,
  };
}

const e2eInput = {
  text: golden.text,
  title: null,
  pillar: "PROOF" as const,
  topic: null,
  format: null,
  generatedPostId: "post1",
  pipelineRunId: "run1",
  bundleContext: "БАНДЛ: 18 000 и 70 000 есть.",
};
// 5. Сквозной runValidation: аналитик (golden) -> groundedness -> compliance -> voice_tone -> ai_tells -> structure,
// пять entry в checks[] (аналитик — в analysis[]), persist один раз,
// цена всех шагов в одном recordCost.
test("runValidation: groundedness + compliance + voice_tone + ai_tells + structure в checks[], вердикт pass, persist один раз, цена одним recordCost", async () => {
  let persistedChecks: CheckerEntry[] = [];
  let persistedVerdict: string | null = null;
  let persistCalls = 0;
  const costs: Array<[string, number]> = [];

  const out = await runValidation(e2eInput, {
    chat: orchestratorChat("clean"),
    ...skillsDeps(
      async (report) => {
        persistCalls += 1;
        persistedChecks = report.checks;
        persistedVerdict = report.verdict;
        return "vr1";
      },
      async (step, cost) => { costs.push([step, cost]); },
    ),
  });

  assert.equal(out.validationRunId, "vr1");
  assert.equal(persistCalls, 1, "persistValidationRun вызван ровно один раз");
  assert.equal(persistedChecks.length, 5, "groundedness + compliance + voice_tone + ai_tells + structure");
  assert.equal(persistedChecks[0].checkerId, "groundedness");
  assert.equal(persistedChecks[1].checkerId, "compliance");
  assert.equal(persistedChecks[2].checkerId, "voice_tone");
  assert.equal(persistedChecks[3].checkerId, "ai_tells");
  assert.equal(persistedChecks[4].checkerId, "structure");
  assert.equal(persistedVerdict, "pass");
  assert.equal(out.verdict, "pass");
  assert.equal(costs.length, 1);
  assert.equal(costs[0][0], "validation");
  assert.ok(costs[0][1] >= 0.06, `цена аналитика+всех чекеров в одном recordCost, получено ${costs[0][1]}`);
});

test("runValidation: всегда мусор у structure -> throw, persist не зван, один recordCost", async () => {
  let persistCalls = 0;
  const costs: Array<[string, number]> = [];

  await assert.rejects(
    runValidation(e2eInput, {
      chat: orchestratorChat("garbage"),
      ...skillsDeps(
        async () => {
          persistCalls += 1;
          return "vrX";
        },
        async (step, cost) => { costs.push([step, cost]); },
      ),
    }),
    /structure(\/[AB])?: не удалось получить валидное заключение/,
  );

  assert.equal(persistCalls, 0, "упавший шаг запись в ValidationRun не пишет");
  assert.equal(costs.length, 1);
  assert.equal(costs[0][0], "validation");
  assert.ok(costs[0][1] > 0, `цена попыток не потеряна, получено ${costs[0][1]}`);
});

test("checkStructure: при пустом suspicious[] секция и заглушка полностью опускаются", async () => {
  const emptySuspiciousPassport = { ...passport(), suspicious: [] };
  const chat: ChatFn = async (messages) => {
    const user = messages[1].content;
    assert.doesNotMatch(user, /Подозрительные места \(suspicious\):/);
    assert.doesNotMatch(user, /\(подозрительных мест нет\)/);
    assert.doesNotMatch(user, /\n\n\n/, "не должно оставаться лишних пустых строк на стыке секций");
    return { text: JSON.stringify(cleanConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  await checkStructure({ text: TEXT_STRUCT, passport: emptySuspiciousPassport, pillar: "PROOF", topic: null, format: null }, chat, deps);
});




