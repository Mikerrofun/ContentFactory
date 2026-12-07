import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiffBlocks } from "../steps/cleaner/diff";
import { applyDiffBlocks } from "../steps/cleaner/applicator";
import { checkGuard } from "../steps/cleaner/guard";
import { cleanPrompt } from "../steps/cleaner";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";

const S01 = '<section id="01" source="bundle">\nФакт: 42 клиента, 7 страхов.\n</section>';
const HEAD = '<section id="00" source="role">\nТы наставник. Вода-вода-вода.\n</section>';
const assembled = `${HEAD}\n\n${S01}\n\n<section id="02" source="hard_rules">\nДубль правила. Дубль правила.\n</section>`;

test("parseDiffBlocks: парсит несколько блоков, пустой replace = удалить", () => {
  const raw = [
    "<<<<<<< SEARCH",
    "Дубль правила. Дубль правила.",
    "=======",
    "Правило одно.",
    ">>>>>>> REPLACE",
    "<<<<<<< SEARCH",
    "Вода-вода-вода.",
    "=======",
    ">>>>>>> REPLACE",
  ].join("\n");
  const blocks = parseDiffBlocks(raw);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].search, "Дубль правила. Дубль правила.");
  assert.equal(blocks[0].replace, "Правило одно.");
  assert.equal(blocks[1].replace, "");
});

test("parseDiffBlocks: битый блок игнорируется", () => {
  const raw = "<<<<<<< SEARCH\nбез разделителя\n>>>>>>> REPLACE";
  assert.equal(parseDiffBlocks(raw).length, 0);
});

test("applyDiffBlocks: точное совпадение применяется", () => {
  const { text, rejected } = applyDiffBlocks(assembled, [
    { search: "Дубль правила. Дубль правила.", replace: "Правило одно." },
  ]);
  assert.ok(text.includes("Правило одно."));
  assert.equal(rejected, 0);
});

test("applyDiffBlocks: ненайденный блок отклоняется", () => {
  const { rejected } = applyDiffBlocks(assembled, [{ search: "нет такого текста", replace: "x" }]);
  assert.equal(rejected, 1);
});

test("applyDiffBlocks: защита секции 01 — блок в неё отклоняется", () => {
  const { rejected, text } = applyDiffBlocks(assembled, [
    { search: "Факт: 42 клиента, 7 страхов.", replace: "Факт: 99 клиентов." },
  ]);
  assert.equal(rejected, 1);
  assert.ok(text.includes("42 клиента"));
});

test("checkGuard: сильная обрезка длины → fail", () => {
  const cleaned = assembled.slice(0, Math.floor(assembled.length * 0.5));
  const g = checkGuard(assembled, cleaned, 0, 1);
  assert.equal(g.ok, false);
});

test("checkGuard: неизменная секция 01 + малые правки → ok", () => {
  const cleaned = assembled.replace("Вода-вода-вода.", "Кратко.");
  const g = checkGuard(assembled, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

test("checkGuard: изменение секции 01 → fail", () => {
  const cleaned = assembled.replace("42 клиента", "99 клиентов");
  const g = checkGuard(assembled, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /секция 01/);
});

test("checkGuard: потеря цифр вне секции 01 > 12% → fail", () => {
  const orig =
    '<section id="00" source="role">\nЦена 100, 200, 300, 400, 500.\n</section>\n\n' +
    '<section id="01" source="bundle">\nФакт 42.\n</section>';
  // Убираем "100, 200," (6 цифр из 17 ≈ 35%) — секция 01 не тронута.
  const cleaned = orig.replace("100, 200, ", "");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /цифр/);
});

// Блок, режущий секцию 00 целиком → потеря длины > 30% → guard fail.
const BIG_DROP = [
  "<<<<<<< SEARCH",
  '<section id="00" source="role">',
  "Ты наставник. Вода-вода-вода.",
  "</section>",
  "=======",
  '<section id="00" source="role">',
  "Кратко.",
  "</section>",
  ">>>>>>> REPLACE",
].join("\n");

test("cleanPrompt: ретрай с ошибкой guard, затем успех", async () => {
  const chat: ChatFn = async (messages) => {
    const last = messages[messages.length - 1].content;
    if (last.includes("не прошла guard")) {
      const raw = ["<<<<<<< SEARCH", "Вода-вода-вода.", "=======", "Кратко.", ">>>>>>> REPLACE"].join("\n");
      return { text: raw, model: "m", fallback: false };
    }
    // Первая попытка: слишком сильная обрезка (режем секцию 00) → guard fail.
    return { text: BIG_DROP, model: "m", fallback: false };
  };

  const res = await cleanPrompt("id", chat, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v2" }),
  });
  assert.equal(res.ok, true);
  assert.ok(res.text.includes("Кратко."));
});

test("cleanPrompt: исчерпание ретраев → откат (ok=false, текст = assembled)", async () => {
  // Каждая попытка заменяет весь промпт коротким → потеря длины > 30% → guard всегда валится.
  const dropAll = ["<<<<<<< SEARCH", assembled, "=======", "Кратко.", ">>>>>>> REPLACE"].join("\n");
  const badChat: ChatFn = async () => ({ text: dropAll, model: "m", fallback: false });
  const res = await cleanPrompt("id", badChat, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v2" }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.text, assembled);
});