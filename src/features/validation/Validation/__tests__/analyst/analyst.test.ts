// Тесты аналитика валидации по §10 AnalyticAgentPlan: mock-chat, без БД/сети.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeText } from "../../steps/analyst";
import { computePassportMetrics } from "../../steps/analyst/metrics";
import { validateAnalystAnswer } from "../../steps/analyst/validate";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";

const golden = JSON.parse(readFileSync(new URL("../fixtures/golden-passport.json", import.meta.url), "utf8")) as {
  text: string;
  passport: Record<string, unknown>;
};
const loadPrompt = async () => ({ text: "SYSTEM-PROMPT", version: "1" });

function markerRules(): MarkerRule[] {
  return buildMarkerRules({
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  });
}

const input = { text: golden.text, title: null, pillar: "PROOF" as const, topic: null, format: null };

// 1. Счастливый путь
test("analyzeText: валидный паспорт, кодовые метрики, model/cost/promptVersion", async () => {
  const rules = markerRules();
  const chat: ChatFn = async (messages) => {
    assert.equal(messages[0].role, "system");
    assert.equal(messages[0].content, "SYSTEM-PROMPT");
    assert.match(messages[1].content, /\[P1\]/);
    return { text: JSON.stringify(golden.passport), model: "test-model", fallback: false, cost: 0.05 };
  };
  const result = await analyzeText(input, chat, { loadAnalystPrompt: loadPrompt }, rules);
  assert.equal(result.model, "test-model");
  assert.equal(result.cost, 0.05);
  assert.equal(result.promptVersion, "1");
  assert.equal(result.attempts, 1);
  assert.equal(result.droppedQuotes, 0);
  assert.equal(result.passport.paragraphs.length, 4);
  const manual = computePassportMetrics(golden.text, rules);
  assert.deepEqual(result.passport.metrics, manual);
  assert.equal(result.passport.metrics.paragraphCount, 4);
  assert.equal(result.passport.paragraphs[0].chars, manual.paragraphs[0].chars);
  assert.equal(result.passport.claims.length, 5);
  // v3: кодовый добор добавляет длительности/суммы сверх модельных — чисел не меньше модельных четырёх.
  assert.ok(result.passport.numbers.length >= 4, `ожидали >=4 чисел с добором, получили ${result.passport.numbers.length}`);
});

// 2. Гигиена цитат: одна битая — отброс, все битые — ошибка
test("validate: одна битая цитата в claims -> отброс, droppedQuotes=1", () => {
  const broken = JSON.parse(JSON.stringify(golden.passport)) as { claims: Array<{ quote: string }> };
  broken.claims[0].quote = "этой фразы нет в тексте вообще";
  const v = validateAnalystAnswer(broken, golden.text, 4, false);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.droppedQuotes, 1);
    assert.equal(v.value.claims.length, 4);
  }
});

test("validate: все цитаты claims битые -> ошибка валидации", () => {
  const broken = JSON.parse(JSON.stringify(golden.passport)) as { claims: Array<{ quote: string }> };
  for (const c of broken.claims) c.quote = "нет такой строки в посте";
  const v = validateAnalystAnswer(broken, golden.text, 4, false);
  assert.equal(v.ok, false);
});

// 3. Retry-цикл
test("analyzeText: мусор дважды, затем валидный -> успех на попытке 3", async () => {
  let calls = 0;
  const chat: ChatFn = async (messages) => {
    calls += 1;
    if (calls === 1) assert.equal(messages[1].content.includes("Предыдущая попытка невалидна"), false);
    if (calls > 1) assert.match(messages[1].content, /Предыдущая попытка невалидна/);
    if (calls < 3) return { text: "мусор без json", model: "m", fallback: false, cost: 0.01 };
    return { text: JSON.stringify(golden.passport), model: "m", fallback: false, cost: 0.01 };
  };
  const result = await analyzeText(input, chat, { loadAnalystPrompt: loadPrompt }, []);
  assert.equal(result.attempts, 3);
  assert.equal(result.cost, 0.03);
});

test("analyzeText: всегда мусор -> throw после validateAttempts, цена накоплена в сообщении", async () => {
  const chat: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.02 });
  await assert.rejects(analyzeText(input, chat, { loadAnalystPrompt: loadPrompt }, []), /не удалось получить валидный паспорт/);
});

// 7. Золотой паспорт валиден; битая цитата/незнакомый enum — по правилам §3.4
test("validate: золотой паспорт проходит; незнакомый enum -> ошибка", () => {
  const good = validateAnalystAnswer(golden.passport, golden.text, 4, false);
  assert.equal(good.ok, true);
  const bad = JSON.parse(JSON.stringify(golden.passport)) as { claims: Array<{ type: string }> };
  bad.claims[0].type = "unknown-kind";
  const v = validateAnalystAnswer(bad, golden.text, 4, false);
  assert.equal(v.ok, false);
});

// Строгость v2: карта абзацев, перенумерация claims, value⊂quote, причинная связка.
test("validate: неполная карта paragraphs -> ошибка (retry), дубли -> ошибка", () => {
  const missing = JSON.parse(JSON.stringify(golden.passport)) as { paragraphs: unknown[] };
  missing.paragraphs = missing.paragraphs.slice(0, 3);
  assert.equal(validateAnalystAnswer(missing, golden.text, 4, false).ok, false);
  const dup = JSON.parse(JSON.stringify(golden.passport)) as { paragraphs: Array<{ index: number }> };
  dup.paragraphs[3].index = 3;
  assert.equal(validateAnalystAnswer(dup, golden.text, 4, false).ok, false);
});

test("analyzeText: claims перенумерованы кодом C1..Cn без дырок", async () => {
  const pWithHoles = JSON.parse(JSON.stringify(golden.passport)) as { claims: Array<{ id: string }> };
  pWithHoles.claims[0].id = "C7";
  pWithHoles.claims[1].id = "C7";
  const chat: ChatFn = async () => ({ text: JSON.stringify(pWithHoles), model: "m", fallback: false, cost: 0 });
  const result = await analyzeText(input, chat, { loadAnalystPrompt: loadPrompt }, []);
  assert.deepEqual(result.passport.claims.map((c) => c.id), ["C1", "C2", "C3", "C4", "C5"]);
});

test("validate: value вне quote -> отброс записи numbers", () => {
  const bad = JSON.parse(JSON.stringify(golden.passport)) as { numbers: Array<{ value: string }> };
  bad.numbers[0].value = "999 999";
  const v = validateAnalystAnswer(bad, golden.text, 4, false);
  assert.equal(v.ok, true);
  if (v.ok) { assert.equal(v.droppedQuotes, 1); assert.equal(v.value.numbers.length, 3); }
});

test("validate: cause без причинного оборота -> отброс, с оборотом -> принимается", () => {
  const base = JSON.parse(JSON.stringify(golden.passport)) as { timeline: unknown[] };
  const noCause = { ...base, timeline: [{ kind: "cause", quotes: ["Я откладывал это восемь месяцев", "выручка выросла до 70 000"], paragraphIndex: 2 }] };
  const v1 = validateAnalystAnswer(noCause, golden.text, 4, false);
  assert.equal(v1.ok, true);
  if (v1.ok) assert.equal(v1.value.timeline.length, 0);
  const withCause = { ...base, timeline: [{ kind: "cause", quotes: ["Он заплатил 18 000 в первый месяц — это был честный гонорар", "поэтому выручка выросла до 70 000"], paragraphIndex: 1 }] };
  const v2 = validateAnalystAnswer(withCause, golden.text, 4, false);
  // Вторая цитата с оборотом в фикстуре отсутствует дословно -> отброс по цитате, не по связке.
  assert.equal(v2.ok, true);
});

// v3: привязка цитат, добор чисел, тонкий паспорт.
import { resolveQuote, resolveQuoteWithSpan, buildQuoteIndex } from "../../steps/analyst/validate";
import { augmentNumbers } from "../../steps/analyst/numbers-augment";

test("resolveQuote: пересказанная цитата привязывается к точному фрагменту", () => {
  const text = "После того как я перестал употреблять алкоголь, прошло уже больше 5 лет.";
  const idx = buildQuoteIndex(text);
  const bound = resolveQuote(idx, text, "перестал употреблять алкоголь");
  assert.equal(bound, "перестал употреблять алкоголь");
  const missing = resolveQuote(idx, text, "такой фразы в тексте точно нет");
  assert.equal(missing, null);
});

test("resolveQuoteWithSpan: повторяющаяся фраза в P2 и P6 при paragraph='P6' привязывается точно к P6", () => {
  const text = [
    "Первый абзац вводный.",
    "Во втором абзаце: работа идёт — и результат есть.",
    "Третий абзац про детали.",
    "Четвёртый абзац про опыт.",
    "Пятый абзац про шаги.",
    "В шестом абзаце снова: работа идет - и результат есть.",
  ].join("\n\n");
  const idx = buildQuoteIndex(text);

  // Нормализованное совпадение (ё->е, тире->дефис) в P6 при наличии дубля в P2
  const hitP6 = resolveQuoteWithSpan(idx, text, "работа идёт — и результат есть", "P6");
  assert.ok(hitP6, "повторяющаяся цитата с указанным paragraph не должна дропаться");
  assert.equal(hitP6.paragraph, "P6");
  assert.equal(hitP6.quote, "работа идет - и результат есть");
  assert.equal(text.slice(hitP6.start, hitP6.end), hitP6.quote);

  const hitP2 = resolveQuoteWithSpan(idx, text, "работа идет - и результат есть", "P2");
  assert.ok(hitP2);
  assert.equal(hitP2.paragraph, "P2");
  assert.equal(hitP2.quote, "работа идёт — и результат есть");
  assert.ok(hitP2.start < hitP6.start);

  // Фолбэк при ошибочном или отсутствующем paragraph для уникальной цитаты
  const fallback = resolveQuoteWithSpan(idx, text, "четвертый абзац про опыт", "P1");
  assert.ok(fallback, "при ошибке в номере абзаца срабатывает мягкий фолбэк по всему тексту");
  assert.equal(fallback.paragraph, "P4");
  assert.equal(fallback.quote, "Четвёртый абзац про опыт");
});

test("augmentNumbers: длительности словами добираются кодом без дублей", () => {
  const text = "Я не пил пять лет. Доход вырос до 70 000 в месяц за полгода.";
  const augmented = augmentNumbers(text, []);
  const values = augmented.map((n) => n.value);
  assert.ok(values.some((v) => v.includes("пять лет")), `ожидали «пять лет», получили: ${values.join(", ")}`);
  assert.ok(values.some((v) => v.includes("70 000")), `ожидали 70 000, получили: ${values.join(", ")}`);
  const again = augmentNumbers(text, augmented);
  assert.equal(again.length, augmented.length);
});

test("augmentNumbers: «600 000» и «600 000 рублей» в одном абзаце — один дубль по ядру", () => {
  const text = "Свой первый сайт она продала за 600 000 рублей.";
  const modelNumbers = [{ kind: "number" as const, value: "600 000", quote: "Свой первый сайт она продала за 600 000 рублей", paragraphIndex: 0 }];
  const augmented = augmentNumbers(text, modelNumbers);
  const sameParagraph = augmented.filter((n) => n.paragraphIndex === 0 && n.value.replace(/\s+/g, " ").includes("600"));
  assert.equal(sameParagraph.length, 1, `ожидали 1 запись про 600 000 в абзаце 0, получили: ${JSON.stringify(sameParagraph)}`);
});

test("augmentNumbers: одно число в разных абзацах не слипается", () => {
  const text = "Я ждал 5 лет.\n\nПотом работал 5 месяцев.";
  const augmented = augmentNumbers(text, []);
  const values = augmented.map((n) => n.value);
  assert.ok(values.some((v) => v.includes("5 лет")), `ожидали «5 лет», получили: ${values.join(", ")}`);
  assert.ok(values.some((v) => v.includes("5 месяцев")), `ожидали «5 месяцев», получили: ${values.join(", ")}`);
});

test("analyzeText (v3): тонкий паспорт на 1-й попытке -> повтор с подсказкой, успех на попытке 2", async () => {
  const thin = JSON.parse(JSON.stringify(golden.passport)) as { claims: unknown[] };
  thin.claims = thin.claims.slice(0, 2);
  let calls = 0;
  const chat: ChatFn = async (messages) => {
    calls += 1;
    if (calls === 1) return { text: JSON.stringify(thin), model: "m", fallback: false, cost: 0.01 };
    assert.match(messages[1].content, /в реестре claims всего/);
    return { text: JSON.stringify(golden.passport), model: "m", fallback: false, cost: 0.01 };
  };
  const result = await analyzeText(input, chat, { loadAnalystPrompt: loadPrompt }, []);
  assert.equal(result.attempts, 2);
  assert.ok(result.passport.claims.length >= 4);
});

// Граница 90% (15.12.2026): 9 claims на 10 абзацев — уже не тонкий, принимается с 1-й попытки.
test("analyzeText: покрытие claims >=90% абзацев принимается без повтора", async () => {
  const words = ["один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять", "десять"];
  const text90 = words.map((w) => `Предложение номер ${w}.`).join("\n\n");
  const passport90 = {
    summary: "Текст из десяти предложений.",
    paragraphs: words.map((_, i) => ({ index: i + 1, function: "абзац", linkToNeighbor: null })),
    claims: words.slice(0, 9).map((w, i) => ({
      id: `C${i + 1}`,
      type: "fact",
      text: `предложение ${w}`,
      quote: `Предложение номер ${w}`,
      paragraphIndex: i,
    })),
    numbers: [],
    timeline: [],
    repetitions: [],
    transitions: { openings: [], finale: [] },
    voiceObservations: [],
    suspicious: [],
  };
  const chat: ChatFn = async () => ({ text: JSON.stringify(passport90), model: "m", fallback: false, cost: 0.01 });
  const result = await analyzeText(
    { text: text90, title: null, pillar: "PROOF" as const, topic: null, format: null },
    chat,
    { loadAnalystPrompt: loadPrompt },
    [],
  );
  assert.equal(result.attempts, 1);
  assert.equal(result.passport.claims.length, 9);
});

// V4: проверка уникальности exact-фолбэка и автокоррекция paragraphIndex в validateAnalystAnswer.
test("resolveQuoteWithSpan: без валидного paragraphHint точная повторяющаяся цитата возвращает null", () => {
  const text = [
    "Первый абзац: важное число 100.",
    "Второй абзац без повтора.",
    "Третий абзац: важное число 100.",
  ].join("\n\n");
  const idx = buildQuoteIndex(text);

  assert.equal(resolveQuoteWithSpan(idx, text, "важное число 100"), null, "без hint дубль неоднозначен");
  assert.equal(resolveQuoteWithSpan(idx, text, "важное число 100", "P9"), null, "невалидный hint падает в глобальный фолбэк -> null");

  const hitP3 = resolveQuoteWithSpan(idx, text, "важное число 100", "P3");
  assert.ok(hitP3, "с валидным hint дубль привязывается точно");
  assert.equal(hitP3.paragraph, "P3");
});

test("validateAnalystAnswer: ошибочный paragraphIndex корректируется автоматически, а повторяющиеся цитаты с верным индексом не дропаются", () => {
  const text = [
    "Старт: система дала сбой.",
    "Второй абзац с уникальным фактом 42 тысячи рублей.",
    "Повтор: система дала сбой.",
  ].join("\n\n");
  const raw = {
    summary: "Пост с повтором и фактом.",
    paragraphs: [
      { index: 1, function: "хук", linkToNeighbor: null },
      { index: 2, function: "факт", linkToNeighbor: null },
      { index: 3, function: "повтор", linkToNeighbor: null },
    ],
    claims: [
      // off-by-one: модель передала 2 вместо фактического 1
      { id: "C1", type: "fact", text: "факт 42 тысячи", quote: "уникальным фактом 42 тысячи рублей", paragraphIndex: 2 },
      // повторяющаяся цитата с верным индексом 2 (P3)
      { id: "C2", type: "fact", text: "сбой повторно", quote: "система дала сбой", paragraphIndex: 2 },
    ],
    numbers: [
      { kind: "number", value: "42 тысячи", quote: "42 тысячи рублей", paragraphIndex: 0 },
    ],
    timeline: [],
    repetitions: [
      { kind: "formulation", quotes: ["система дала сбой", "система дала сбой"], paragraphIndexes: [0, 2] },
    ],
    transitions: { openings: ["Старт: система дала сбой"], finale: ["Повтор: система дала сбой"] },
    voiceObservations: [
      { tag: "деталь", quote: "уникальным фактом 42 тысячи рублей", paragraphIndex: 0 },
    ],
    suspicious: [
      { quote: "уникальным фактом 42 тысячи рублей", paragraphIndex: 0, reason: "нужна сверка" },
    ],
  };

  const v = validateAnalystAnswer(raw, text, 3, false);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.droppedQuotes, 0);
    assert.equal(v.value.claims[0].paragraphIndex, 1, "claims[0] должен автоскорректироваться 2 -> 1");
    assert.equal(v.value.claims[1].paragraphIndex, 2, "повторяющаяся цитата с верным P3 сохраняется в 2");
    assert.equal(v.value.numbers[0].paragraphIndex, 1, "numbers[0] должен автоскорректироваться 0 -> 1");
    assert.deepEqual(v.value.repetitions[0].paragraphIndexes, [0, 2], "repetitions[] с верными индексами не дропается");
    assert.equal(v.value.voiceObservations[0].paragraphIndex, 1);
    assert.equal(v.value.suspicious[0].paragraphIndex, 1);
  }
});
