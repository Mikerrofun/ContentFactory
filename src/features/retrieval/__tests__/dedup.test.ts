import { test } from "node:test";
import assert from "node:assert/strict";
import { dedup } from "../steps/dedup/dedup";
import { DEDUP_TAU } from "../config/retrieval.config";
import type { ScoredChunk } from "../types/retrieval.types";

function chunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillars: [], sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    chunkSim: 0, score: 0, ...p,
  };
}

// Векторы: почти одинаковые (cos > τ) и разные.
const v1 = [1, 0, 0];
const v1dup = [1, 0.001, 0]; // cos ≈ 1.0 > τ
const v2 = [0, 1, 0]; // cos(v1,v2)=0

test("канал chunkEmbedding: near-dup (cos > τ) → одна", () => {
  const cands = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text: "b", embedding: v1dup, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "a"); // высший score
});

test("канал chunkEmbedding: разные векторы → обе", () => {
  const cands = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text: "b", embedding: v2, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 2);
});

test("канал factEmbeddings: knowledge↔knowledge near-dup → одна", () => {
  const f1 = [[1, 0, 0]];
  const f1dup = [[1, 0.001, 0]];
  const cands = [
    chunk({ id: "k1", type: "knowledge", text: "k1", embedding: v1, factEmbeddings: f1, score: 0.9 }),
    chunk({ id: "k2", type: "knowledge", text: "k2", embedding: v2, factEmbeddings: f1dup, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "k1");
});

test("audience — вне дедупа (нет вектора)", () => {
  const cands = [
    chunk({ id: "a1", type: "audience", text: "a1", embedding: null, score: 0.9 }),
    chunk({ id: "a2", type: "audience", text: "a2", embedding: null, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 2);
});

test("замена на более сильный при near-dup", () => {
  const cands = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.5 }),
    chunk({ id: "b", type: "knowledge", text: "b", embedding: v1dup, score: 0.9 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "b"); // более сильный вытесняет
});

test("DEDUP_TAU = 0.85", () => {
  assert.equal(DEDUP_TAU, 0.85);
});

test("канал текста: вербатим-абзацы (дословная копия, Jaccard=1) → одна", () => {
  const text = "Роман делает доходные сайты и контент системы на AI инструментах каждый день";
  const cands = [
    chunk({ id: "a", type: "knowledge", text, embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text, embedding: v2, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "a");
});

test("канал текста: разные абзацы → обе", () => {
  const cands = [
    chunk({ id: "a", type: "knowledge", text: "про доходные сайты и контент", embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text: "совсем другой текст про инвестиции", embedding: v2, score: 0.8 }),
  ];
  const out = dedup(cands);
  assert.equal(out.length, 2);
});