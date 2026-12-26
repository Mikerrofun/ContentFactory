import "dotenv/config";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateTitle, validateTitle } from "../lib/title";
import { buildTitleSections, assembleTitlePrompt } from "../prompt/title-assemble";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { TITLE_SECTION_ORDER } from "../config/title.config";
import type { ChatMessage, ChatResult } from "../../BodyGeneration/lib/chat-types";
import type { TitleInput } from "../types/title.types";

const files = new Map<string, string>([
  ["Title_Base_Prompt", readFileSync("docs/Info_ForGeneration/generation/title/Title_Base_Prompt.md", "utf8")],
  ["VOICE", "voice body"],
  ["GUARDRAILS", "guardrails body"],
  ["STANDARD", "standard body"],
  ["VOICE_FINGERPRINT", "fingerprint body"],
  ["anti_markers", "anti body"],
  ["biomarkers", "bio body"],
  ["title-examples", "examples body"],
  ["title-skill", "skill body"],
]);

function input(p: Partial<TitleInput> = {}): TitleInput {
  return { topic: "сайты", pillar: "PROOF", body: "Тело поста.\n\nВторой абзац.", files, ...p };
}

const ok = (text: string): ChatResult => ({ text, model: "m", fallback: false });

test("buildTitleSections: порядок 00..05, тело в 01, статика/скилл/примеры на местах", () => {
  const sections = buildTitleSections(input());
  assert.deepEqual(sections.map((s) => s.id), TITLE_SECTION_ORDER as unknown as string[]);
  const byId = Object.fromEntries(sections.map((s) => [s.id, s.body]));
  assert.equal(byId["01"], "Тело поста.\n\nВторой абзац.");
  assert.ok(byId["02"].includes("skill body"));
  assert.ok(byId["03"].includes("examples body"));
  for (const name of ["voice", "guardrails", "standard", "fingerprint", "anti"]) {
    assert.ok(byId["04"].includes(`${name} body`));
  }
  assert.equal(byId["04"].includes("bio body"), false, "biomarkers отцеплен от title");
  assert.ok(byId["00"].includes("Приоритет правил:"), "приоритет ограничений задан в базовом промпте (00)");
  assert.equal(byId["00"].includes("Романа Пузата"), false, "устаревшее упоминание «Романа Пузата» должно быть удалено");
  assert.ok(!JSON.stringify(sections).includes("PILLARS"));
});

test("buildTitleSections: пустые файлы не ломают сборку", () => {
  const prompt = assembleTitlePrompt(buildTitleSections(input({ files: new Map() })));
  assert.equal(prompt.sections.length, TITLE_SECTION_ORDER.length);
  assert.ok(prompt.text.includes('<section id="01"'));
});

test("validateTitle: пусто / длинно / ок", () => {
  assert.ok(validateTitle(""));
  assert.ok(validateTitle("Очень длинный заголовок который точно больше шестидесяти символов и должен обрезаться"));
  assert.equal(validateTitle("Короткий заголовок"), null);
});

test("generateTitle: happy path — только заголовок", async () => {
  const out = await generateTitle(input(), async () => ok("Сильный заголовок"));
  assert.equal(out.title, "Сильный заголовок");
  assert.equal(out.model, "m");
  assert.equal(out.fallback, false);
  assert.deepEqual(out.files, []);
  assert.equal(out.cost, 0);
});

test("generateTitle: пустой ответ → 3 попытки → throw", async () => {
  const seen: string[] = [];
  await assert.rejects(
    () =>
      generateTitle(input(), async (messages: ChatMessage[]) => {
        seen.push(messages[messages.length - 1].content);
        return ok("   ");
      }),
    /не удалось получить валидный заголовок/,
  );
  assert.equal(seen.length, RETRY_DEFAULTS.validateAttempts);
  assert.ok(seen[1].includes("Прошлая попытка невалидна"));
});

test("generateTitle: длинный ответ → ошибка агенту → успех со второй попытки", async () => {
  let calls = 0;
  const long = "Очень длинный заголовок который точно больше шестидесяти символов и должен обрезаться";
  const out = await generateTitle(input(), async (messages: ChatMessage[]) => {
    calls += 1;
    if (calls === 1) return ok(long);
    assert.ok(messages[messages.length - 1].content.includes("длиннее 60"));
    return ok("Короткий");
  });
  assert.equal(calls, 2);
  assert.equal(out.title, "Короткий");
});