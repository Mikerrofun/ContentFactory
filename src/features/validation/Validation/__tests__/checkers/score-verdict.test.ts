import test from "node:test";
import assert from "node:assert/strict";
import { computeCheckerScore } from "../../steps/checkers/score";
import { computeCheckerVerdict, computeFinalVerdict } from "../../steps/checkers/verdict";
import type { CheckerEntry, CheckerIssue } from "../../steps/checkers/types";
import type { ValidationSummary } from "../../steps/synthesizer/types";

const issue = (severity: CheckerIssue["severity"]): CheckerIssue => ({
  quote: "цитата",
  reason: "причина",
  severity,
});

const mkEntry = (over: Partial<CheckerEntry>): CheckerEntry => ({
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

test("computeCheckerScore: 0 находок -> строго 1.0", () => {
  assert.equal(computeCheckerScore("groundedness", []), 1.0);
  assert.equal(computeCheckerScore("structure", []), 1.0);
});

test("computeCheckerScore: только low -> шаг -0.08, пол 0.50 (1–3 low в pass, 4+ low -> warn)", () => {
  assert.equal(computeCheckerScore("structure", [issue("low")]), 0.92);
  assert.equal(computeCheckerScore("structure", [issue("low"), issue("low")]), 0.84);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 3 }, () => issue("low"))), 0.76);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 4 }, () => issue("low"))), 0.68);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 7 }, () => issue("low"))), 0.5);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 10 }, () => issue("low"))), 0.5);
});

test("computeCheckerScore: medium без high -> [0.35, 0.68] (уже 1 medium < 0.75 -> warn)", () => {
  assert.equal(computeCheckerScore("structure", [issue("medium")]), 0.68);
  assert.equal(computeCheckerScore("structure", [issue("medium"), issue("medium"), issue("medium")]), 0.52);
  assert.equal(computeCheckerScore("structure", Array.from({ length: 7 }, () => issue("medium"))), 0.35);
  assert.equal(computeCheckerScore("structure", [issue("medium"), issue("low")]), 0.66);
});

test("computeCheckerScore: high у hard-чекера -> [0.00, 0.59]; у warn-only -> [0.35, 0.68]", () => {
  assert.equal(computeCheckerScore("groundedness", [issue("high")]), 0.55);
  assert.equal(computeCheckerScore("compliance", [issue("high"), issue("high")]), 0.40);
  assert.equal(computeCheckerScore("compliance", Array.from({ length: 6 }, () => issue("high"))), 0.0);
  // Для warn-only чекера случайный high не опускает score ниже 0.35 (трактуется как medium)
  assert.equal(computeCheckerScore("voice_tone", [issue("high")]), 0.68);
});

test("computeCheckerScore(ai_tells): 1–3 low в pass (-0.08), 4+ low -> warn (пол 0.40), 1 medium = 0.65 (warn), high -> [0, 0.59]", () => {
  assert.equal(computeCheckerScore("ai_tells", [issue("low")]), 0.92);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 3 }, () => issue("low"))), 0.76);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 4 }, () => issue("low"))), 0.68);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 8 }, () => issue("low"))), 0.4);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 12 }, () => issue("low"))), 0.4);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium")]), 0.65);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium"), issue("medium")]), 0.55);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium"), issue("medium"), issue("medium")]), 0.45);
  assert.equal(computeCheckerScore("ai_tells", [issue("medium"), issue("low")]), 0.61);
  assert.equal(computeCheckerScore("ai_tells", Array.from({ length: 8 }, () => issue("medium"))), 0.2);
  assert.equal(computeCheckerScore("ai_tells", [issue("high")]), 0.5);
  assert.equal(computeCheckerScore("ai_tells", [issue("high"), issue("high")]), 0.35);
});

test("computeCheckerVerdict: пороги warn=0.75, fail=0.35 (пол warn-only 0.35 -> warn), hard+high -> fail", () => {
  assert.equal(computeCheckerVerdict(mkEntry({})), "pass");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.75, issues: [] })), "pass");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.74, issues: [] })), "warn");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.92, issues: [issue("low")] })), "pass");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.76, issues: Array.from({ length: 3 }, () => issue("low")) })), "pass");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.68, issues: Array.from({ length: 4 }, () => issue("low")) })), "warn");
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.68, issues: [issue("medium")] })), "warn");
  assert.equal(computeCheckerVerdict(mkEntry({ checkerId: "ai_tells", score: 0.65, issues: [issue("medium")] })), "warn");
  assert.equal(computeCheckerVerdict(mkEntry({ checkerId: "ai_tells", score: 0.68, issues: Array.from({ length: 4 }, () => issue("low")) })), "warn");
  // Пол warn-only чекеров (7 medium -> score ровно 0.35) при строгом < 0.35 остаётся строго "warn"
  const sevenMedium = Array.from({ length: 7 }, () => issue("medium"));
  assert.equal(
    computeCheckerVerdict(mkEntry({ checkerId: "voice_tone", score: computeCheckerScore("voice_tone", sevenMedium), issues: sevenMedium })),
    "warn",
  );
  assert.equal(
    computeCheckerVerdict(mkEntry({ checkerId: "structure", score: computeCheckerScore("structure", sevenMedium), issues: sevenMedium })),
    "warn",
  );
  assert.equal(computeCheckerVerdict(mkEntry({ score: 0.34, issues: [] })), "fail");
  assert.equal(computeCheckerVerdict(mkEntry({ checkerId: "groundedness", score: 0.55, issues: [issue("high")] })), "fail");
  assert.equal(computeCheckerVerdict(mkEntry({ checkerId: "ai_tells", score: 0.5, issues: [issue("high")] })), "fail");
  assert.equal(computeCheckerVerdict(mkEntry({ error: "boom", score: null })), null);
});

test("computeFinalVerdict: пересчитывает вердикт после synthesizer с учётом dropped, новых порогов и стилевых понижений; при degraded откатывается к checks", () => {
  const checks: CheckerEntry[] = [
    mkEntry({
      checkerId: "ai_tells",
      score: 0.55,
      issues: [
        { quote: "цитата 1", paragraph: "P1", reason: "r1", severity: "medium" },
        { quote: "цитата 2", paragraph: "P2", reason: "галлюцинация", severity: "medium" },
      ],
    }),
    mkEntry({ checkerId: "structure", score: 1.0, issues: [] }),
  ];

  // Синтезатор отсеял 1 галлюцинацию и понизил оставшуюся стилевую находку до low -> ai_tells score 0.92 -> pass
  const summaryDowngradedToLow: ValidationSummary = {
    round: 1,
    inputCount: 2,
    issues: [
      {
        paragraph: "P1",
        quote: "цитата 1",
        checkers: ["ai_tells"],
        severity: "low",
        agreedByBoth: false,
        sourceIds: ["I1"],
        reason: "Локальная шероховатость",
      },
    ],
    dropped: [
      {
        sourceId: "I2",
        checkerId: "ai_tells",
        quote: "цитата 2",
        reason: "100% галлюцинация",
      },
    ],
    degraded: false,
    error: null,
    model: "synth",
    cost: 0.001,
    promptVersion: "2",
    attempts: 1,
  };
  assert.equal(computeFinalVerdict(checks, summaryDowngradedToLow), "pass");

  // 4 low по одному чекеру после синтезатора -> score 0.68 (< 0.75) -> warn
  const summaryFourLow: ValidationSummary = {
    ...summaryDowngradedToLow,
    inputCount: 4,
    issues: Array.from({ length: 4 }, (_, idx) => ({
      paragraph: `P${idx + 1}`,
      quote: `цитата ${idx + 1}`,
      checkers: ["structure"],
      severity: "low" as const,
      agreedByBoth: false,
      sourceIds: [`I${idx + 1}`],
      reason: `Локальная шероховатость ${idx + 1}`,
    })),
    dropped: [],
  };
  assert.equal(computeFinalVerdict(checks, summaryFourLow), "warn");

  // Если остался 1 реальный medium -> ai_tells score 0.65 -> warn (попадёт к Редактору)
  const summaryOneMedium: ValidationSummary = {
    ...summaryDowngradedToLow,
    issues: [{ ...summaryDowngradedToLow.issues[0], severity: "medium" }],
  };
  assert.equal(computeFinalVerdict(checks, summaryOneMedium), "warn");

  // При degraded: true откатываемся к сырым checks (где ai_tells score 0.55 -> warn)
  const degradedSummary: ValidationSummary = {
    ...summaryDowngradedToLow,
    degraded: true,
    error: "fallback",
  };
  assert.equal(computeFinalVerdict(checks, degradedSummary), "warn");

  // Стилевое понижение high -> medium у ai_tells переводит fail -> warn (а high -> low переводит в pass)
  const checksAiHigh: CheckerEntry[] = [
    mkEntry({
      checkerId: "ai_tells",
      score: 0.5,
      issues: [{ quote: "цитата 1", paragraph: "P1", reason: "r1", severity: "high" }],
    }),
  ];
  assert.equal(computeFinalVerdict(checksAiHigh, summaryOneMedium), "warn");
  assert.equal(computeFinalVerdict(checksAiHigh, summaryDowngradedToLow), "pass");
});
