import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "../pipeline";
import type { BundleResult } from "@/features/retrieval";
import type { GenerationResult } from "../types/generation.types";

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

const result: GenerationResult = {
  title: "T", body: "B", type: "proof", pillar: "PROOF", format: "A",
  model: "m", fallback: false, promptVersion: "v",
};

test("runPipeline: порядок вызовов pickAnchor → retrieve → eval → generate → save", async () => {
  const calls: string[] = [];
  const out = await runPipeline("PROOF", {
    pickAnchor: async (p) => { calls.push(`pick:${p}`); return "anc1"; },
    retrieve: async ({ anchorId }) => { calls.push(`retrieve:${anchorId}`); return bundle("тема", "A"); },
    eval: async () => { calls.push("eval"); return {}; },
    generate: async (input) => { calls.push(`generate:${input.type}`); return result; },
    save: async (meta, r) => { calls.push(`save:${meta.pillar}:${r.title}`); return "post1"; },
  });
  assert.deepEqual(calls, ["pick:PROOF", "retrieve:anc1", "eval", "generate:proof", "save:proof:T"]);
  assert.equal(out.id, "post1");
  assert.equal(out.anchorId, "anc1");
});

test("runPipeline: topic/format берутся из якоря, type = pillar lowercase", async () => {
  let genInput: { type: string; pillar: string; format: string | null | undefined; description: string } | null = null;
  let savedMeta: { pillar: string; anchorId: string; topic: string | null; format: string | null } | null = null;
  await runPipeline("METHOD", {
    pickAnchor: async () => "anc2",
    retrieve: async () => bundle("тема X", "D"),
    eval: async () => ({}),
    generate: async (input) => { genInput = { type: input.type, pillar: input.pillar, format: input.format, description: input.description }; return { ...result, type: "method", pillar: "METHOD" }; },
    save: async (meta) => { savedMeta = meta; return "post2"; },
  });
  assert.deepEqual(genInput, { type: "method", pillar: "METHOD", format: "D", description: "тема X" });
  assert.deepEqual(savedMeta, { pillar: "method", anchorId: "anc2", topic: "тема X", format: "D" });
});

test("runPipeline: ошибка retrieval → падаем, save не зовётся", async () => {
  let saved = false;
  await assert.rejects(
    runPipeline("TRUST", {
      pickAnchor: async () => "anc3",
      retrieve: async () => { throw new Error("retrieval boom"); },
      eval: async () => ({}),
      generate: async () => result,
      save: async () => { saved = true; return "x"; },
    }),
    /retrieval boom/,
  );
  assert.equal(saved, false);
});

test("runPipeline: пустой topic → description пустая строка, topic null в save", async () => {
  let savedMeta: { topic: string | null } | null = null;
  let desc = "x";
  await runPipeline("HUMAN", {
    pickAnchor: async () => "anc4",
    retrieve: async () => bundle(null, null),
    eval: async () => ({}),
    generate: async (input) => { desc = input.description; return { ...result, type: "human", pillar: "HUMAN" }; },
    save: async (meta) => { savedMeta = meta; return "post4"; },
  });
  assert.equal(desc, "");
  assert.equal(savedMeta!.topic, null);
});