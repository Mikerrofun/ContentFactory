import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPunctuationEdits } from "@/shared/lib/punctuation/apply-edits";
import {
  addsDash,
  applyAndGuardEdits,
  applyTypographyRules,
  parsePunctuationResponse,
  passesOrthographyGuard,
  passesPunctuationWordGuard,
  runPunctuation,
  scorePunctuationEdits,
} from "../index";
import type { PersistPunctuationInput } from "../types/punctuation.types";

const mockLoadPrompt = async () => ({ text: "mock punctuation prompt", version: "1" });

test("typography: убирает двойные пробелы, пробел перед знаком, хвостовые пробелы и 3+ переноса; не трогает тире/кавычки/ё/списки", () => {
  const input = [
    "Привет   ,  мир !   ",
    "",
    "",
    "",
    "-   пункт с отступом - и тире «ёлочки» и всё",
    "  - вложенный пункт :  проверка ;",
  ].join("\n");

  const first = applyTypographyRules(input);
  assert.equal(
    first.textAfterRules,
    [
      "Привет, мир!",
      "",
      "- пункт с отступом - и тире «ёлочки» и всё",
      "  - вложенный пункт: проверка;",
    ].join("\n"),
  );
  assert.ok(first.ruleEdits.length > 0);
  assert.ok(first.ruleEdits.every((e) => e.source === "rule" && e.category === "typography" && e.status === "applied"));

  // Строгая идемпотентность: повторный проход даёт ту же строку и 0 правок.
  const second = applyTypographyRules(first.textAfterRules);
  assert.equal(second.textAfterRules, first.textAfterRules);
  assert.deepEqual(second.ruleEdits, []);
});

test("parse: валидный JSON, markdown-фенсы, пустой массив и битый JSON", () => {
  const ok = parsePunctuationResponse(
    JSON.stringify({
      edits: [
        {
          paragraph: "P1",
          find: "сказал что это",
          category: "punctuation",
          reason: "Запятая перед что.",
          replace: "сказал, что это",
        },
      ],
    }),
  );
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.edits.length, 1);

  const fenced = parsePunctuationResponse('```json\n{"edits": []}\n```');
  assert.deepEqual(fenced, { ok: true, edits: [] });

  const broken = parsePunctuationResponse("не json вообще");
  assert.equal(broken.ok, false);

  const badSchema = parsePunctuationResponse('{"edits": [{"paragraph": "P1", "category": "wrong"}]}');
  assert.equal(badSchema.ok, false);
});

test("apply-and-guard: две правки в одном абзаце применяются с конца к началу без сдвига индексов", () => {
  const text = "Мы решили что пора менять подход но сначала проверили цыфры.";
  const res = applyAndGuardEdits(text, [
    {
      paragraph: "P1",
      find: "решили что пора",
      category: "punctuation",
      reason: "Запятая перед «что».",
      replace: "решили, что пора",
    },
    {
      paragraph: "P1",
      find: "проверили цыфры.",
      category: "orthography",
      reason: "Ошибка в слове «цифры».",
      replace: "проверили цифры.",
    },
  ]);

  assert.equal(res.allRejected, false);
  assert.equal(res.appliedEdits.length, 2);
  assert.equal(res.rejectedEdits.length, 0);
  assert.equal(res.correctedText, "Мы решили, что пора менять подход но сначала проверили цифры.");
});

test("apply-and-guard: отсеивает invalid_paragraph, noop, not_found, ambiguous, overlap", () => {
  const text = "Один два три. Один два три. Четыре пять шесть.";
  const res = applyAndGuardEdits(text, [
    { paragraph: "P5", find: "Один два три", category: "punctuation", reason: "r", replace: "Один, два три" },
    { paragraph: "P1", find: "Четыре пять шесть", category: "punctuation", reason: "r", replace: "Четыре пять шесть" },
    { paragraph: "P1", find: "не существует вообще", category: "punctuation", reason: "r", replace: "не существует, вообще" },
    { paragraph: "P1", find: "Один два три", category: "punctuation", reason: "r", replace: "Один, два три" },
    { paragraph: "P1", find: "Четыре пять шесть", category: "punctuation", reason: "r", replace: "Четыре, пять шесть" },
    { paragraph: "P1", find: "пять шесть.", category: "punctuation", reason: "r", replace: "пять, шесть." },
  ]);

  assert.equal(res.allRejected, false);
  assert.equal(res.appliedEdits.length, 1);
  assert.equal(res.rejectedEdits.map((e) => e.rejectReason).join(","), "invalid_paragraph,noop,not_found,ambiguous,overlap");
  assert.equal(res.correctedText, "Один два три. Один два три. Четыре, пять шесть.");
});

test("apply-and-guard: дифференцированные гварды — word-guard, Number-Lock, орфографическая локальность", () => {
  // punctuation word-guard: запрещена замена слов и смена регистра в середине предложения.
  assert.equal(passesPunctuationWordGuard("привет мир", "привет, мир"), true);
  assert.equal(passesPunctuationWordGuard("привет. Как дела", "привет, как дела"), true);
  assert.equal(passesPunctuationWordGuard("привет, как дела", "привет. Как дела"), true);
  assert.equal(passesPunctuationWordGuard("привет мир", "привет, Мир"), false);
  assert.equal(passesPunctuationWordGuard("хороший вариант", "отличный вариант"), false);

  // orthography guard: Number-Lock и отсев синонимов.
  assert.equal(passesOrthographyGuard("сначала проверили цыфры", "сначала проверили цифры").ok, true);
  assert.equal(passesOrthographyGuard("вобщем я понял", "в общем я понял").ok, true);
  const numFail = passesOrthographyGuard("выросло на 20 процентов", "выросло на 30 процентов");
  assert.equal(numFail.ok, false);
  if (!numFail.ok) assert.equal(numFail.reason, "number_lock");

  const synonymFail = passesOrthographyGuard("мы проверили результат", "мы изучили результат");
  assert.equal(synonymFail.ok, false);
  if (!synonymFail.ok) assert.equal(synonymFail.reason, "orthography_too_far");
});

test("score: 0 ошибок → 1.00 (clean), штрафы по категориям и пол 0.00", () => {
  const clean = scorePunctuationEdits([]);
  assert.equal(clean.status, "clean");
  assert.equal(clean.score, 1);
  assert.equal(clean.errorCount, 0);

  const mixed = scorePunctuationEdits([
    { paragraph: "P1", source: "llm", category: "orthography", status: "applied", find: "a", replace: "b", reason: "r" },
    { paragraph: "P1", source: "llm", category: "punctuation", status: "applied", find: "c", replace: "d", reason: "r" },
    { paragraph: "P1", source: "rule", category: "typography", status: "applied", find: "e", replace: "f", reason: "r" },
  ]);
  assert.equal(mixed.status, "done");
  assert.equal(mixed.errorCount, 2);
  assert.equal(mixed.score, 0.82);

  const manyErrors = Array.from({ length: 20 }, (_, i) => ({
    paragraph: "P1",
    source: "llm" as const,
    category: "orthography" as const,
    status: "applied" as const,
    find: `a${i}`,
    replace: `b${i}`,
    reason: "r",
  }));
  const floored = scorePunctuationEdits(manyErrors);
  assert.equal(floored.score, 0);
});

test("runPunctuation: clean, done (с паритетом applyPunctuationEdits), retry при 100% rejected и failed без throw", async () => {
  // 1. clean
  const persisted: PersistPunctuationInput[] = [];
  const cleanOut = await runPunctuation(
    { pipelineRunId: "r1", pillar: "PROOF", text: "Чистый живой текст. Без ошибок." },
    {
      chat: async () => ({ text: '{"edits": []}', model: "mock-m", fallback: false, cost: 0.001 }),
      loadPrompt: mockLoadPrompt,
      persist: async (rec) => { persisted.push(rec); return "p1"; },
    },
  );
  assert.equal(cleanOut.status, "clean");
  assert.equal(cleanOut.score, 1);
  assert.equal(cleanOut.correctedText, null);
  assert.equal(cleanOut.errorCount, 0);
  assert.equal(cleanOut.promptVersion, "1");
  assert.equal(cleanOut.cost, 0.001);
  assert.equal(persisted[0]?.status, "clean");
  assert.equal(persisted[0]?.promptVersion, "1");
  assert.equal("cost" in persisted[0]!, false);

  // 2. done + реконструкция через applyPunctuationEdits совпадает байт-в-байт.
  const dirtyText = "Мы решили  что пора менять подход но сначала проверили цыфры .\n\n\nВторой абзац.";
  let calls = 0;
  const doneOut = await runPunctuation(
    { pipelineRunId: "r2", pillar: "METHOD", text: dirtyText },
    {
      chat: async () => {
        calls += 1;
        if (calls === 1) {
          // Первая попытка: 100% rejected (word_guard) → должен случиться retry.
          return {
            text: JSON.stringify({
              edits: [
                {
                  paragraph: "P1",
                  find: "пора менять подход",
                  category: "punctuation",
                  reason: "Плохая правка",
                  replace: "пора обновить подход",
                },
              ],
            }),
            model: "mock-m",
            fallback: false,
            cost: 0.002,
          };
        }
        return {
          text: JSON.stringify({
            edits: [
              {
                paragraph: "P1",
                find: "Мы решили что пора",
                category: "punctuation",
                reason: "Запятая перед «что».",
                replace: "Мы решили, что пора",
              },
              {
                paragraph: "P1",
                find: "сначала проверили цыфры.",
                category: "orthography",
                reason: "Ошибка в слове «цифры».",
                replace: "сначала проверили цифры.",
              },
            ],
          }),
          model: "mock-m",
          fallback: false,
          cost: 0.003,
        };
      },
      loadPrompt: mockLoadPrompt,
      persist: async () => "p2",
    },
  );
  assert.equal(calls, 2);
  assert.equal(doneOut.status, "done");
  assert.equal(doneOut.errorCount, 2);
  assert.equal(doneOut.attempts, 2);
  assert.ok(Math.abs(doneOut.cost - 0.005) < 1e-9);
  assert.equal(
    doneOut.correctedText,
    "Мы решили, что пора менять подход но сначала проверили цифры.\n\nВторой абзац.",
  );
  assert.equal(applyPunctuationEdits(dirtyText, doneOut.diff), doneOut.correctedText);

  // 3. failed: ошибка сети → без throw, status="failed", score=null, persisted без cost.
  const failedPersisted: PersistPunctuationInput[] = [];
  const failedOut = await runPunctuation(
    { pipelineRunId: "r3", pillar: "TRUST", text: "Текст" },
    {
      chat: async () => { throw new Error("network down"); },
      loadPrompt: mockLoadPrompt,
      persist: async (rec) => { failedPersisted.push(rec); return "p3"; },
    },
  );
  assert.equal(failedOut.status, "failed");
  assert.equal("cost" in failedPersisted[0]!, false);
  assert.equal(failedOut.score, null);
  assert.equal(failedOut.correctedText, null);
  assert.equal(failedOut.errorCount, 0);
  assert.match(failedOut.error ?? "", /network down/);
  assert.ok(failedOut.durationMs >= 0);
});

test("runPunctuation (stateful retry как у cleaner): при >= 30% отклонённых применяем валидные, отдаём только отклонённые и суммируем только применённые в diff", async () => {
  const input = "Мы решили что пора менять подход но сначала проверили цыфры.";
  const promptsSeen: string[] = [];
  let attempt = 0;

  const out = await runPunctuation(
    { pipelineRunId: "r-stateful", pillar: "PROOF", text: input },
    {
      chat: async (messages) => {
        attempt += 1;
        promptsSeen.push(messages[1].content);
        if (attempt === 1) {
          // 1 валидная + 1 отклонённая (50% >= 30%) → валидная применяется, отклонённая идёт в раунд 2.
          return {
            text: JSON.stringify({
              edits: [
                {
                  paragraph: "P1",
                  find: "Мы решили что пора",
                  category: "punctuation",
                  reason: "Запятая перед «что».",
                  replace: "Мы решили, что пора",
                },
                {
                  paragraph: "P1",
                  find: "несуществующий кусок цыфры.",
                  category: "orthography",
                  reason: "Ошибка в слове «цифры».",
                  replace: "несуществующий кусок цифры.",
                },
              ],
            }),
            model: "mock-m",
            fallback: false,
            cost: 0.002,
          };
        }
        // Раунд 2 исправляет отклонённую правку, опираясь уже на обновлённый текст (с запятой из раунда 1).
        return {
          text: JSON.stringify({
            edits: [
              {
                paragraph: "P1",
                find: "решили, что пора менять подход но сначала проверили цыфры.",
                category: "orthography",
                reason: "Запятая перед «но» и ошибка в слове «цифры».",
                replace: "решили, что пора менять подход, но сначала проверили цифры.",
              },
            ],
          }),
          model: "mock-m",
          fallback: false,
          cost: 0.002,
        };
      },
      loadPrompt: mockLoadPrompt,
      persist: async () => "p-stateful",
    },
  );

  assert.equal(attempt, 2);
  // В 2-ю попытку ушёл уже обновлённый текст (с «решили, что») и только отклонённая правка с причиной.
  assert.match(promptsSeen[1], /Мы решили, что пора/);
  assert.match(promptsSeen[1], /несуществующий кусок цыфры/);
  assert.match(promptsSeen[1], /not_found/);

  assert.equal(out.status, "done");
  assert.equal(out.correctedText, "Мы решили, что пора менять подход, но сначала проверили цифры.");
  assert.ok(out.diff);
  // В финальном diff.edits — сумма ТОЛЬКО применённых правок из обоих раундов (0 rejected внутри edits).
  assert.equal(out.diff.edits.length, 2);
  assert.equal(out.diff.edits.every((e) => e.status === "applied"), true);
  assert.deepEqual(out.diff.edits.map((e) => e.round), [1, 2]);
  assert.equal(out.diff.summary.applied, 2);
  assert.equal(out.diff.summary.rejected, 0);
  // Реконструкция по раундам байт-в-байт совпадает с correctedText.
  assert.equal(applyPunctuationEdits(input, out.diff), out.correctedText);
});

test("runPunctuation: при < 30% отклонённых (1 из 4 = 25%) ретрай не запускается, в diff только 3 применённые", async () => {
  const input = "Первый абзац что нужно.\n\nВторой абзац но можно.\n\nТретий абзац цыфры.";
  let calls = 0;

  const out = await runPunctuation(
    { pipelineRunId: "r-under30", pillar: "METHOD", text: input },
    {
      chat: async () => {
        calls += 1;
        return {
          text: JSON.stringify({
            edits: [
              { paragraph: "P1", find: "абзац что нужно.", category: "punctuation", reason: "Запятая.", replace: "абзац, что нужно." },
              { paragraph: "P2", find: "абзац но можно.", category: "punctuation", reason: "Запятая.", replace: "абзац, но можно." },
              { paragraph: "P3", find: "Третий абзац цыфры.", category: "orthography", reason: "Цифры.", replace: "Третий абзац цифры." },
              { paragraph: "P3", find: "нет такого куска", category: "punctuation", reason: "Лишнее.", replace: "нет, такого куска" },
            ],
          }),
          model: "mock-m",
          fallback: false,
          cost: 0.001,
        };
      },
      loadPrompt: mockLoadPrompt,
      persist: async () => "p-under30",
    },
  );

  assert.equal(calls, 1);
  assert.equal(out.status, "done");
  assert.ok(out.diff);
  assert.equal(out.diff.edits.length, 3);
  assert.equal(out.diff.edits.every((e) => e.status === "applied"), true);
  assert.equal(out.diff.summary.applied, 3);
  assert.equal(out.diff.summary.rejected, 1);
  assert.equal(applyPunctuationEdits(input, out.diff), out.correctedText);
});

test("runPunctuation: при ошибке загрузки промпта из БД не падает и пишет failed с promptVersion=null", async () => {
  const persisted: PersistPunctuationInput[] = [];
  const out = await runPunctuation(
    { pipelineRunId: "r-db-miss", pillar: "PROOF", text: "Текст" },
    {
      loadPrompt: async () => { throw new Error("Промпт Punctuation_Prompt не найден в БД"); },
      persist: async (rec) => { persisted.push(rec); return "p-miss"; },
    },
  );
  assert.equal(out.status, "failed");
  assert.equal(out.promptVersion, null);
  assert.equal(persisted[0]?.promptVersion, null);
  assert.match(out.error ?? "", /Punctuation_Prompt не найден/);
});

test("dash-guard: запрещает добавление новых тире и замену дефиса на тире, но разрешает внутрисловные дефисы", () => {
  // Реальный кейс: вставка «—» между подлежащим и инфинитивом.
  assert.equal(
    addsDash("Одно дело быть дисциплинированным самому", "Одно дело — быть дисциплинированным самому"),
    true,
  );
  assert.equal(addsDash("Одно дело быть", "Одно дело – быть"), true);
  assert.equal(addsDash("Одно дело быть", "Одно дело - быть"), true);
  assert.equal(addsDash("Кому-то - нет", "Кому-то — нет"), true);
  assert.equal(addsDash("3-5 дней", "3–5 дней"), true);

  // Существующее тире, удаление тире и внутрисловные дефисы разрешены.
  assert.equal(addsDash("Дальше — цифры что важно", "Дальше — цифры, что важно"), false);
  assert.equal(addsDash("Одно дело — быть", "Одно дело быть"), false);
  assert.equal(addsDash("из за ошибки", "из-за ошибки"), false);
  assert.equal(addsDash("всетки понял", "всё-таки понял"), false);
  assert.equal(addsDash("во первых проверь", "во-первых, проверь"), false);

  const text = "Одно дело быть дисциплинированным самому. Из за этого теряли время.";
  const res = applyAndGuardEdits(text, [
    {
      paragraph: "P1",
      find: "Одно дело быть дисциплинированным самому",
      category: "punctuation",
      reason: "Тире между подлежащим и инфинитивом.",
      replace: "Одно дело — быть дисциплинированным самому",
    },
    {
      paragraph: "P1",
      find: "Из за этого теряли время.",
      category: "orthography",
      reason: "Предлог «из-за» пишется через дефис.",
      replace: "Из-за этого теряли время.",
    },
  ]);

  assert.equal(res.appliedEdits.length, 1);
  assert.equal(res.rejectedEdits.length, 1);
  assert.equal(res.rejectedEdits[0]?.rejectReason, "dash_added");
  assert.equal(res.correctedText, "Одно дело быть дисциплинированным самому. Из-за этого теряли время.");
});
