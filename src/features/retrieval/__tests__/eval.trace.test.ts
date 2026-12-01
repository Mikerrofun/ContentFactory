import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { retrieveBundle } from "../index";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

function chunk(id: string, score: number, type: ScoredChunk["type"] = "knowledge"): ScoredChunk {
  return {
    id, type, text: `t-${id}`, topic: null, pillars: [], sScheme: null,
    closingType: null, format: null, fearClosed: null, markers: null, emotion: null,
    depletion: 0, embedding: null, canPublish: null, allowedContext: null, forbidden: null,
    phrase: null, fearType: null, whyItWorks: null, structure: null, patternsToBorrow: null,
    doNotCopy: null, chunkSim: score, score,
  };
}

const profile: AnchorProfile = {
  id: "A", type: "knowledge", text: "anchor", topic: null, pillars: [],
  sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
  emotion: null, depletion: 0, embedding: null, factEmbeddings: null,
};

const deps = {
  buildProfile: async () => profile,
  recallCore: async () => [chunk("c1", 0.9), chunk("c2", 0.8), chunk("c3", 0.7)],
  collectSpices: async () => [chunk("b1", 0.6, "best"), chunk("f1", 0.5, "fact")],
  dedup: (c: ScoredChunk[]) => c,
  filterDepletion: (c: ScoredChunk[]) => c,
  selectMMR: (c: ScoredChunk[]) => c,
  rerankCore: async (_t: string, c: ScoredChunk[]) => c,
};

test("retrieveBundle({trace:true}) отдаёт trace с 8 стадиями v6", async () => {
  const res = await retrieveBundle({ anchorId: "A", trace: true }, deps);
  assert.ok(res.trace);
  assert.deepEqual(
    res.trace!.map((s) => s.stage),
    ["recallCore", "recallSpices", "union", "dedup", "gate", "mmr", "rerank", "cap"],
  );
  // снапшот содержит id/type/score, без текста
  assert.deepEqual(res.trace![0].items[0], { id: "c1", type: "knowledge", score: 0.9 });
});

test("retrieveBundle без trace → поля trace нет", async () => {
  const res = await retrieveBundle({ anchorId: "A" }, deps);
  assert.equal(res.trace, undefined);
});

test("retrieveBundle: proxy присутствует в результате", async () => {
  const res = await retrieveBundle({ anchorId: "A" }, deps);
  assert.ok(res.proxy);
  assert.equal(typeof res.proxy.factCoverage, "number");
  assert.equal(typeof res.proxy.typeCoverage, "number");
  assert.equal(typeof res.proxy.nearDupSurvived, "number");
});

test("retrieveBundle: Counters v6 стадии", async () => {
  const res = await retrieveBundle({ anchorId: "A" }, deps);
  assert.equal(res.counters.recallCore, 3);
  assert.equal(res.counters.recallSpices, 2);
  assert.equal(res.counters.union, 5);
});

// Регрессия #1: ядро, отфильтрованное гейтом, НЕ должно утекать в бандл через donors.
test("retrieveBundle: отфильтрованное ядро не попадает в бандл", async () => {
  const res = await retrieveBundle(
    { anchorId: "A" },
    {
      ...deps,
      recallCore: async () => [chunk("c1", 0.9), chunk("c2", 0.3)], // c2 ниже гейта
      collectSpices: async () => [],
    },
  );
  const ids = res.chunks.map((c) => c.id);
  assert.ok(ids.includes("c1"), "прошедшее ядро в бандле");
  assert.ok(!ids.includes("c2"), "отфильтрованное ядро НЕ должно утекать");
});

// Регрессия #2: гейт на rel, а не на chunkSim — chunkSim 0.4 + factSim 0.9 (rel 0.65) проходит.
test("retrieveBundle: гейт учитывает factSim (rel, не chunkSim)", async () => {
  const withFact = chunk("c1", 0.4);
  withFact.factSim = 0.9; // rel = (0.4+0.9)/2 = 0.65 >= 0.5
  const res = await retrieveBundle(
    { anchorId: "A" },
    { ...deps, recallCore: async () => [withFact], collectSpices: async () => [] },
  );
  assert.ok(res.chunks.map((c) => c.id).includes("c1"), "чанк с высоким factSim должен пройти гейт");
});