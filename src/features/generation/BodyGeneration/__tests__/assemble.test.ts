import "dotenv/config";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assemblePrompt, buildSections } from "../prompt/assemble";
import { SECTION_ORDER } from "../config/generation.config";
import { extractBundleSectionBody, spliceBundleSectionBody } from "../../Generation/steps/cleaner/input";
import type { BundleResult } from "@/features/retrieval";
import type { GenerationInput } from "../types/generation.types";

function bundle(): BundleResult {
  return {
    context: "## ГЛАВНЫЙ ИСТОЧНИК — Якорь. Пост раскрывает якорь; всё ниже — вспомогательная фактура, не тема\n=== НАЧАЛО ЯКОРЯ ===\nanchor text\n=== КОНЕЦ ЯКОРЯ ===",
    chunks: [{ id: "c1", type: "knowledge", role: "donor", score: 0.9 }],
    composition: { anchor: 1, knowledge: 1, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: {
      recallCore: 1, recallSpices: 0, union: 1, dedup: 1, gate: 1, mmr: 1, rerankOut: 1, context: 1,
    },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "anchor text", topic: "сайты", pillars: [], sScheme: null, closingType: null, format: null, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: {
      typeCoverage: 1,
      perType: { knowledge: 1, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };
}

function input(p: Partial<GenerationInput> = {}): GenerationInput {
  return {
    pillar: "PROOF",
    format: "A",
    description: "тема",
    bundle: bundle(),
    ...p,
  };
}

// Полный набор статических файлов + шаблоны 00/09 из docs/Info_ForGeneration/*.md.
function fullFiles(): Map<string, string> {
  const names = [
    "PILLARS", "VOICE", "GUARDRAILS", "STANDARD", "TOPICS", "LESSONS",
    "STYLE_TRANSLATION", "VOICE_FINGERPRINT", "CONTENT_LEVELS", "PRODUCT_FACTS",
    "anti_markers", "biomarkers", "emotional_markers", "fear_markers",
    "humanizer", "copy-writing",
  ];
  const map = new Map(names.map((n) => [n, `${n} body`]));
  map.set("Body_Base_Prompt", readFileSync("docs/Info_ForGeneration/Body_Base_Prompt.md", "utf8"));
  return map;
}

test("buildSections: порядок статика 02–07 до динамики 00/01/09 (KV-кэш), секции 08 нет", () => {
  const sections = buildSections(fullFiles(), input());
  assert.deepEqual(sections.map((s) => s.id), SECTION_ORDER as unknown as string[]);
  assert.deepEqual(sections.map((s) => s.id), ["02", "03", "04", "05", "06", "07", "00", "01", "09"]);
  assert.equal(sections.some((s) => s.id === "08"), false);
});

test("buildSections: в секции 02–07 попадают только 12 активных файлов (4 служебных отцеплены)", () => {
  const sections = buildSections(fullFiles(), input());
  const body = sections.map((s) => s.body).join("\n");
  for (const name of [
    "GUARDRAILS", "LESSONS", "humanizer", "anti_markers",
    "VOICE", "VOICE_FINGERPRINT", "PILLARS", "STYLE_TRANSLATION",
    "STANDARD", "copy-writing",
    "biomarkers", "emotional_markers",
  ]) {
    assert.ok(body.includes(`${name} body`), `секция ${name} должна присутствовать`);
  }
  for (const detached of ["PRODUCT_FACTS", "CONTENT_LEVELS", "TOPICS", "fear_markers"]) {
    assert.equal(body.includes(`${detached} body`), false, `отцепленный файл ${detached} не должен попадать в промпт`);
  }
});

test("assemblePrompt: совместимость extractBundleSectionBody/spliceBundleSectionBody с новым порядком секций", () => {
  const prompt = assemblePrompt(buildSections(fullFiles(), input()));
  assert.equal(prompt.text.includes('id="08"'), false);
  const body = extractBundleSectionBody(prompt.text);
  assert.ok(body.includes("anchor text"));
  const updated = spliceBundleSectionBody(prompt.text, body.replace("anchor text", "anchor text v2"));
  assert.ok(updated.includes("anchor text v2"));
  // Статика до секции 00 остаётся байт-в-байт.
  const idx01 = prompt.text.indexOf('<section id="01"');
  assert.equal(updated.slice(0, idx01), prompt.text.slice(0, idx01));
});

test("buildSections: бандл (01) содержит контекст и якорь", () => {
  const sections = buildSections(fullFiles(), input());
  const b = sections.find((s) => s.id === "01")!;
  assert.ok(b.body.includes("anchor text"));
  assert.ok(b.body.includes("Фактура-бандл"));
});

// П.5: якорь появляется ровно один раз — внутри bundle.context (retrieval).
// generation НЕ должна добавлять второе вхождение из anchor.profile.text.
test("buildSections: якорь не дублируется в секции 01 (п.5)", () => {
  const sections = buildSections(fullFiles(), input());
  const b = sections.find((s) => s.id === "01")!;
  const occurrences = b.body.split("anchor text").length - 1;
  assert.equal(occurrences, 1);
  assert.ok(!b.body.includes("Якорь (тема):"));
  assert.ok(b.body.includes("=== НАЧАЛО ЯКОРЯ ==="));
  assert.ok(b.body.includes("=== КОНЕЦ ЯКОРЯ ==="));
});

test("assemblePrompt: XML-блоки с source-id, 00 обязателен", () => {
  const sections = buildSections(fullFiles(), input());
  const prompt = assemblePrompt(sections);
  assert.ok(prompt.text.includes('<section id="00"'));
  assert.ok(prompt.text.includes("</section>"));
  assert.ok(prompt.sections.some((s) => s.id === "00"));
});

test("assemblePrompt: пустые файлы не ломают сборку", () => {
  const sections = buildSections(new Map(), input());
  const prompt = assemblePrompt(sections);
  assert.ok(prompt.sections.some((s) => s.id === "00"));
  assert.ok(prompt.sections.some((s) => s.id === "01"));
});

test("roleSection (00): примеры стиля без буквенных форматов и приоритет GUARDRAILS в базовом промпте", () => {
  const withFormat = buildSections(fullFiles(), input({ format: "A" })).find((s) => s.id === "00")!;
  assert.ok(withFormat.body.includes("примеры стиля"));
  assert.ok(withFormat.body.includes("Приоритет правил:"));
  assert.ok(!withFormat.body.includes("Формат-подсказка:"));
  assert.ok(!withFormat.body.includes("выбери сам из A–M"));
  const noFormat = buildSections(fullFiles(), input({ format: null })).find((s) => s.id === "00")!;
  assert.ok(noFormat.body.includes("примеры стиля"));
});

test("assemblePrompt: без подсчёта токенов и обрезки (секции не теряются)", () => {
  const files = fullFiles();
  for (const name of [...files.keys()]) files.set(name, "x".repeat(5000));
  const sections = buildSections(files, input());
  const prompt = assemblePrompt(sections);
  assert.equal(prompt.sections.length, sections.length);
});