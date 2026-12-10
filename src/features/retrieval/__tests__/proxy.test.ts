import { test } from "node:test";
import assert from "node:assert/strict";
import { computeProxy } from "../eval/proxy";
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

test("typeCoverage: число различных не-anchor типов", () => {
  const chunks = [
    { type: "anchor" },
    { type: "knowledge" },
    { type: "knowledge" },
    { type: "best" },
    { type: "fact" },
  ];
  const p = computeProxy(chunks);
  assert.equal(p.typeCoverage, 3); // knowledge/best/fact
});

test("nearDupSurvived: пары > DEDUP_TAU в бандле", () => {
  const v1 = [1, 0, 0];
  const v1dup = [1, 0.001, 0];
  const v2 = [0, 1, 0];
  const chunks = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "b", type: "knowledge", text: "b", embedding: v1dup, score: 0.8 }),
    chunk({ id: "c", type: "best", text: "c", embedding: v2, score: 0.7 }),
  ];
  const p = computeProxy(chunks);
  assert.equal(p.nearDupSurvived, 1); // a↔b
});

test("nearDupSurvived: после дедупа ≈ 0", () => {
  const v1 = [1, 0, 0];
  const v2 = [0, 1, 0];
  const chunks = [
    chunk({ id: "a", type: "knowledge", text: "a", embedding: v1, score: 0.9 }),
    chunk({ id: "c", type: "best", text: "c", embedding: v2, score: 0.7 }),
  ];
  const p = computeProxy(chunks);
  assert.equal(p.nearDupSurvived, 0);
});

// П.12: paragraphDupSurvived ловит общий абзац, который embedding-метрика пропускает.
test("paragraphDupSurvived: общий абзац между чанками → 1; разные абзацы → 0", () => {
  const shared = "Общий абзац про покупку сайтов и продажи готовых ресурсов целиком";
  const a = chunk({ id: "a", type: "knowledge", text: `${shared}\n\nУникальный текст первого чанка про другое`, embedding: [1, 0, 0] });
  const b = chunk({ id: "b", type: "knowledge", text: `${shared}\n\nСовершенно иной второй чанк`, embedding: [0, 1, 0] });
  const p = computeProxy([a, b]);
  assert.equal(p.nearDupSurvived, 0); // embedding-дубля нет
  assert.equal(p.paragraphDupSurvived, 1); // но абзац общий

  const c = chunk({ id: "c", type: "knowledge", text: "Другой текст без пересечений вообще", embedding: [0, 0, 1] });
  assert.equal(computeProxy([a, c]).paragraphDupSurvived, 0);
});