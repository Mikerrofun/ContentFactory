import test from "node:test";
import assert from "node:assert/strict";
import { computeCheckerScore } from "../../steps/checkers/score";
import { computeCheckerVerdict } from "../../steps/checkers/verdict";
import type { CheckerEntry, CheckerIssue } from "../../steps/checkers/types";

const issue = (severity: CheckerIssue["severity"]): CheckerIssue => ({
  quote: "цитата",
  reason: "причина",
  severity,
});

test("computeCheckerScore: 0 находок -> строго 1.0", () => {
  assert.equal(computeCheckerScore("groundedness", []), 1.0);
  assert.equal(computeCheckerScore("structure", []), 1.0);
});

test("computeCheckerScore: только low -> [0.75, 0.95]", () => {
  assert.equal(computeCheckerScore("structure", [issue("low")]), 0.95);
  assert.equal(computeCheckerScore("structure", [issue("low"), issue("low")]), 0.90);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 6 }, () => issue("low"))), 0.75);
});

test("computeCheckerScore: medium без high -> [0.35, 0.74] (warn-only чекеры)", () => {
  assert.equal(computeCheckerScore("structure", [issue("medium")]), 0.74);
  assert.equal(computeCheckerScore("structure", [issue("medium"), issue("medium"), issue("medium")]), 0.58);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 7 }, () => issue("medium"))), 0.35);
  assert.equal(computeCheckerScore("structure", [issue("medium"), issue("low")]), 0.72);
});

test("computeCheckerScore: high у hard-чекера -> [0.00, 0.59]; у warn-only -> [0.35, 0.74]", () => {
  assert.equal(computeCheckerScore("groundedness", [issue("high")]), 0.55);
  assert.equal(computeCheckerScore("compliance", [issue("high"), issue("high")]), 0.40);
  assert.equal(computeCheckerScore("compliance", Array.from({ length: 6 }, () => issue("high"))), 0.0);
  // Для warn-only чекера случайный high не опускает score ниже 0.35 (трактуется как medium)
  assert.equal(computeCheckerScore("voice_tone", [issue("high")]), 0.74);
});

test("computeCheckerScore(ai_tells): строгий профиль — low -0.12, medium от 0.65, high -> [0, 0.59]", () => {
  assert.equal(computeCheckerScore("ai_tells", [issue("low")]), 0.88);
  assert.equal(computeCheckerScore("ai_tells", [issue("low"), issue("low"), issue("low")]), 0.64);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 9 }, () => issue("low"))), 0.4);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium")]), 0.65);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium"), issue("medium"), issue("medium")]), 0.45);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium"), issue("low")]), 0.59);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 8 }, () => issue("medium"))), 0.2);
  assert.equal(computeCheckerScore("ai_tells", [issue("high")]), 0.5);
  assert.equal(computeCheckerScore("ai_tells", [issue("high"), issue("high")]), 0.35);
});

test("computeCheckerVerdict: локальный вердикт одного чекера", () => {
  const mk = (over: Partial<CheckerEntry>): CheckerEntry => ({
    checkerId: "structure",
    round: 1,
    score: 1.0,
    issues: [],
    metrics: {},
    model: "m",
    cost: 0,
    promptVersion: "1",
    basePromptVersion: "1",
    attempts: 1,
    droppedQuotes: 0,
    error: null,
    ...over,
  });

  assert.equal(computeCheckerVerdict(mk({})), "pass");
  assert.equal(computeCheckerVerdict(mk({ score: 0.9, issues: [issue("low")] })), "pass");
  assert.equal(computeCheckerVerdict(mk({ score: 0.74, issues: [issue("medium")] })), "warn");
  assert.equal(computeCheckerVerdict(mk({ score: 0.65, issues: [] })), "warn");
  assert.equal(computeCheckerVerdict(mk({ checkerId: "groundedness", score: 0.55, issues: [issue("high")] })), "fail");
  assert.equal(computeCheckerVerdict(mk({ checkerId: "ai_tells", score: 0.5, issues: [issue("high")] })), "fail");
  assert.equal(computeCheckerVerdict(mk({ checkerId: "ai_tells", score: 0.64, issues: [issue("low"), issue("low"), issue("low")] })), "warn");
  assert.equal(computeCheckerVerdict(mk({ error: "boom", score: null })), null);
});
