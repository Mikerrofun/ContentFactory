import { test } from "node:test";
import assert from "node:assert/strict";
import { computeProxy } from "../eval/proxy";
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
    id: "A", type: "knowledge", text: "anchor", topic: null, pillars: [],
    sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
    emotion: null, depletion: 0, embedding: null, factEmbeddings: null, ...p,
  };
}

test("factCoverage: доля anchor.facts, матчится core-чанком (cos > 0.6)", () => {
  const a = profile({ factEmbeddings: [[1, 0, 0], [0, 1, 0]] });
  const core = [
    chunk({ id: "k1", type: "knowledge", text: "k1", factEmbeddings: [[1, 0.01, 0]], score: 0.9 }), // матчит fact 1
    // fact 2 не покрыт
  ];
  const p = computeProxy(a, core, core);
  assert.equal(p.factCoverage, 0.5); // 1 из 2
});

test("factCoverage: нет factEmbeddings у якоря → 1 (тривиально)", () => {
  const a = profile({ factEmbeddings: null });
  const p = computeProxy(a, [], []);
  assert.equal(p.factCoverage, 1);
});

test("typeCoverage: число различных не-anchor типов", () => {
  const a = profile({});
  const chunks = [
    { type: "anchor" },
    { type: "knowledge" },
    { type: "knowledge" },
    { type: "best" },
    { type: "fact" },
  ];
  const p = computeProxy(a, [], chunks);
  assert.equal(p.typeCoverage, 3); // knowledge/best/fact
});

test("nearDupSurvived: пары > DEDUP_TAU в бандле", () => {
  const a = profile({});
  const v1 = [1, 0, 0];
  const v1dup = [1, 0.001, 0];
  const v2 = [0, 1, 0];
  const chunks = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text: "b", embedding: v1dup, score: 0.8 }),
    chunk({ id: "c", type: "best", text: "c", embedding: v2, score: 0.7 }),
  ];
  const p = computeProxy(a, [], chunks);
  assert.equal(p.nearDupSurvived, 1); // a↔b
});

test("nearDupSurvived: после дедупа ≈ 0", () => {
  const a = profile({});
  const v1 = [1, 0, 0];
  const v2 = [0, 1, 0];
  const chunks = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "c", type: "best", text: "c", embedding: v2, score: 0.7 }),
  ];
  const p = computeProxy(a, [], chunks);
  assert.equal(p.nearDupSurvived, 0);
});