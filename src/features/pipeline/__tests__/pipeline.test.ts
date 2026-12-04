import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "../pipeline";
import type { BundleResult } from "@/features/retrieval";
import type { BodyResult, GenerationResult } from "../types/generation.types";
import type { PipelineDeps } from "../../types";

function bundle(topic: string | null, format: string | null): BundleResult {
  return {
    context: "ctx",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: { id: "A", profile: { id: "A", type: "knowledge", text: "t", topic, pillars: [], sScheme: null, closingType: null, format, fearClosed: [], markers: null, emotion: null, depletion: 0, embedding: null, factEmbeddings: null } },
    proxy: { typeCoverage: 0, nearDupSurvived: 0 },
  };
}

const body: BodyResult = {
  text: "Тело поста",
  model: "m",
  fallback: false,
  prompt: { sections: [], text: "prompt" },
  promptVersion: "v",
};

// Общие моки новых шагов (PipelineRun + bundle + prompt-files).
const runDeps = () => ({
  createRun: async () => "run1",
  updateRun: async () => {},
  saveBundle: async () => {},
  collectPromptFiles: async () => [{ name: "VOICE", version: "1" }],
});

const deps = (): PipelineDeps => ({
  pickAnchor: async () => "anc",
  retrieve: async () => bundle("тема", "A"),
  eval: async () => ({}),
  generateBody: async () => body,
  generateTitle: async () => ({ title: "T" }),
  loadTitleFiles: async () => new Map<string, string>(),
  save: async () => "post1",
  ...runDeps(),
});

test("runPipeline: порядок pick → createRun → retrieve → saveBundle → eval → тело → заголовок → save", async () => {
  const calls: string[] = [];
  const out = await runPipeline("PROOF", {
    pickAnchor: async (p) => { calls.push(`pick:${p}`); return "anc1"; },
    createRun: async (m) => { calls.push(`createRun:${m.anchorId}`); return "run1"; },
    retrieve: async ({ anchorId }) => { calls.push(`retrieve:${anchorId}`); return bundle("тема", "A"); },
    saveBundle: async (id) => { calls.push(`saveBundle:${id}`); },
    updateRun: async (id, patch) => { calls.push(`updateRun:${patch.status ?? "-"}:${id}`); },
    eval: async () => { calls.push("eval"); return {}; },
    generateBody: async (input) => { calls.push(`body:${input.type}`); return body; },
    loadTitleFiles: async () => { calls.push("files"); return new Map(); },
    generateTitle: async () => { calls.push("title"); return { title: "T" }; },
    collectPromptFiles: async () => { calls.push("promptFiles"); return []; },
    save: async (meta, r) => { calls.push(`save:${meta.pillar}:${r.title}`); return "post1"; },
  });
  // Порядок ключевых шагов (updateRun-шум не проверяем).
  assert.deepEqual(
    calls.filter((c) => !c.startsWith("updateRun")),
    ["pick:PROOF", "createRun:anc1", "retrieve:anc1", "saveBundle:run1", "eval", "body:proof", "files", "title", "promptFiles", "save:proof:T"],
  );
  assert.equal(out.id, "post1");
  assert.equal(out.result.title, "T");
  assert.equal(out.result.body, "Тело поста");
});

test("runPipeline: заголовок генерируется по готовому телу", async () => {
  let titleInput: { body: string; topic: string | null } | null = null;
  await runPipeline("METHOD", {
    ...deps(),
    generateTitle: async (i) => { titleInput = { body: i.body, topic: i.topic }; return { title: "T" }; },
  });
  assert.deepEqual(titleInput, { body: "Тело поста", topic: "тема" });
});

test("runPipeline: topic/format берутся из якоря, type = pillar lowercase", async () => {
  let genInput: { type: string; pillar: string; format: string | null | undefined; description: string } | null = null;
  let savedMeta: { pillar: string; anchorId: string; topic: string | null; format: string | null; pipelineRunId?: string | null } | null = null;
  await runPipeline("METHOD", {
    ...deps(),
    retrieve: async () => bundle("тема X", "D"),
    generateBody: async (input) => { genInput = { type: input.type, pillar: input.pillar, format: input.format, description: input.description }; return body; },
    save: async (meta) => { savedMeta = meta; return "post2"; },
  });
  assert.deepEqual(genInput, { type: "method", pillar: "METHOD", format: "D", description: "тема X" });
  assert.deepEqual(savedMeta, { pillar: "method", anchorId: "anc", topic: "тема X", format: "D", pipelineRunId: "run1" });
});

test("runPipeline: ошибка retrieval → падаем, save не зовётся, run=failed", async () => {
  let saved = false;
  let failed: string | null = null;
  await assert.rejects(
    runPipeline("TRUST", {
      ...deps(),
      retrieve: async () => { throw new Error("retrieval boom"); },
      updateRun: async (_id, patch) => { if (patch.status === "failed") failed = patch.error ?? null; },
      save: async () => { saved = true; return "x"; },
    }),
    /retrieval boom/,
  );
  assert.equal(saved, false);
  assert.equal(failed, "retrieval boom");
});

test("runPipeline: пустой topic → description пустая строка, topic null в save", async () => {
  let savedMeta: { topic: string | null } | null = null;
  let desc = "x";
  await runPipeline("HUMAN", {
    ...deps(),
    retrieve: async () => bundle(null, null),
    generateBody: async (input) => { desc = input.description; return body; },
    save: async (meta) => { savedMeta = meta; return "post4"; },
  });
  assert.equal(desc, "");
  assert.equal(savedMeta!.topic, null);
});

test("runPipeline: результат содержит тело, заголовок и использованные промпт-файлы", async () => {
  const out = await runPipeline("PROOF", {
    ...deps(),
    generateBody: async () => ({ ...body, text: "тело", model: "bm", fallback: true }),
    generateTitle: async () => ({ title: "Заголовок" }),
    collectPromptFiles: async () => [{ name: "VOICE", version: "2" }, { name: "title-skill", version: "1" }],
  });
  const r: GenerationResult = out.result;
  assert.equal(r.title, "Заголовок");
  assert.equal(r.body, "тело");
  assert.equal(r.model, "bm");
  assert.equal(r.fallback, true);
  assert.equal(r.promptVersion, "v");
  assert.deepEqual(r.promptFiles, [{ name: "VOICE", version: "2" }, { name: "title-skill", version: "1" }]);
});