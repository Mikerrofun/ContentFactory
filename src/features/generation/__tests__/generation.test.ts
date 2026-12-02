import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePost } from "../index";
import { generateTitle } from "../lib/title";
import { PROMPT_VERSION } from "../config/models.config";
import type { BundleResult } from "@/features/retrieval";
import type { GenerationInput, PromptSection } from "../types/generation.types";

function bundle(topic: string | null = null, format: string | null = null): BundleResult {
  return {
    context: "## Якорь (тема)\nanchor text",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "anchor text", topic, pillars: [], sScheme: null, closingType: null, format, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: { typeCoverage: 0, nearDupSurvived: 0 },
  };
}

function input(p: Partial<GenerationInput> = {}): GenerationInput {
  return { type: "proof", pillar: "PROOF", format: "A", description: "тема", bundle: bundle(), ...p };
}

const fakeSections: PromptSection[] = [
  { id: "00", header: "role", source: "role", body: "role body" },
  { id: "09", header: "output", source: "output", body: "output body" },
];

const bodyText = "Как человек с сайтами вышел на 70 тысяч\n\nМногие думают, что не справятся.";

test("generatePost: happy path — тело + отдельный заголовок, без дубля", async () => {
  const res = await generatePost(input(), {
    loadSections: async () => fakeSections,
    chat: async () => ({ text: bodyText, model: "mock", fallback: false }),
    generateTitle: async () => ({ title: "Как человек с сайтами вышел на 70 тысяч", body: "Многие думают, что не справятся." }),
  });
  assert.equal(res.title, "Как человек с сайтами вышел на 70 тысяч");
  assert.equal(res.body, "Многие думают, что не справятся.");
  assert.equal(res.model, "mock");
  assert.equal(res.fallback, false);
  assert.equal(res.promptVersion, PROMPT_VERSION);
  assert.equal(res.type, "proof");
  assert.equal(res.pillar, "PROOF");
});

test("generatePost: фоллбэк-модель пробрасывается в результат", async () => {
  const res = await generatePost(input(), {
    loadSections: async () => fakeSections,
    chat: async () => ({ text: bodyText, model: "fallback-model", fallback: true }),
    generateTitle: async () => ({ title: "T", body: "B" }),
  });
  assert.equal(res.model, "fallback-model");
  assert.equal(res.fallback, true);
});

test("generatePost: trace → prompt в результате", async () => {
  const res = await generatePost(input({ trace: true }), {
    loadSections: async () => fakeSections,
    chat: async () => ({ text: bodyText, model: "m", fallback: false }),
    generateTitle: async () => ({ title: "T", body: "B" }),
  });
  assert.ok(res.prompt);
});

test("generatePost: без trace → prompt отсутствует", async () => {
  const res = await generatePost(input(), {
    loadSections: async () => fakeSections,
    chat: async () => ({ text: bodyText, model: "m", fallback: false }),
    generateTitle: async () => ({ title: "T", body: "B" }),
  });
  assert.equal(res.prompt, undefined);
});

test("generateTitle: основной путь — модель вернула заголовок", async () => {
  const out = await generateTitle(
    { topic: "сайты", pillar: "PROOF", type: "proof", format: "A", body: bodyText, bundle: bundle() },
    async () => ({ text: "Как человек с сайтами вышел на 70 тысяч", model: "m", fallback: false }),
  );
  assert.equal(out.title, "Как человек с сайтами вышел на 70 тысяч");
  assert.equal(out.body, "Многие думают, что не справятся.");
});

test("generateTitle: fallback — пустой ответ → первая строка тела", async () => {
  const out = await generateTitle(
    { topic: null, pillar: "HUMAN", type: "human", format: null, body: bodyText, bundle: bundle() },
    async () => ({ text: "   ", model: "m", fallback: false }),
  );
  assert.equal(out.title, "Как человек с сайтами вышел на 70 тысяч");
  assert.equal(out.body, "Многие думают, что не справятся.");
});

test("generateTitle: заголовок ≤60 по границе слова", async () => {
  const long = "Очень длинный заголовок который точно больше шестидесяти символов и должен обрезаться";
  const out = await generateTitle(
    { topic: null, pillar: "PROOF", type: "proof", format: null, body: "тело", bundle: bundle() },
    async () => ({ text: long, model: "m", fallback: false }),
  );
  assert.ok(out.title.length <= 60);
});