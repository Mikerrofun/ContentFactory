import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assemblePrompt, buildSections } from "../prompt/assemble";
import { SECTION_ORDER } from "../config/generation.config";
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

// Полный набор статических файлов (16) — для проверки, что все секции на месте.
function fullFiles(): Map<string, string> {
  const names = [
    "PILLARS", "VOICE", "GUARDRAILS", "STANDARD", "TOPICS", "LESSONS",
    "STYLE_TRANSLATION", "VOICE_FINGERPRINT", "CONTENT_LEVELS", "PRODUCT_FACTS",
    "anti_markers", "biomarkers", "emotional_markers", "fear_markers",
    "humanizer", "copy-writing",
  ];
  return new Map(names.map((n) => [n, `${n} body`]));
}

test("buildSections: порядок 00..09, бандл в начале (01)", () => {
  const sections = buildSections(fullFiles(), input());
  assert.deepEqual(sections.map((s) => s.id), SECTION_ORDER as unknown as string[]);
  assert.equal(sections[0].id, "00"); // ROLE
  assert.equal(sections[1].id, "01"); // BUNDLE
});

test("buildSections: все 16 статических файлов попали в секции 02–07", () => {
  const sections = buildSections(fullFiles(), input());
  const body = sections.map((s) => s.body).join("\n");
  for (const name of [
    "GUARDRAILS", "PRODUCT_FACTS", "LESSONS", "humanizer", "anti_markers",
    "VOICE", "VOICE_FINGERPRINT", "PILLARS", "STYLE_TRANSLATION",
    "STANDARD", "CONTENT_LEVELS", "TOPICS", "copy-writing",
    "biomarkers", "emotional_markers", "fear_markers",
  ]) {
    assert.ok(body.includes(`${name} body`), `секция ${name} должна присутствовать`);
  }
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

test("roleSection (00): примеры стиля без буквенных форматов", () => {
  const withFormat = buildSections(fullFiles(), input({ format: "A" })).find((s) => s.id === "00")!;
  assert.ok(withFormat.body.includes("примеры стиля"));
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