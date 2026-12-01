import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { retrieveBundle } from "../index";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

function chunk(id: string, score: number): ScoredChunk {
  return {
    id, type: "knowledge", text: `t-${id}`, topic: null, pillars: [], sScheme: null,
    closingType: null, format: null, fearClosed: null, markers: null, emotion: null,
    depletion: 0, embedding: null, canPublish: null, allowedContext: null, forbidden: null,
    phrase: null, fearType: null, whyItWorks: null, structure: null, patternsToBorrow: null,
    doNotCopy: null, score,
  };
}

const profile: AnchorProfile = {
  id: "A", type: "knowledge", text: "anchor", topic: null, pillars: [],
  sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
  emotion: null, depletion: 0, embedding: null,
};

const deps = {
  buildProfile: async () => profile,
  recallCore: async () => [chunk("c1", 0.9), chunk("c2", 0.8), chunk("c3", 0.7)],
  fuseRRF: (c: ScoredChunk[]) => c,
  filterDepletion: (c: ScoredChunk[]) => c,
  selectMMR: (c: ScoredChunk[]) => c,
  rerankCore: async (_t: string, c: ScoredChunk[]) => c,
  collectSpices: async () => ({ spices: [], caseProofIds: [] }),
};

test("retrieveBundle({trace:true}) отдаёт trace с 5 стадиями", async () => {
  const res = await retrieveBundle({ anchorId: "A", trace: true }, deps);
  assert.ok(res.trace);
  assert.deepEqual(
    res.trace!.map((s) => s.stage),
    ["recall", "rrf", "depletion", "mmr", "rerankOut"],
  );
  // снапшот содержит id/type/score, без текста
  assert.deepEqual(res.trace![0].items[0], { id: "c1", type: "knowledge", score: 0.9 });
});

test("retrieveBundle без trace → поля trace нет", async () => {
  const res = await retrieveBundle({ anchorId: "A" }, deps);
  assert.equal(res.trace, undefined);
});