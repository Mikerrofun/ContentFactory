import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiffBlocks } from "../steps/cleaner/diff";
import { applyDiffBlocks } from "../steps/cleaner/applicator";
import { checkGuard } from "../steps/cleaner/guard";
import { extractBundleSectionBody, spliceBundleSectionBody } from "../steps/cleaner/input";
import { cleanPrompt } from "../steps/cleaner";
import { cleanerLossRatio } from "../config/generation.config";
import type { EvalContext } from "../steps/cleaner/types";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";

const S01 = '<section id="01" source="bundle">\nФакт: 42 клиента, 7 страхов.\n</section>';
const HEAD = '<section id="00" source="role">\nТы наставник. Вода-вода-вода.\n</section>';
const assembled = `${HEAD}\n\n${S01}\n\n<section id="02" source="hard_rules">\nДубль правила. Дубль правила.\n</section>`;

const evalContext: EvalContext = {
  metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
  reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
};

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

test("applyDiffBlocks: блок в секцию 01 применяется (защита снята)", () => {
  const { rejected, text } = applyDiffBlocks(assembled, [
    { search: "Факт: 42 клиента, 7 страхов.", replace: "Факт: 42 клиента, 7 страхов, 3 отзыва." },
  ]);
  assert.equal(rejected, 0);
  assert.ok(text.includes("3 отзыва"));
});

test("checkGuard: сильная обрезка длины → fail", () => {
  const cleaned = assembled.slice(0, Math.floor(assembled.length * 0.5));
  const g = checkGuard(assembled, cleaned, 0, 1);
  assert.equal(g.ok, false);
});

test("checkGuard: малые правки → ok", () => {
  const body = extractBundleSectionBody(assembled);
  const cleaned = body.replace("42 клиента", "42 клиента точно");
  const g = checkGuard(body, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

test("checkGuard: правка тела 01 без потери цифр → ok", () => {
  const body = extractBundleSectionBody(assembled);
  const cleaned = body.replace("42 клиента", "42 клиента точно");
  const g = checkGuard(body, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

// Подмена цифры на другую — потеря уникального токена (инвариант строже проверки по символам).
test("checkGuard: подмена цифры 42→99 → fail (инвариант уникальных токенов)", () => {
  const body = extractBundleSectionBody(assembled);
  const cleaned = body.replace("42 клиента", "99 клиентов");
  const g = checkGuard(body, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /уникальных чисел/);
});

test("checkGuard: потеря уникальных чисел > 12% → fail", () => {
  const orig = "Факт 100, 200, 300, 400, 500 и ещё 42 клиента.";
  // Убираем "100, 200," (2 из 6 уникальных чисел = 33% > 12%).
  const cleaned = orig.replace("100, 200, ", "");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /уникальных чисел/);
});

test("checkGuard: 100% отклонённых непустых блоков → fail", () => {
  const body = extractBundleSectionBody(assembled);
  const g = checkGuard(body, body, 2, 2);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /ни один SEARCH-блок не совпал/);
});

test("checkGuard: numberTokens не склеивает числа через перенос строки и пробел (2020\\n2021, в 2020 300)", () => {
  const orig = [
    "Годы работы: 2020",
    "2021 и в 2022 300 проектов, 400 статей, 500 клиентов, 600 отзывов, 700 заявок, 800 часов, 900 дней.",
  ].join("\n");
  // Удаляем одно независимое число «2020» из 10 уникальных (10% <= 12%) — должно пройти.
  // Если бы «2020\n2021» склеилось в один токен «20202021», потерялись бы и 2020, и 2021.
  const cleanedOne = orig.replace("2020\n", "");
  assert.equal(checkGuard(orig, cleanedOne, 0, 1).ok, true);

  // Удаляем два независимых числа (2020 и 300 → 2 из 10 = 20% > 12%) → fail.
  const cleanedTwo = orig.replace("2020\n", "").replace("300 ", "");
  const gFail = checkGuard(orig, cleanedTwo, 0, 1);
  assert.equal(gFail.ok, false);
  assert.match(gFail.reason ?? "", /уникальных чисел/);
});

test("checkGuard: удаление дословного дубля блока с цифрами (сырая потеря цифр > 12%, уникальных 0%) → ok", () => {
  const block = "## Фактура-донор [CASE_0001]\nДоход 150 000 руб/мес за 9 месяцев, команда 4 человека, 12 сайтов.";
  const dup = "\n\nДубликат: Доход 150 000 руб/мес за 9 месяцев, команда 4 человека, 12 сайтов.";
  const filler = "\n\n" + "Обычный текст без цифр для удержания лимита длины. ".repeat(15);
  const orig = block + dup + filler;
  const cleaned = block + filler;
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

test("applyDiffBlocks: при частичном применении возвращает только реально применённые блоки", () => {
  const blocks = [
    { search: "Факт: 42 клиента", replace: "Факт: 42 клиента (подтверждено)" },
    { search: "несуществующий фрагмент", replace: "x" },
  ];
  const res = applyDiffBlocks("Факт: 42 клиента, 7 страхов.", blocks);
  assert.equal(res.rejected, 1);
  assert.equal(res.applied.length, 1);
  assert.equal(res.applied[0].search, "Факт: 42 клиента");
});

// Фон с цифрами: слова без чисел, разделитель — скобки (не [\d\s.,], regex числа не склеивает).
function digitBackground(n: number): string {
  return Array.from({ length: n }, (_, i) => `единиц (${(i + 1) * 1000})`).join(", ") + ".";
}

// Инвариант уникальных чисел: блок с единственными вхождениями цифр нельзя вырезать целиком,
// даже если потеря по символам-цифрам мала (большой бандл размывает процент).
// Чтобы сработала именно эта проверка (а не ранняя по символам), в тексте много «фоновых»
// цифр, которые остаются на месте: теряем 6 уникальных токенов из ~66 (>12%), при этом
// символов-цифр теряется <12%. Фон — числа через буквы-разделители (не склеиваются regex-ом).
test("checkGuard: вырезание блока с уникальными числами → fail (инвариант уникальных токенов)", () => {
  const background = digitBackground(30);
  const orig = `${background}\n\n## Фактура-донор [CASE_9999]\nДоход 50 001 руб за 9 месяцев, продал сайт за 600 001, вложил 70 001, получил 200 001, срок 8 месяцев, команда 12 человек.\n\n${background}`;
  const cleaned = orig.replace("## Фактура-донор [CASE_9999]\nДоход 50 001 руб за 9 месяцев, продал сайт за 600 001, вложил 70 001, получил 200 001, срок 8 месяцев, команда 12 человек.\n\n", "");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /уникальных чисел/);
});

// Заголовок блока без тела — fail (пустышка хуже отсутствия блока).
// Фон с цифрами держит обе процентные проверки ниже порогов — срабатывает именно проверка заголовков.
// Заголовок с вычищенным телом должен быть ПОСЛЕДНИМ блоком, иначе тело «подхватится» следующим блоком.
test("checkGuard: заголовок блока без тела → fail", () => {
  const background = digitBackground(40);
  const orig = `${background}\n\n## Фактура-донор [CASE_0008]\n${background}\n\n## Фактура-донор [CASE_0012]\nБлогер, 100 000 руб/мес, 42 клиента, 7 страхов.`;
  const cleaned = orig.replace("Блогер, 100 000 руб/мес, 42 клиента, 7 страхов.", "");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /без тела/);
});

// Дубли одного и того же числа срезать можно: уникальный токен остаётся в тексте.
// Фон с цифрами — чтобы ранняя проверка по символам не срабатывала на маленьком теле.
test("checkGuard: срез дубля того же числа в другом блоке → ok", () => {
  const background = digitBackground(20);
  const orig = `${background}\n\n## Фактура-донор [CASE_0001]\nДоход 100 000 руб/мес, 42 клиента, 7 страхов.\n\n## Фактура-донор [CASE_0002]\nТоже доход 100 000 руб/мес, команда из 3 человек, срок 8 месяцев, 5 авторов.`;
  const cleaned = orig.replace("Тоже доход 100 000 руб/мес, ", "Тоже доход, ");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

test("extractBundleSectionBody: из assembled ровно тело 01", () => {
  assert.equal(extractBundleSectionBody(assembled), "Факт: 42 клиента, 7 страхов.");
});

test("extractBundleSectionBody: нет секции 01 → ошибка; пустое тело → ошибка", () => {
  assert.throws(() => extractBundleSectionBody(HEAD), /секция 01 не найдена/);
  const empty = '<section id="01" source="bundle">\n\n</section>';
  assert.throws(() => extractBundleSectionBody(empty), /пустое/);
});

test("extractBundleSectionBody: </section> внутри данных бандла — детерминированно первое закрытие", () => {
  const tricky = '<section id="01" source="bundle">\nтекст </section> хвост\n</section>';
  assert.equal(extractBundleSectionBody(tricky), "текст ");
});

test("spliceBundleSectionBody: вне 01 байт-в-байт, внутри — новое тело", () => {
  const out = spliceBundleSectionBody(assembled, "Новое тело 01.");
  assert.equal(
    out,
    `${HEAD}\n\n<section id="01" source="bundle">\nНовое тело 01.\n</section>\n\n<section id="02" source="hard_rules">\nДубль правила. Дубль правила.\n</section>`,
  );
});

test("cleanerLossRatio: floor до целого процента (29.9% → 29%)", () => {
  const orig = "x".repeat(1000);
  const cleaned = "x".repeat(701); // потеря 29.9%
  assert.equal(cleanerLossRatio(orig, cleaned), 0.29);
  assert.equal(cleanerLossRatio(orig, orig), 0);
});

// Блок, удаляющий почти всё тело 01 → потеря длины > 30% → guard fail.
const BIG_DROP = [
  "<<<<<<< SEARCH",
  "Факт: 42 клиента, 7 страхов.",
  "=======",
  "Кратко.",
  ">>>>>>> REPLACE",
].join("\n");

test("cleanPrompt: ретрай с ошибкой guard, затем успех; вне 01 без изменений", async () => {
  const chat: ChatFn = async (messages) => {
    const last = messages[messages.length - 1].content;
    if (last.includes("не прошла guard")) {
      const raw = ["<<<<<<< SEARCH", "7 страхов.", "=======", "7 страхов. Ещё деталь.", ">>>>>>> REPLACE"].join("\n");
      return { text: raw, model: "m", fallback: false };
    }
    // Первая попытка: слишком сильная обрезка тела 01 → guard fail.
    return { text: BIG_DROP, model: "m", fallback: false };
  };

  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
  });
  assert.equal(res.ok, true);
  assert.ok(res.text.includes("Ещё деталь."));
  // Секции вне 01 остались как в promptDraft.
  assert.ok(res.text.startsWith(`${HEAD}\n\n<section id="01" source="bundle">\n`));
  assert.ok(res.text.includes('<section id="02" source="hard_rules">\nДубль правила. Дубль правила.\n</section>'));
  assert.equal(res.percent, 0);
});

test("cleanPrompt: блок по статике не применяется (100% rejected) → откат (ok=false), тело без изменений", async () => {
  const chat: ChatFn = async () => ({
    text: ["<<<<<<< SEARCH", "Дубль правила. Дубль правила.", "=======", "Одно правило.", ">>>>>>> REPLACE"].join("\n"),
    model: "m",
    fallback: false,
  });
  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.text, assembled);
  assert.deepEqual(res.blocks, []);
});

test("cleanPrompt: NO_CHANGES → ok без правок только при чистом eval", async () => {
  const chat: ChatFn = async () => ({ text: "NO_CHANGES", model: "m", fallback: false });
  const cleanCtx: EvalContext = {
    metrics: { coherence: 3, coverage: 3, legibility: 3, noise: 3, composite: 3 },
    reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "чисто" },
  };
  const res = await cleanPrompt("id", chat, cleanCtx, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.text, assembled);
  assert.equal(res.percent, 0);
});

test("cleanPrompt: NO_CHANGES при шуме eval → повтор, затем откат (ослабление)", async () => {
  let calls = 0;
  const chat: ChatFn = async () => {
    calls += 1;
    return { text: "NO_CHANGES", model: "m", fallback: false };
  };
  // evalContext по умолчанию: noise=1 → пустой diff не принимается как успех.
  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
  });
  assert.equal(calls, 3);
  assert.equal(res.ok, false);
  assert.equal(res.text, assembled);
});

test("cleanPrompt: исчерпание ретраев → откат (ok=false, текст = assembled)", async () => {
  // Каждая попытка заменяет всё тело 01 коротким → потеря длины > 30% → guard всегда валится.
  const dropAll = ["<<<<<<< SEARCH", "Факт: 42 клиента, 7 страхов.", "=======", "Кратко.", ">>>>>>> REPLACE"].join("\n");
  const badChat: ChatFn = async () => ({ text: dropAll, model: "m", fallback: false });
  const res = await cleanPrompt("id", badChat, evalContext, {
    loadPromptDraft: async () => assembled,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.text, assembled);
});

test("cleanPrompt: fail-fast без EvalKit — throw до вызова chat", async () => {
  let called = false;
  const chat: ChatFn = async () => {
    called = true;
    return { text: "NO_CHANGES", model: "m", fallback: false };
  };
  await assert.rejects(
    cleanPrompt("id", chat, null as unknown as EvalContext, {
      loadPromptDraft: async () => assembled,
      loadCleanerPrompt: async () => ({ text: "micro", version: "v4" }),
    }),
    /EvalKit-контекст/,
  );
  assert.equal(called, false);
});

test("cleanPrompt: попытка изменить якорь отклоняется, якорь остаётся байт-в-байт", async () => {
  const anchorBlock = [
    "Тема: Финучёт",
    "",
    "## ГЛАВНЫЙ ИСТОЧНИК — Якорь",
    "=== НАЧАЛО ЯКОРЯ ===",
    "Уникальный текст якоря: 150 000 руб и 3 шага.",
    "=== КОНЕЦ ЯКОРЯ ===",
  ].join("\n");
  const bundleWithAnchor = [
    HEAD,
    "",
    `<section id="01" source="bundle">\n${anchorBlock}\n\n## Фактура-донор [CASE_0001]\nДеталь донора: 42 клиента.\n</section>`,
  ].join("\n");

  let sawSeparateAnchor = false;
  const chat: ChatFn = async (messages) => {
    const userMsg = messages[messages.length - 1].content;
    if (
      userMsg.includes("Якорь (главный источник — ТОЛЬКО КОНТЕКСТ, РЕДАКТИРОВАТЬ ЗАПРЕЩЕНО):") &&
      userMsg.includes("Бандл фактуры (чистить можно ТОЛЬКО этот блок):")
    ) {
      sawSeparateAnchor = true;
    }
    return {
      text: [
        "<<<<<<< SEARCH",
        "Уникальный текст якоря: 150 000 руб и 3 шага.",
        "=======",
        "Переписанный якорь.",
        ">>>>>>> REPLACE",
      ].join("\n"),
      model: "m",
      fallback: false,
    };
  };

  const res = await cleanPrompt(
    "id",
    chat,
    evalContext,
    {
      loadPromptDraft: async () => bundleWithAnchor,
      loadCleanerPrompt: async () => ({ text: "micro", version: "v9" }),
    },
    "Тема: Финучёт\nУникальный текст якоря: 150 000 руб и 3 шага.",
  );
  assert.equal(sawSeparateAnchor, true);
  assert.equal(res.ok, false);
  assert.equal(res.text, bundleWithAnchor);
  assert.deepEqual(res.blocks, []);
});

test("checkGuard: изменение текста внутри маркеров якоря → fail", () => {
  const orig = [
    "=== НАЧАЛО ЯКОРЯ ===",
    "Исходный текст якоря 100 000 руб.",
    "=== КОНЕЦ ЯКОРЯ ===",
    "",
    "## Фактура-донор [CASE_0001]",
    "Тело донора.",
  ].join("\n");
  const cleaned = orig.replace("Исходный текст якоря 100 000 руб.", "Изменённый якорь 100 000 руб.");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, false);
  assert.match(g.reason ?? "", /якорь/);
});

test("checkGuard: удаление рекламных ссылок с цифрами и [ID] → ok", () => {
  const body = "Обычный полезный текст поста без лишних чисел: 42 клиента пришли за 3 месяца. ".repeat(6);
  const orig = [
    "## Эталон стиля [BEST-0029]",
    body,
    "Регистрируйся: https://pro-rost-site.ru/webinar/123456 и vk.com/wall60384901_6425 или vk.com/app5898182_-25560260.",
  ].join("\n");
  const cleaned = [
    "## Эталон стиля [BEST-0029]",
    body,
  ].join("\n");
  const g = checkGuard(orig, cleaned, 0, 1);
  assert.equal(g.ok, true);
});

test("checkGuard: markdown-подзаголовок без [ID] не считается пустым блоком, а пустой блок с [ID] → fail", () => {
  const background = digitBackground(40);
  // Обычный подзаголовок без [ID] перед другим обычным подзаголовком не ломает guard.
  const origTwoSubheadings = [
    background,
    "",
    "## Фактура-донор [CASE_0008]",
    "## Первый подзаголовок",
    "## Второй подзаголовок",
    "Текст: 100 000 руб.",
  ].join("\n");
  assert.equal(checkGuard(origTwoSubheadings, origTwoSubheadings.replace("Текст: 100 000 руб.", "Текст: 100 000 руб!"), 0, 1).ok, true);

  // А блок с [ID] без тела — fail.
  const emptyIdBlock = `${background}\n\n## Фактура-донор [CASE_0008]\nТекст донора.`;
  const gFail = checkGuard(emptyIdBlock, emptyIdBlock.replace("Текст донора.", ""), 0, 1);
  assert.equal(gFail.ok, false);
  assert.match(gFail.reason ?? "", /без тела/);
});

test("checkGuard: порог rejected >= 30% (включая малый total)", () => {
  const body = extractBundleSectionBody(assembled);
  // 1 из 3 (33%) → fail
  const g1of3 = checkGuard(body, body, 1, 3);
  assert.equal(g1of3.ok, false);
  assert.match(g1of3.reason ?? "", /отклонено 1 из 3/);

  // 3 из 10 (30%) → fail
  const g3of10 = checkGuard(body, body, 3, 10);
  assert.equal(g3of10.ok, false);
  assert.match(g3of10.reason ?? "", /отклонено 3 из 10/);

  // 2 из 10 (20%) → ok
  assert.equal(checkGuard(body, body, 2, 10).ok, true);
});

test("applyDiffBlocks: возвращает rejectedBlocks с несовпавшими блоками", () => {
  const blocks = [
    { search: "Факт: 42 клиента", replace: "Факт: 42 клиента (ок)" },
    { search: "несуществующий кусок", replace: "x" },
  ];
  const res = applyDiffBlocks("Факт: 42 клиента, 7 страхов.", blocks);
  assert.equal(res.applied.length, 1);
  assert.equal(res.rejected, 1);
  assert.equal(res.rejectedBlocks.length, 1);
  assert.equal(res.rejectedBlocks[0].search, "несуществующий кусок");
});

test("cleanPrompt: stateful-ретрай при >=30% rejected сохраняет применённые блоки и передаёт только несовпавшие", async () => {
  const origBundle = [
    '<section id="01" source="bundle">',
    "Повтор раз.",
    "Повтор два.",
    "Третий дубль на месте.",
    "Основная фактура: 42 клиента, 7 страхов, 100 000 руб, 200 заявок, 300 звонков, 400 писем, 500 отзывов, 600 продаж, 700 просмотров, 800 часов.",
    "</section>",
  ].join("\n");

  let call = 0;
  let retryPromptSawUpdatedBundle = false;
  let retryPromptSawOnlyRejected = false;
  const chat: ChatFn = async (messages) => {
    call += 1;
    const userMsg = messages[messages.length - 1].content;
    if (call === 1) {
      return {
        text: [
          "<<<<<<< SEARCH",
          "Повтор раз.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Повтор два.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Третий дубль с опечаткой.",
          "=======",
          ">>>>>>> REPLACE",
        ].join("\n"),
        model: "m",
        fallback: false,
      };
    }
    retryPromptSawUpdatedBundle = !userMsg.includes("Повтор раз.") && !userMsg.includes("Повтор два.");
    retryPromptSawOnlyRejected =
      userMsg.includes("Третий дубль с опечаткой.") &&
      !userMsg.includes("Блок 2 (не совпал)");
    return {
      text: ["<<<<<<< SEARCH", "Третий дубль на месте.", "=======", ">>>>>>> REPLACE"].join("\n"),
      model: "m",
      fallback: false,
    };
  };

  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => origBundle,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v9" }),
  });
  assert.equal(call, 2);
  assert.equal(retryPromptSawUpdatedBundle, true);
  assert.equal(retryPromptSawOnlyRejected, true);
  assert.equal(res.ok, true);
  assert.equal(res.blocks?.length, 3);
  assert.equal(res.text.includes("Повтор раз."), false);
  assert.equal(res.text.includes("Повтор два."), false);
  assert.equal(res.text.includes("Третий дубль на месте."), false);
});

test("cleanPrompt: stateful-ретрай + провал инварианта на 2-й попытке не портит сохранённое состояние", async () => {
  const origBundle = [
    '<section id="01" source="bundle">',
    "Повтор раз.",
    "Повтор два.",
    "Третий дубль на месте.",
    "Основная фактура: 42 клиента, 7 страхов, 100 000 руб, 200 заявок, 300 звонков, 400 писем, 500 отзывов.",
    "</section>",
  ].join("\n");

  let call = 0;
  const chat: ChatFn = async () => {
    call += 1;
    if (call === 1) {
      return {
        text: [
          "<<<<<<< SEARCH",
          "Повтор раз.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Повтор два.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Третий дубль с опечаткой.",
          "=======",
          ">>>>>>> REPLACE",
        ].join("\n"),
        model: "m",
        fallback: false,
      };
    }
    if (call === 2) {
      // Попытка снести почти всё тело (нарушит lenDrop и numDrop).
      return {
        text: [
          "<<<<<<< SEARCH",
          "Основная фактура: 42 клиента, 7 страхов, 100 000 руб, 200 заявок, 300 звонков, 400 писем, 500 отзывов.",
          "=======",
          ">>>>>>> REPLACE",
        ].join("\n"),
        model: "m",
        fallback: false,
      };
    }
    // 3-я попытка чинит только пропущенный дубль — сохранённые 2 блока из попытки 1 на месте.
    return {
      text: ["<<<<<<< SEARCH", "Третий дубль на месте.", "=======", ">>>>>>> REPLACE"].join("\n"),
      model: "m",
      fallback: false,
    };
  };

  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => origBundle,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v9" }),
  });
  assert.equal(call, 3);
  assert.equal(res.ok, true);
  assert.equal(res.blocks?.length, 3);
  assert.ok(res.text.includes("42 клиента"));
  assert.equal(res.text.includes("Повтор раз."), false);
  assert.equal(res.text.includes("Третий дубль на месте."), false);
});

test("cleanPrompt: stateful-ретрай + NO_CHANGES на 2-й попытке сохраняет уже применённые блоки", async () => {
  const origBundle = [
    '<section id="01" source="bundle">',
    "Повтор раз.",
    "Повтор два.",
    "Основная фактура: 42 клиента, 7 страхов, 100 000 руб, 200 заявок, 300 звонков, 400 писем, 500 отзывов, 600 продаж, 700 просмотров.",
    "</section>",
  ].join("\n");

  let call = 0;
  const chat: ChatFn = async () => {
    call += 1;
    if (call === 1) {
      return {
        text: [
          "<<<<<<< SEARCH",
          "Повтор раз.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Повтор два.",
          "=======",
          ">>>>>>> REPLACE",
          "<<<<<<< SEARCH",
          "Несуществующий блок.",
          "=======",
          ">>>>>>> REPLACE",
        ].join("\n"),
        model: "m",
        fallback: false,
      };
    }
    return { text: "NO_CHANGES", model: "m", fallback: false };
  };

  const res = await cleanPrompt("id", chat, evalContext, {
    loadPromptDraft: async () => origBundle,
    loadCleanerPrompt: async () => ({ text: "micro", version: "v9" }),
  });
  assert.equal(call, 2);
  assert.equal(res.ok, true);
  assert.equal(res.blocks?.length, 2);
  assert.equal(res.text.includes("Повтор раз."), false);
  assert.equal(res.text.includes("Повтор два."), false);
});

test("cleanPrompt: при переданном assembledPrompt в памяти не вызывает loadPromptDraft", async () => {
  let draftLoaded = false;
  const cleanCtx: EvalContext = {
    ...evalContext,
    metrics: { ...evalContext.metrics, noise: 3, coherence: 3 },
  };
  const chat: ChatFn = async () => ({ text: "NO_CHANGES", model: "m", fallback: false });

  const res = await cleanPrompt("id", chat, cleanCtx, {
    assembledPrompt: assembled,
    loadPromptDraft: async () => {
      draftLoaded = true;
      throw new Error("loadPromptDraft не должен вызываться");
    },
    loadCleanerPrompt: async () => ({ text: "micro", version: "v9" }),
  });

  assert.equal(draftLoaded, false);
  assert.equal(res.ok, true);
  assert.equal(res.text, assembled);
});
