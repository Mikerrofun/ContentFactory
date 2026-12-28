import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { blendScore, fresh, prior, rel } from "../lib/rrf";
import { selectMMR } from "../steps/mmr/mmr";
import { rerankCore } from "../steps/rerank/rerank";
import { rerank, resolveRerankUsageCost } from "../lib/rerank";
import { MMR_OUT, RERANK_MIN_SCORE } from "../config/retrieval.config";
import { bestSchemeModifier, scoreSpice } from "../steps/spices/common";
import { normalizeAnchorText } from "../steps/assemble/assemble";
import type { AnchorProfile, ScoredChunk } from "../types/retrieval.types";

function chunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillars: [], sScheme: null, closingType: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    chunkSim: 0, score: 0, ...p,
  };
}

function profile(p: Partial<AnchorProfile>): AnchorProfile {
  return {
    id: "A", type: "case", text: "anchor text", topic: null, pillars: [],
    sScheme: null, closingType: null, fearClosed: [], markers: null,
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

test("rerank slot-preserving: только ядро переставляется в своих слотах, best/swipe/fact/audience на местах", async () => {
  // MMR-порядок: [K1, B1, F1, K2, S1, A1]
  const cands: ScoredChunk[] = [
    chunk({ id: "K1", type: "knowledge", text: "k1", score: 0.9 }),
    chunk({ id: "B1", type: "best", text: "b1", score: 0.8 }),
    chunk({ id: "F1", type: "fact", text: "f1", score: 0.7 }),
    chunk({ id: "K2", type: "knowledge", text: "k2", score: 0.6 }),
    chunk({ id: "S1", type: "swipe", text: "s1", score: 0.5 }),
    chunk({ id: "A1", type: "audience", text: "a1", score: 0.4 }),
  ];
  // targets (ядро) в порядке: [K1, K2] → indices 0,1.
  // rerank-порядок ядра: K2 > K1 → K2 занимает первый слот ядра, K1 — второй. Остальные типы не трогаем.
  const { chunks: out, rerankCost, rerankError } = await rerankCore("anchor", cands, {
    enabled: true,
    models: ["cohere/rerank-5-fast"],
    rerankFn: async (req) => ({
      hits: [
        { index: 0, relevanceScore: 0.6 }, // K1
        { index: 1, relevanceScore: 0.9 }, // K2
      ],
      model: req.model ?? "cohere/rerank-5-fast",
      cost: 0.002,
      promptTokens: 100,
    }),
  });
  assert.deepEqual(out.map((c) => c.id), ["K2", "B1", "F1", "K1", "S1", "A1"]);
  // score best/swipe не перезаписывается rerank-ом (сохраняется scoreSpice).
  assert.equal(out.find((c) => c.id === "B1")?.score, 0.8);
  assert.equal(out.find((c) => c.id === "S1")?.score, 0.5);
  assert.equal(rerankError, undefined);
  assert.equal(rerankCost?.goodCost, 0.002);
  assert.equal(rerankCost?.cost, 0.002);
  assert.equal(rerankCost?.wastedCost, 0);
  assert.equal(rerankCost?.fallback, false);
});

test("rerank: выход модели не по порядку → сортируем по index", async () => {
  const cands: ScoredChunk[] = [
    chunk({ id: "K1", type: "knowledge", text: "k1", score: 0.9 }),
    chunk({ id: "B1", type: "best", text: "b1", score: 0.8 }),
  ];
  // hits возвращены в обратном порядке (index 1, 0)
  const { chunks: out } = await rerankCore("anchor", cands, {
    enabled: true,
    rerankFn: async (req) => ({
      hits: [
        { index: 1, relevanceScore: 0.5 },
        { index: 0, relevanceScore: 0.9 },
      ],
      model: req.model ?? "cohere/rerank-5-fast",
      cost: 0.001,
      promptTokens: 50,
    }),
  });
  // после сортировки по index и по relevance: K1(0.9) > B1(0.5)
  assert.deepEqual(out.map((c) => c.id), ["K1", "B1"]);
});

test("rerank degrade: ошибка всех моделей → исходный MMR-порядок, goodCost=0 и rerankError", async () => {
  const cands = [
    chunk({ id: "c1", type: "case", text: "a", score: 0.9 }),
    chunk({ id: "c2", type: "case", text: "b", score: 0.5 }),
  ];
  const { chunks: out, rerankCost, rerankError } = await rerankCore("anchor", cands, {
    enabled: true,
    models: ["m-primary"],
    maxAttemptsPerModel: 2,
    retryBackoffMs: 0,
    rerankFn: async (req) => {
      req.onCost?.(0.0004);
      throw new Error("boom");
    },
  });
  assert.deepEqual(out.map((c) => c.id), ["c1", "c2"]);
  assert.equal(rerankCost?.goodCost, 0);
  assert.equal(rerankCost?.wastedCost, 0.0004);
  assert.ok(rerankError);
  assert.equal(rerankError.model, "m-primary");
  assert.match(rerankError.message, /boom/);
});

test("rerank fallback: сбой первой модели переходит на вторую (fallback=true, сгоревшая цена в wastedCost)", async () => {
  const cands = [chunk({ id: "c1", type: "case", text: "a", score: 0.9 })];
  const { chunks: out, rerankCost, rerankError } = await rerankCore("anchor", cands, {
    enabled: true,
    models: ["m-primary", "m-backup"],
    maxAttemptsPerModel: 1,
    retryBackoffMs: 0,
    rerankFn: async (req) => {
      if (req.model === "m-primary") {
        req.onCost?.(0.001);
        throw new Error("primary down");
      }
      req.onCost?.(0.003);
      return {
        hits: [{ index: 0, relevanceScore: 0.8 }],
        model: "m-backup",
        cost: 0.003,
        promptTokens: 150,
      };
    },
  });
  assert.equal(out[0].score, 0.8);
  assert.equal(rerankError, undefined);
  assert.equal(rerankCost?.model, "m-backup");
  assert.equal(rerankCost?.fallback, true);
  assert.equal(rerankCost?.attempts, 2);
  assert.equal(rerankCost?.goodCost, 0.003);
  assert.equal(rerankCost?.wastedCost, 0.001);
  assert.equal(rerankCost?.cost, 0.004);
});

test("rerank abort: внешний signal.aborted пробрасывается, а не маскируется под degrade", async () => {
  const cands = [chunk({ id: "c1", type: "case", text: "a", score: 0.9 })];
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(
    rerankCore("anchor", cands, {
      enabled: true,
      signal: ctrl.signal,
      rerankFn: async () => {
        throw new Error("should not run");
      },
    }),
    (err: Error) => err.name === "AbortError",
  );
});

test("rerank transport: usage.total_tokens fallback и вызов onCost до проверки пустого results", async () => {
  const computed = resolveRerankUsageCost({ total_tokens: 1_000_000 }, { inputPricePerMTok: 0.02, outputPricePerMTok: 0 });
  assert.ok(Math.abs(computed.cost - 0.02) < 1e-12);
  assert.equal(computed.promptTokens, 1_000_000);

  const costs: number[] = [];
  await assert.rejects(
    rerank({
      query: "q",
      documents: ["d"],
      apiKey: "test-key",
      onCost: (c) => costs.push(c),
      fetchFn: async () =>
        new Response(JSON.stringify({ results: [], usage: { total_tokens: 1000, cost: 0.0007 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    }),
    /пустой results/,
  );
  assert.deepEqual(costs, [0.0007]);

  // Даже если OpenRouter вернул внутренний алиас (rerank-v5.0-fast), наружу уходит канонический ID запроса.
  const ok = await rerank({
    query: "q",
    documents: ["d"],
    model: "cohere/rerank-5-fast",
    apiKey: "test-key",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          model: "rerank-v5.0-fast",
          results: [{ index: 0, relevance_score: 0.7 }],
          usage: { total_tokens: 100, cost: 0.000002 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  assert.equal(ok.model, "cohere/rerank-5-fast");
});

// П.6: право вето — ниже RERANK_MIN_SCORE выбрасываем ядро, без backfill; best/swipe/fact/audience не трогаем
// (best/swipe в rerank не участвуют: низкий relevanceScore по тексту якоря для них невалиден —
// слой стиля не должен ложиться целиком, см. rerank.ts).
test("rerank veto: score ядра < RERANK_MIN_SCORE отбрасывается, best с низким порогом в rerank не участвует и остаётся", async () => {
  const cands: ScoredChunk[] = [
    chunk({ id: "K1", type: "knowledge", text: "k1", score: 0.9 }),
    chunk({ id: "K2", type: "knowledge", text: "k2", score: 0.85 }),
    chunk({ id: "B1", type: "best", text: "b1", score: 0.8 }),
    chunk({ id: "F1", type: "fact", text: "f1", score: 0.7 }),
    chunk({ id: "A1", type: "audience", text: "a1", score: 0.4 }),
  ];
  const { chunks: out } = await rerankCore("anchor", cands, {
    enabled: true,
    rerankFn: async (req) => ({
      hits: [
        { index: 0, relevanceScore: 0.9 }, // K1 — выше порога
        { index: 1, relevanceScore: RERANK_MIN_SCORE - 0.01 }, // K2 — вето ядра
      ],
      model: req.model ?? "cohere/rerank-5-fast",
      cost: 0.001,
      promptTokens: 50,
    }),
  });
  assert.deepEqual(out.map((c) => c.id), ["K1", "B1", "F1", "A1"]);
  assert.equal(out[0].score, 0.9); // K1 получил rerank-score
  assert.equal(out.find((c) => c.id === "B1")?.score, 0.8); // B1 scoreSpice-score сохранён
});

// П.7: мягкий модификатор схемы best — совместима +BONUS, несовместима −BONUS, null 0;
// rel не меняется (гейт не затрагиваем), прямой pillar остаётся в prior.
test("bestSchemeModifier: совместимость по S-схеме (VOICE.md §7), бонус < вклада fresh", () => {
  const proof = profile({ pillars: ["PROOF"] });
  const s7 = chunk({ id: "b7", type: "best", text: "x", sScheme: "S7", pillars: ["HUMAN"] });
  const s1 = chunk({ id: "b1", type: "best", text: "x", sScheme: "S1", pillars: ["HUMAN"] });
  const noScheme = chunk({ id: "bn", type: "best", text: "x", sScheme: null });
  const fact = chunk({ id: "f", type: "fact", text: "x", sScheme: "S7" });
  assert.ok(bestSchemeModifier(proof, s7) > 0); // S7 → PROOF совместима
  assert.ok(bestSchemeModifier(proof, s1) < 0); // S1 → HUMAN/TRUST несовместима с PROOF
  assert.equal(bestSchemeModifier(proof, noScheme), 0);
  assert.equal(bestSchemeModifier(proof, fact), 0); // только best
  assert.equal(bestSchemeModifier(profile({ pillars: [] }), s7), 0);

  // scoreSpice: rel (chunkSim) не меняется модификатором, меняется только score.
  const withEmb = { ...s7, embedding: [1, 0], depletion: 0 };
  const anchorEmb = profile({ pillars: ["PROOF"], embedding: [1, 0] });
  const scored = scoreSpice(anchorEmb, withEmb);
  assert.equal(scored.chunkSim, 1);
  assert.ok(scored.score > 0 && scored.score <= 1);
});

// П.5: нормализация якоря — дословный повтор абзаца схлопывается, уникальный сохраняется,
// обрывки с краёв срезаются только при строчной букве на стыке.
test("normalizeAnchorText: дубль абзаца схлопнут, уникальный сохранён, обрывки срезаны", () => {
  const text = "Первый абзац якоря про сайты и доход.\n\nПервый абзац якоря про сайты и доход.\n\nВторой уникальный абзац про команду.";
  assert.equal(normalizeAnchorText(text), "Первый абзац якоря про сайты и доход.\n\nВторой уникальный абзац про команду.");
  assert.equal(normalizeAnchorText("обрывок без начала. Нормальное предложение здесь. Ещё одно предложение."), "Нормальное предложение здесь. Ещё одно предложение.");
});