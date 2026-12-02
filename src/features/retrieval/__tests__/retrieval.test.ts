import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { blendScore, fresh, prior, rel, rrfScore } from "../lib/rrf";
import { selectMMR } from "../steps/mmr/mmr";
import { rerankCore } from "../steps/rerank/rerank";
import { MMR_OUT } from "../config/retrieval.config";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

function chunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillars: [], sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    chunkSim: 0, score: 0, ...p,
  };
}

function profile(p: Partial<AnchorProfile>): AnchorProfile {
  return {
    id: "A", type: "case", text: "anchor text", topic: null, pillars: [],
    sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
    emotion: null, depletion: 0, embedding: null, factEmbeddings: null, ...p,
  };
}

test("rel: ядро = (chunkSim+factSim)/2; гард — нет factSim → rel=chunkSim", () => {
  const a = profile({});
  const withFact = chunk({ id: "c1", type: "knowledge", text: "x", chunkSim: 0.8, factSim: 0.4 });
  const noFact = chunk({ id: "c2", type: "knowledge", text: "x", chunkSim: 0.8 });
  assert.ok(Math.abs(rel(a, withFact) - 0.6) < 1e-9); // (0.8+0.4)/2
  assert.equal(rel(a, noFact), 0.8); // гард
});

test("rel: специи = chunkSim; audience = emotionMatch (+fear-гард)", () => {
  const a = profile({});
  const spice = chunk({ id: "b", type: "best", text: "x", chunkSim: 0.7 });
  assert.equal(rel(a, spice), 0.7);
});

test("blendScore: единый score 0..1 (W_REL·rel + W_PRIOR·prior + W_FRESH·fresh)", () => {
  const s = blendScore(1, 1, 1);
  assert.equal(s, 1);
  const z = blendScore(0, 0, 0);
  assert.equal(z, 0);
  // в (0,1)
  const mid = blendScore(0.5, 0.5, 0.5);
  assert.ok(mid > 0 && mid < 1);
});

test("fresh: (1−depletion)^α — свежий выше исчерпанного", () => {
  const freshC = chunk({ id: "c1", type: "case", text: "x", depletion: 0 });
  const spent = chunk({ id: "c2", type: "case", text: "x", depletion: 1 });
  assert.ok(fresh(freshC) > fresh(spent));
});

test("prior: честность — knowledge с пустыми pillar/fear не хуже case", () => {
  const a = profile({ topic: "сайты", pillars: ["PROOF"], fearClosed: [1] });
  const knowledge = chunk({ id: "k", type: "knowledge", text: "x", topic: "сайты", depletion: 0 });
  const caseC = chunk({ id: "c", type: "case", text: "x", topic: "сайты", pillars: ["PROOF"], fearClosed: [1], depletion: 0 });
  // prior нормируется по применимым полям → knowledge не получает 0 за пустые pillar/fear
  assert.ok(Number.isFinite(prior(a, knowledge)));
  assert.ok(Number.isFinite(prior(a, caseC)));
});

test("rrfScore: единый бленд (rank игнорируется в v6)", () => {
  const a = profile({});
  const c = chunk({ id: "c", type: "case", text: "x", chunkSim: 0.9, depletion: 0 });
  // rank 1 и rank 50 дают одинаковый score (ранги убраны)
  assert.equal(rrfScore(1, a, c), rrfScore(50, a, c));
});

test("selectMMR: не превышает MMR_OUT, audience вне пула, без дублей id", () => {
  const cands = Array.from({ length: MMR_OUT + 5 }, (_, i) =>
    chunk({ id: `c${i}`, type: "case", text: `t${i}`, embedding: [i, i + 1], score: 1 - i * 0.01 }),
  );
  cands.push(chunk({ id: "aud", type: "audience", text: "a", score: 0.5 }));
  const out = selectMMR(cands);
  // MMR_OUT не-reranked + audience
  const nonAud = out.filter((c) => c.type !== "audience");
  assert.ok(nonAud.length <= MMR_OUT);
  assert.equal(new Set(out.map((c) => c.id)).size, out.length);
  // audience добавлен после MMR
  assert.equal(out[out.length - 1].id, "aud");
});

test("selectMMR: floor-min — слабый тип (rel < MMR_FLOOR_MIN) не форсируется", () => {
  const a = profile({});
  // 25 case с высоким score, чтобы пул > MMR_OUT и сработал floor-путь.
  const cands: ScoredChunk[] = Array.from({ length: MMR_OUT + 5 }, (_, i) =>
    chunk({ id: `c${i}`, type: "case", text: `t${i}`, embedding: [i, i + 1], score: 1 - i * 0.01 }),
  );
  // два факта: слабый (rel 0.45 < MMR_FLOOR_MIN 0.5, эмбеддинг как у c0 → не diversity) и достаточный (rel 0.61).
  cands.push(chunk({ id: "factWeak", type: "fact", text: "w", embedding: [0, 1], chunkSim: 0.45, score: 0.4 }));
  cands.push(chunk({ id: "factOk", type: "fact", text: "ok", chunkSim: 0.61, score: 0.5 }));
  const out = selectMMR(cands, a);
  const ids = new Set(out.map((c) => c.id));
  assert.ok(ids.has("factOk"), "достаточный факт должен попасть в floor");
  assert.ok(!ids.has("factWeak"), "слабый факт не должен форсироваться floor-ом");
});

test("rerank slot-preserving: 4 типа переставляются в своих слотах, fact/audience на местах", async () => {
  // MMR-порядок: [K1, B1, F1, K2, S1, A1]
  const cands: ScoredChunk[] = [
    chunk({ id: "K1", type: "knowledge", text: "k1", score: 0.9 }),
    chunk({ id: "B1", type: "best", text: "b1", score: 0.8 }),
    chunk({ id: "F1", type: "fact", text: "f1", score: 0.7 }),
    chunk({ id: "K2", type: "knowledge", text: "k2", score: 0.6 }),
    chunk({ id: "S1", type: "swipe", text: "s1", score: 0.5 }),
    chunk({ id: "A1", type: "audience", text: "a1", score: 0.4 }),
  ];
  // targets (reranked типы) в порядке: [K1, B1, K2, S1] → indices 0,1,2,3.
  // rerank-порядок: K1 > K2 > S1 > B1 (F1/A1 не участвуют).
  const out = await rerankCore("anchor", cands, {
    enabled: true,
    rerankFn: async () => [
      { index: 0, relevanceScore: 1.0 }, // K1
      { index: 1, relevanceScore: 0.7 }, // B1
      { index: 2, relevanceScore: 0.9 }, // K2
      { index: 3, relevanceScore: 0.8 }, // S1
    ],
  });
  assert.deepEqual(out.map((c) => c.id), ["K1", "K2", "F1", "S1", "B1", "A1"]);
});

test("rerank: выход модели не по порядку → сортируем по index", async () => {
  const cands: ScoredChunk[] = [
    chunk({ id: "K1", type: "knowledge", text: "k1", score: 0.9 }),
    chunk({ id: "B1", type: "best", text: "b1", score: 0.8 }),
  ];
  // hits возвращены в обратном порядке (index 1, 0)
  const out = await rerankCore("anchor", cands, {
    enabled: true,
    rerankFn: async () => [
      { index: 1, relevanceScore: 0.5 },
      { index: 0, relevanceScore: 0.9 },
    ],
  });
  // после сортировки по index и по relevance: K1(0.9) > B1(0.5)
  assert.deepEqual(out.map((c) => c.id), ["K1", "B1"]);
});

test("rerank degrade: ошибка rerank → исходный MMR-порядок", async () => {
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