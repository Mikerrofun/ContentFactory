// Тесты чекера ai_tells по плану AiTellsAgent §8: mock-chat, без БД/сети.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkAiTells, aiTellsEntry } from "../../steps/checkers/ai-tells";
import { computeVerdict } from "../../steps/checkers/verdict";
import { validateCheckerAnswer } from "../../steps/checkers/validate";
import { runValidation } from "../../index";
import type { ValidationDeps } from "../../index";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry } from "../../steps/checkers/types";
import type { TextPassport } from "../../steps/analyst/types";

// Синтетический пост с двумя маркерами реестра: постановка М04 + контраст ради веса М01.
const TEXT_TELLS = [
  "Давайте разберём, как устроен сайт. Это не просто приём, это мышление предпринимателя.",
  "И тут — самое интересное: три клиента в месяц дают первые заявки.",
  "Я просто показываю, как это было у меня, на своём примере.",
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
  // Паспорт под синтетический пост TEXT_TELLS: опоры ai_tells для навигации.
  const base = {
    ...(golden.passport as unknown as Omit<TextPassport, "metrics">),
    summary: "Синтетический пост для тестов ai_tells",
    claims: [
      { id: "C1", type: "fact" as const, text: "Три клиента в месяц дают первые заявки", quote: "три клиента в месяц дают первые заявки", paragraphIndex: 1 },
    ],
    numbers: [] as TextPassport["numbers"],
    timeline: [
      { kind: "marker" as const, quotes: ["в месяц"], paragraphIndex: 0 },
    ],
    repetitions: [
      { kind: "time_marker" as const, quotes: ["в месяц"], paragraphIndexes: [0, 1] },
    ],
    voiceObservations: [
      { tag: "постановка", quote: "давайте разберём", paragraphIndex: 0 },
    ],
    transitions: {
      openings: ["Давайте разберём, как устроен сайт"],
      finale: ["Я просто показываю, как это было у меня"],
    },
    suspicious: [
      { quote: "самое интересное", paragraphIndex: 1, reason: "разгон перед рядовым фактом" },
    ],
  };
  return {
    ...base,
    metrics: {
      textLen: TEXT_TELLS.length,
      paragraphCount: 3,
      paragraphs: [{ chars: 10 }, { chars: 10 }, { chars: 10 }],
      avgSentenceWords: 8,
      longSentenceShare: 0.1,
      antiCount: 3,
      bioCount: 0,
      emotionalCount: 0,
      fearClosedCount: 0,
      fearClosed: [],
      dashDensity: 0.02,
    },
  };
}
const deps = {
  loadCheckerPrompt: async () => ({ text: "AI-TELLS-PROMPT", version: "1" }),
  loadBasePrompt: async () => ({ text: "BASE-PROMPT", version: "3" }),
};

const tellsConclusion = {
  checkerId: "ai_tells",
  score: 0.68,
  issues: [
    {
      quote: "Давайте разберём, как устроен сайт",
      reason: "Маркер М04 «Постановочный разгон и прочистка горла»: зачин «давайте разберём» объявляет содержание вместо того, чтобы сразу назвать факт. Фраза сигнализирует важность и обещает разбор, но ничего пока не добавляет: модель выбрала театральный зачин вместо прямого предложения. Такое предложение пригодно любому посту на тему, поэтому это именно машинная постановка, а не намеренная интродукция. Отдельный зачин перед рядовым утверждением — сильный маркер, и в этой цитате механизм виден полностью.",
      severity: "medium",
    },
    {
      quote: "Это не просто приём, это мышление предпринимателя",
      reason: "Маркер М01 «Не X, а Y» — противопоставление ради веса: негативная половина «не просто приём» называет то, чего никто не утверждал. Она ничего не уточняет, а лишь делает позитивную половину крупнее за счёт театральной подсветки. Читатель получает Y с искусственным весом вместо Y как plain факта, который можно было бы назвать прямо. В этой цитате обе половины не несут раздельной информации, поэтому это контраст ради веса, а не исправление убеждения читателя.",
      severity: "medium",
    },
  ],
};

const cleanConclusion = { checkerId: "ai_tells", score: 1.0, issues: [] as unknown[] };

// 1. Счастливый путь: system из ДВУХ частей (base -> специфичный, без GUARDRAILS), в user —
// пост с [Pn], паспорт с опорами ai_tells, без бандла и без заголовка; номера маркеров
// в reason — только контракт мока (код их не гейтит).
test("checkAiTells: system из двух частей base/specific, user без бандла, находки с номерами маркеров", async () => {
  const chat: ChatFn = async (messages) => {
    const sys = messages[0].content;
    const baseAt = sys.indexOf("BASE-PROMPT");
    const specAt = sys.indexOf("AI-TELLS-PROMPT");
    assert.ok(baseAt >= 0 && specAt > baseAt, "порядок: base -> specific");
    assert.equal(sys.split("---").length, 2, "ровно две части system (один разделитель), третьей нет");
    assert.doesNotMatch(sys, /GUARDRAILS/);

    const user = messages[1].content;
    assert.match(user, /ТЕКСТ ПОСТА/);
    assert.match(user, /\[P1\]/);
    assert.match(user, /Абзацы \(paragraphs\)/);
    assert.match(user, /Временная шкала \(timeline\)/);
    assert.match(user, /marker \[P1\]: «в месяц»/, "0-based paragraphIndex=0 должен форматироваться как 1-based [P1], а не [P0]");
    assert.doesNotMatch(user, /\[P0\]/);
    assert.match(user, /Повторы \(repetitions\)/);
    assert.match(user, /time_marker \[P1, P2\]: «в месяц»/);
    assert.match(user, /постановка \[P1\]: «давайте разберём»/);
    assert.match(user, /Подозрительные места \(suspicious\)/);
    assert.match(user, /\[P2\] «самое интересное»/);
    assert.match(user, /Кодовые метрики \(metrics/);
    assert.match(user, /dashDensity/);
    assert.match(user, /antiCount/);
    assert.match(user, /longSentenceShare/);
    assert.doesNotMatch(user, /БАНДЛ/, "бандла в запросе ai_tells нет");
    assert.doesNotMatch(user, /Заголовок/, "заголовок в проверку не входит");

    return { text: JSON.stringify(tellsConclusion), model: "tells-x", fallback: false, cost: 0.02 };
  };
  const result = await checkAiTells(
    { text: TEXT_TELLS, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chat,
    deps,
  );
  // x2-ансамбль: оба слота выдали 2 medium на одни и те же места -> консенсус medium+medium = 2 high -> 0.50 - 0.15 = 0.35
  assert.equal(result.conclusion.score, 0.35);
  assert.equal(result.conclusion.issues.length, 2);
  assert.match(result.conclusion.issues[0].reason, /М04 «Постановочный разгон/);
  assert.match(result.conclusion.issues[1].reason, /М01 «Не X, а Y»/);
  assert.equal(result.conclusion.issues[0].severity, "high");
  assert.equal(result.conclusion.issues[0].agreedByBoth, true);
  assert.equal(result.conclusion.issues[0].claimId, undefined, "находки про форму без привязки к реестру — допустимо");
  assert.equal(result.promptVersion, "1");
  assert.equal(result.basePromptVersion, "3");
  assert.equal(result.attempts, 2);
});

// Чистый пост: нет находок -> score ровно 1.0 (якорь промта; код это не гейтит, проверяем контракт мока).
test("checkAiTells: чистый пост -> пустые issues и score 1.0", async () => {
  const chat: ChatFn = async () => ({ text: JSON.stringify(cleanConclusion), model: "tells-x", fallback: false, cost: 0.01 });
  const result = await checkAiTells(
    { text: TEXT_TELLS, passport: passport(), pillar: "METHOD", topic: null, format: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 1.0);
  assert.deepEqual(result.conclusion.issues, []);
  assert.equal(result.attempts, 2);
});


// 2+. Гигиена общая: битая цитата/склейка через многоточие/чужой claimId/severity вне allowlist — дропы;
// score вне [0,1] — ошибка целиком (ретрай). Severity код не гейтит: high пройдёт валидацию —
// запрет high живёт только в промте (§5 плана); ai_tells не hard.
test("validateCheckerAnswer(ai_tells): битая цитата/склейка/чужой claimId/severity — дропы; score вне [0,1] — ретрай", () => {
  const claimIds = new Set(["C1"]);
  const raw = {
    score: 0.68,
    issues: [
      { quote: "этой фразы нет в тексте", reason: "x", severity: "medium" },
      { quote: "Давайте разберём, как устроен сайт. …три клиента в месяц", reason: "x", severity: "medium" },
      { quote: "Это не просто приём, это мышление предпринимателя", claimId: "C99", reason: "x", severity: "medium" },
      { quote: "Это не просто приём, это мышление предпринимателя", reason: "x", severity: "critical" },
      { quote: "Это не просто приём, это мышление предпринимателя", claimId: "C1", reason: "полное объяснение", severity: "medium" },
    ],
  };
  const v = validateCheckerAnswer(raw, TEXT_TELLS, claimIds);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.value.issues.length, 1);
    assert.equal(v.value.issues[0].claimId, "C1");
    assert.equal(v.droppedQuotes, 4);
  }
  const noScore = validateCheckerAnswer({ issues: [] }, TEXT_TELLS, claimIds);
  assert.equal(noScore.ok, true, "score от модели не требуется");
  const extraScore = validateCheckerAnswer({ score: 1.2, issues: [] }, TEXT_TELLS, claimIds);
  assert.equal(extraScore.ok, true, "лишнее поле score от модели игнорируется");

  const highPasses = validateCheckerAnswer(
    { score: 0.9, issues: [{ quote: "Это не просто приём, это мышление предпринимателя", reason: "r", severity: "high" }] },
    TEXT_TELLS,
    claimIds,
  );
  assert.equal(highPasses.ok, true, "валидатор формы severity не гейтит; тяжесть ai_tells считает код (score.ts/verdict.ts)");
});

// 3. Retry общий: мусор дважды, затем валидный JSON -> успех на попытке 3.
test("checkAiTells: мусор дважды, затем валидный -> попытка 3", async () => {
  let callsA = 0;
  const chatA: ChatFn = async () => {
    callsA += 1;
    if (callsA < 3) return { text: "проза без json", model: "m", fallback: false, cost: 0.01 };
    return { text: JSON.stringify(tellsConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  const chatB: ChatFn = async () => ({ text: JSON.stringify(tellsConclusion), model: "m-b", fallback: false, cost: 0.01 });
  const result = await checkAiTells(
    { text: TEXT_TELLS, passport: passport(), pillar: "PROOF", topic: null, format: null },
    chatA,
    { ...deps, chatB },
  );
  assert.equal(callsA, 3);
  assert.equal(result.attempts, 4);
  assert.equal(result.conclusion.issues.length, 2);
});

test("checkAiTells: всегда мусор -> throw после всех попыток", async () => {
  const chat: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.01 });
  await assert.rejects(
    checkAiTells({ text: TEXT_TELLS, passport: passport(), pillar: "PROOF", topic: null, format: null }, chat, deps),
    /не удалось получить валидное заключение/,
  );
});

// 4. Вердикт кодом: ai_tells warn-only — medium/score<0.7 дают warn, fail сам не даёт.
test("computeVerdict(ai_tells): medium -> warn (не fail), score 0.5 -> warn, чисто -> pass; entry несёт checkerId", () => {
  const entry = aiTellsEntry(1, {
    conclusion: { score: 0.68, issues: [{ quote: "Давайте разберём, как устроен сайт", reason: "r", severity: "medium" }] },
    model: "m",
    cost: 0.01,
    promptVersion: "1",
    basePromptVersion: "3",
    attempts: 1,
    droppedQuotes: 0,
  });
  assert.equal(entry.checkerId, "ai_tells");
  assert.equal(entry.score, 0.68);
  assert.deepEqual(entry.metrics, {}, "блока metrics нет — только score");
  assert.equal(computeVerdict([entry]), "warn", "medium у ai_tells — warn, не fail");

  const mk = (over: Partial<CheckerEntry>): CheckerEntry => ({
    checkerId: "ai_tells", round: 1, score: 1.0, issues: [], metrics: {}, model: "m", cost: 0,
    promptVersion: "1", basePromptVersion: "1", attempts: 1, droppedQuotes: 0, error: null, ...over,
  });
  assert.equal(computeVerdict([mk({ score: 0.5 })]), "warn");
  assert.equal(computeVerdict([mk({})]), "pass");
  assert.equal(
    computeVerdict([mk({ score: 0.9, issues: [{ quote: "q", reason: "r", severity: "high" }] })]),
    "fail",
    "ai_tells hard с 16.12.2026: high от модели даёт fail",
  );
});

// Работает без заголовка даже при title в паспорте и без бандла (вход чекера их не принимает).
test("checkAiTells: без заголовка даже при title в паспорте, без бандла", async () => {
  const p: TextPassport = {
    ...passport(),
    title: { quote: "Стыдно было вешать рекламу", observations: ["судя по посту"] },
  };
  const chat: ChatFn = async (messages) => {
    const user = messages[1].content;
    assert.doesNotMatch(user, /Стыдно было вешать рекламу/, "заголовок в проверку не входит");
    assert.doesNotMatch(user, /БАНДЛ/);
    return { text: JSON.stringify(cleanConclusion), model: "tells-x", fallback: false, cost: 0.01 };
  };
  const result = await checkAiTells(
    { text: TEXT_TELLS, passport: p, pillar: "METHOD", topic: null, format: null },
    chat,
    deps,
  );
  assert.equal(result.conclusion.score, 1.0);
});


// Маршрутизатор mock-chat сквозных тестов: аналитик (SYSTEM-PROMPT) -> groundedness
// (SPECIFIC-PROMPT, без GUARDRAILS/VOICE-TONE/AI-TELLS/STRUCTURE) -> compliance (GUARDRAILS-TEXT)
// -> voice_tone -> ai_tells (AI-TELLS-PROMPT) -> structure (STRUCTURE-PROMPT, чистый).
function orchestratorChat(aiTells: "clean" | "garbage"): ChatFn {
  return async (messages) => {
    const sys = messages[0].content;
    if (/SYSTEM-PROMPT/.test(sys)) {
      return { text: JSON.stringify(golden.passport), model: "analyst-m", fallback: false, cost: 0.01 };
    }
    if (/STRUCTURE-PROMPT/.test(sys)) {
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/, "третьей части system у structure нет");
      assert.doesNotMatch(sys, /AI-TELLS-PROMPT/, "чужих специфичных промтов в system нет");
      return { text: JSON.stringify({ checkerId: "structure", score: 1.0, issues: [] }), model: "struct-m", fallback: false, cost: 0.01 };
    }
    if (/AI-TELLS-PROMPT/.test(sys)) {
      assert.doesNotMatch(sys, /GUARDRAILS-TEXT/, "третьей части system у ai_tells нет");
      assert.doesNotMatch(sys, /VOICE-TONE-PROMPT/, "чужих специфичных промтов в system нет");
      assert.doesNotMatch(sys, /STRUCTURE-PROMPT/);
      if (aiTells === "garbage") return { text: "мусор без json", model: "tells-m", fallback: false, cost: 0.01 };
      return { text: JSON.stringify(cleanConclusion), model: "tells-m", fallback: false, cost: 0.01 };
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

// 5b. Падение ai_tells после ретраев в сквозном прогоне: весь шаг падает исключением,
// persist НЕ зван, цена попыток — один recordCost (семантика оркестратора).
test("runValidation: всегда мусор у ai_tells -> throw, persist не зван, один recordCost", async () => {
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
    /ai_tells(\/[AB])?: не удалось получить валидное заключение/,
  );

  assert.equal(persistCalls, 0, "упавший шаг запись в ValidationRun не пишет");
  assert.equal(costs.length, 1);
  assert.equal(costs[0][0], "validation");
  assert.ok(costs[0][1] > 0, `цена попыток не потеряна, получено ${costs[0][1]}`);
});

test("checkAiTells: при пустом suspicious[] секция и заглушка полностью опускаются", async () => {
  const emptySuspiciousPassport = { ...passport(), suspicious: [] };
  const chat: ChatFn = async (messages) => {
    const user = messages[1].content;
    assert.doesNotMatch(user, /Подозрительные места \(suspicious\):/);
    assert.doesNotMatch(user, /\(подозрительных мест нет\)/);
    assert.doesNotMatch(user, /\n\n\n/, "не должно оставаться лишних пустых строк на стыке секций");
    return { text: JSON.stringify(cleanConclusion), model: "m", fallback: false, cost: 0.01 };
  };
  await checkAiTells({ text: TEXT_TELLS, passport: emptySuspiciousPassport, pillar: "PROOF", topic: null, format: null }, chat, deps);
});

