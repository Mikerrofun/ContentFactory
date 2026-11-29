import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rrfScore } from "../steps/fusion/fusion";
import { selectMMR } from "../steps/mmr/mmr";
import { scoreBest, scoreFact, scoreSwipe } from "../steps/spices/spices.score";
import { rerankCore } from "../steps/rerank/rerank";
import { MMR_OUT } from "../config/retrieval.config";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

function chunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillar: null, sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    score: 0, ...p,
  };
}

function profile(p: Partial<AnchorProfile>): AnchorProfile {
  return {
    id: "A", type: "case", text: "anchor text", topic: null, pillar: null,
    sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
    emotion: null, depletion: 0, embedding: null, ...p,
  };
}

test("rrfScore: свежий кандидат выше исчерпанного при прочих равных", () => {
  const a = profile({});
  const fresh = chunk({ id: "c1", type: "case", text: "x", depletion: 0, score: 0.9 });
  const spent = chunk({ id: "c2", type: "case", text: "x", depletion: 1, score: 0.9 });
  assert.ok(rrfScore(1, a, fresh) > rrfScore(1, a, spent));
});

test("rrfScore: больший ранг даёт меньший base", () => {
  const a = profile({});
  const c = chunk({ id: "c", type: "case", text: "x" });
  assert.ok(rrfScore(1, a, c) > rrfScore(50, a, c));
});

test("selectMMR: не превышает MMR_OUT и не дублирует id", () => {
  const cands = Array.from({ length: MMR_OUT + 5 }, (_, i) =>
    chunk({ id: `c${i}`, type: "case", text: `t${i}`, embedding: [i, i + 1], score: cands0(i) }),
  );
  const out = selectMMR(cands);
  assert.ok(out.length <= MMR_OUT);
  assert.equal(new Set(out.map((c) => c.id)).size, out.length);
});

function cands0(i: number): number {
  return 1 - i * 0.01;
}

test("scoreBest/scoreSwipe/scoreFact: валидный вход даёт число, пустой — 0", () => {
  const a = profile({ pillar: "PROOF", topic: "сайты", format: "A" });
  const best = chunk({ id: "b", type: "best", text: "x", pillar: "PROOF", format: "A", topic: "сайты" });
  const swipe = chunk({ id: "s", type: "swipe", text: "x", pillar: "PROOF", format: "A" });
  const fact = chunk({ id: "f", type: "fact", text: "x", pillar: "PROOF", allowedContext: "сайты", canPublish: "yes" });

  assert.ok(scoreBest(a, best) > 0);
  assert.ok(scoreSwipe(a, swipe) > 0);
  assert.ok(scoreFact(a, fact) > 0);

  const empty = chunk({ id: "e", type: "fact", text: "x" });
  assert.equal(scoreFact(a, empty), 0);
});

test("rerank degrade: ошибка rerank → порядок RRF, без исключения", async () => {
  const cands = [
    chunk({ id: "c1", type: "case", text: "a", score: 0.9 }),
    chunk({ id: "c2", type: "case", text: "b", score: 0.5 }),
  ];
  const out = await rerankCore("anchor", cands, {
    enabled: true,
    rerankFn: async () => {
      throw new Error("boom");
    },
  });
  assert.deepEqual(out.map((c) => c.id), ["c1", "c2"]);
});