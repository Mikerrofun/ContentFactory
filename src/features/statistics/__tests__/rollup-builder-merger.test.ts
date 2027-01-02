import test from "node:test";
import assert from "node:assert/strict";
import { buildStepCostEntry, roundUsd } from "@/shared/lib/costs";
import { createStepError } from "@/shared/lib/step-errors";
import { extractNormalizedIssueCodes } from "../lib/markers";
import { buildDailyRollups } from "../lib/rollup-builder";
import { mergeDetailedRollups, mergeSummaryRollups } from "../lib/rollup-merger";
import type { RawRollupRunInput, StatsDailyRollupRow } from "../types/statistics.types";

function makeGeneratedRun(overrides: Partial<RawRollupRunInput> = {}): RawRollupRunInput {
  return {
    id: "run_gen_1",
    createdAt: new Date("2026-12-26T10:00:00.000Z"),
    source: "dev",
    modelProfile: "base",
    type: "proof",
    status: "generated",
    durationMs: 120_000,
    costs: {
      eval: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "deepseek/r1", attempts: 1, durationMs: 5000 }),
      cleaned: buildStepCostEntry({ totalCost: 0.02, goodCost: 0.015, model: "deepseek/v3", attempts: 2, fallback: true, durationMs: 8000 }),
      drafts: buildStepCostEntry({
        totalCost: 0.09,
        goodCost: 0.08,
        attempts: 3,
        durationMs: 30000,
        slots: {
          "1": buildStepCostEntry({ totalCost: 0.03, goodCost: 0.03, model: "model/draft-a", attempts: 1, durationMs: 10000 }),
          "2": buildStepCostEntry({ totalCost: 0.03, goodCost: 0.02, model: "model/draft-b", attempts: 2, durationMs: 12000 }),
          "3": buildStepCostEntry({ totalCost: 0.03, goodCost: 0.03, model: "model/draft-a", attempts: 1, durationMs: 8000 }),
        },
      }),
      judge: buildStepCostEntry({ totalCost: 0.02, goodCost: 0.02, model: "deepseek/v3", attempts: 2, durationMs: 6000 }),
      regeneration: buildStepCostEntry({ totalCost: 0.03, goodCost: 0.03, model: "claude/sonnet", attempts: 1, durationMs: 15000 }),
      punctuation: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "deepseek/v3", attempts: 1, durationMs: 3000 }),
      title: buildStepCostEntry({ totalCost: 0.005, goodCost: 0.005, model: "deepseek/v3", attempts: 1, durationMs: 2000 }),
    },
    stepErrors: [
      createStepError({
        step: "cleaned",
        code: "guard_rejected",
        message: "guard rejected round 1",
        fatal: false,
        model: "deepseek/v3",
        at: "2026-12-26T10:01:00.000Z",
      }),
    ],
    promptConfigHash: "aabbcc112233",
    bundle: { truncated: false },
    eval: {
      error: false,
      coherence: 3,
      coverage: 2,
      legibility: 3,
      noise: 2,
      composite: 2.5,
    },
    draftJudge: {
      winnerLabel: "2",
      winnerAngleId: "facts",
      winnerInstruction: "Опирайся на проверяемые факты и цифры кейса",
      drafts: [
        { label: "1", temperature: 0.75, angleId: "story", instruction: "История" },
        { label: "2", temperature: 0.9, angleId: "facts", instruction: "Опирайся на проверяемые факты и цифры кейса" },
        { label: "3", temperature: 1.05, angleId: "contrast", instruction: "Контраст" },
      ],
    },
    validation: {
      verdict: "pass",
      durationMs: 25_000,
      costs: {
        analyst: buildStepCostEntry({ totalCost: 0.015, goodCost: 0.015, model: "gemini/flash", attempts: 1, durationMs: 4000 }),
        groundedness: buildStepCostEntry({
          totalCost: 0.02,
          goodCost: 0.02,
          model: "model/check-a + model/check-b",
          attempts: 2,
          durationMs: 6000,
        }),
        compliance: buildStepCostEntry({
          totalCost: 0.01,
          goodCost: 0.01,
          model: "model/check-a + model/check-a",
          attempts: 2,
          durationMs: 4000,
        }),
        synthesizer: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "gemini/pro", attempts: 1, durationMs: 3000 }),
      },
      stepErrors: [
        createStepError({
          step: "groundedness",
          code: "parse_schema_error",
          message: "slot B bad json",
          fatal: false,
          model: "model/check-b",
          at: "2026-12-26T10:02:00.000Z",
        }),
      ],
      checks: [
        {
          checkerId: "groundedness",
          round: 1,
          score: 0.9,
          droppedQuotes: 1,
          issues: [
            { quote: "q1", reason: "r1", severity: "medium", agreedByBoth: true },
            { quote: "q2", reason: "r2", severity: "low", agreedByBoth: false },
          ],
        },
        {
          checkerId: "ai_tells",
          round: 1,
          score: 0.8,
          droppedQuotes: 0,
          issues: [
            { quote: "q3", reason: "М05 «Спор с несуществующим оппонентом»", severity: "medium", agreedByBoth: true },
            { quote: "dropped   quote", reason: "М04 «Постановочный разгон»", severity: "low", agreedByBoth: false },
          ],
        },
        {
          checkerId: "structure",
          round: 1,
          score: 0.85,
          droppedQuotes: 0,
          issues: [
            { quote: "q4", reason: "Маркер С03 «Незакрытая смысловая ветка»", severity: "low", agreedByBoth: true },
          ],
        },
        {
          checkerId: "voice_tone",
          round: 1,
          score: 0.9,
          droppedQuotes: 0,
          issues: [
            { quote: "q5", reason: "Канцелярит без номера маркера", severity: "low", agreedByBoth: false },
          ],
        },
      ],
      summary: {
        round: 1,
        inputCount: 5,
        degraded: false,
        // Синтезатор намеренно убирает номера правил из summary.issues[].reason
        issues: [
          { paragraph: "P1", quote: "q3", checkers: ["ai_tells"], severity: "medium", agreedByBoth: true, sourceIds: ["I1"], reason: "Защита от возражения без оппонента" },
          { paragraph: "P2", quote: "q5", checkers: ["voice_tone"], severity: "low", agreedByBoth: false, sourceIds: ["I2"], reason: "Канцелярит" },
        ],
        dropped: [
          { sourceId: "I3", checkerId: "ai_tells", quote: "  dropped quote ", reason: "Живая реплика автора" },
        ],
      },
    },
    regeneration: {
      status: "done",
      mode: "surgical",
      usedFullBundle: false,
      diff: { antiCountBefore: 4, antiCountAfter: 1, editRatio: 0.18 },
    },
    punctuation: {
      status: "done",
      errorCount: 3,
      score: 0.92,
      durationMs: 1800,
    },
    ...overrides,
  };
}

test("extractNormalizedIssueCodes normalizes Cyrillic/Latin M01..M22 & C01..C08 and falls back to checker:severity", () => {
  assert.deepEqual(
    extractNormalizedIssueCodes("Повтор маркера М5 и M20 плюс с3", "ai_tells", "high"),
    ["M05", "M20", "C03"],
  );
  assert.deepEqual(
    extractNormalizedIssueCodes("Обычное замечание по стилю", "voice_tone", "medium"),
    ["voice_tone:medium"],
  );
  assert.deepEqual(
    extractNormalizedIssueCodes("Статья M99 и пункт C9", "compliance", "low"),
    ["compliance:low"],
  );
});

test("buildDailyRollups extracts M01..M22 & C01..C08 from checks, excludes summary.dropped, and handles summary === null", () => {
  const genRun = makeGeneratedRun();
  const nullSummaryRun = makeGeneratedRun({
    id: "run_null_summary",
    createdAt: new Date("2026-12-26T11:00:00.000Z"),
    validation: {
      verdict: "warn",
      durationMs: 20_000,
      costs: {},
      stepErrors: [],
      checks: [
        {
          checkerId: "ai_tells",
          round: 1,
          score: 0.7,
          droppedQuotes: 0,
          issues: [
            { quote: "q_ns_1", reason: "М04 «Постановочный разгон»", severity: "low", agreedByBoth: false },
          ],
        },
        {
          checkerId: "structure",
          round: 1,
          score: 0.75,
          droppedQuotes: 0,
          issues: [
            { quote: "q_ns_2", reason: "Маркер С02 «Потеря смысловой опоры»", severity: "medium", agreedByBoth: true },
          ],
        },
      ],
      summary: null,
    },
  });

  const [b1] = buildDailyRollups([genRun]);
  // M04 was dropped by synthesizer (with whitespace difference) and must NOT be counted
  assert.equal(b1.qualityJson.topIssues.M04, undefined);
  assert.equal(b1.promptConfigsJson.aabbcc112233.topIssues.M04, undefined);
  // Active markers from checks MUST be extracted
  assert.equal(b1.qualityJson.topIssues.M05, 1);
  assert.equal(b1.qualityJson.topIssues.C03, 1);
  assert.equal(b1.qualityJson.topIssues["voice_tone:low"], 1);
  assert.equal(b1.qualityJson.topIssues["groundedness:medium"], 1);
  assert.equal(b1.qualityJson.topIssues["groundedness:low"], 1);
  assert.equal(b1.promptConfigsJson.aabbcc112233.topIssues.M05, 1);
  assert.equal(b1.promptConfigsJson.aabbcc112233.topIssues.C03, 1);

  // When summary === null, all checks issues are included and synthesizer.runs stays 0
  const [b2] = buildDailyRollups([nullSummaryRun]);
  assert.equal(b2.qualityJson.synthesizer.runs, 0);
  assert.equal(b2.qualityJson.topIssues.M04, 1);
  assert.equal(b2.qualityJson.topIssues.C02, 1);
});

test("buildDailyRollups builds exact cost triples, splits x2 models, separates pipeline/validation errors, and tracks quality", () => {
  const genRun = makeGeneratedRun();
  const failedRun = makeGeneratedRun({
    id: "run_fail_1",
    createdAt: new Date("2026-12-26T14:00:00.000Z"),
    status: "failed",
    durationMs: 240_000,
    costs: {
      eval: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "deepseek/r1", attempts: 1, durationMs: 4000 }),
      drafts: buildStepCostEntry({ totalCost: 0.05, goodCost: 0, model: "model/draft-a", attempts: 3, durationMs: 40000 }),
    },
    stepErrors: [
      createStepError({
        step: "drafts",
        code: "provider_rate_limit",
        message: "HTTP 429",
        fatal: true,
        model: "model/draft-a",
        at: "2026-12-26T14:01:00.000Z",
      }),
    ],
    validation: null,
    regeneration: null,
    punctuation: null,
    draftJudge: null,
  });

  const zombieRun = makeGeneratedRun({
    id: "run_zombie_1",
    createdAt: new Date("2026-12-26T18:00:00.000Z"),
    status: "failed",
    durationMs: 4_200_000,
    costs: {
      eval: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.01, model: "deepseek/r1", attempts: 1, durationMs: 3000 }),
    },
    stepErrors: [
      createStepError({
        step: "timeout",
        code: "timeout_zombie",
        message: "stale sweep",
        fatal: true,
        at: "2026-12-26T19:10:00.000Z",
      }),
    ],
    validation: null,
    regeneration: null,
    punctuation: null,
    draftJudge: null,
  });

  const built = buildDailyRollups([genRun, failedRun, zombieRun]);
  assert.equal(built.length, 1);
  const b = built[0];

  assert.equal(b.totalRuns, 3);
  assert.equal(b.generatedRuns, 1);
  assert.equal(b.failedRuns, 2);
  assert.equal(b.zombieRuns, 1);

  assert.equal(b.totalCost, 0.31);
  assert.equal(b.goodCost, 0.245);
  assert.equal(b.wastedCost, 0.065);
  assert.equal(roundUsd(b.goodCost + b.wastedCost), b.totalCost);
  assert.equal(b.retryWasteCost, 0.015);
  assert.equal(b.failedRunCost, 0.07);
  assert.equal(b.reworkCost, 0.085);

  assert.equal(b.pipelineErrorsJson.total, 3);
  assert.equal(b.pipelineErrorsJson.fatal, 2);
  assert.equal(b.pipelineErrorsJson.nonFatal, 1);
  assert.equal(b.pipelineErrorsJson.byCode.timeout_zombie, 1);
  assert.equal(b.pipelineErrorsJson.byCode.provider_rate_limit, 1);
  assert.equal(b.pipelineErrorsJson.byCode.guard_rejected, 1);

  assert.equal(b.validationErrorsJson.total, 1);
  assert.equal(b.validationErrorsJson.fatal, 0);
  assert.equal(b.validationErrorsJson.nonFatal, 1);
  assert.equal(b.validationErrorsJson.byCode.parse_schema_error, 1);

  assert.equal(b.modelsJson["model/check-a"].cost, 0.02);
  assert.equal(b.modelsJson["model/check-b"].cost, 0.01);
  assert.equal(b.modelsJson["model/check-b"].errorsTotal, 1);

  assert.equal(b.modelsJson["model/draft-b"].calls, 1);
  assert.equal(b.modelsJson["model/draft-b"].cost, 0.03);

  assert.equal(b.qualityJson.checkers.groundedness.agreedByBothCount, 1);
  assert.equal(b.qualityJson.checkers.groundedness.issuesTotal, 2);
  // Старый формат DraftJudge без 3 попарных шагов Round-Robin пропускается.
  assert.equal(b.qualityJson.draftJudge?.totalJudges, 0);
  assert.equal(b.promptConfigsJson.aabbcc112233.runs, 3);
  assert.equal(b.promptConfigsJson.aabbcc112233.sampleRunId, "run_zombie_1");
});

test("mergeDetailedRollups & mergeSummaryRollups compute exact p50/p95, rework split, profile radar, and safe empty state", () => {
  const day1 = buildDailyRollups([
    makeGeneratedRun({ id: "r1", source: "cron", modelProfile: "base", durationMs: 100_000 }),
    makeGeneratedRun({
      id: "r2",
      source: "dev",
      modelProfile: "gemini",
      durationMs: 200_000,
      createdAt: new Date("2026-12-26T12:00:00.000Z"),
      draftJudge: {
        winnerLabel: "1",
        winnerAngleId: "facts",
        winnerInstruction: "Опирайся на проверяемые факты и цифры кейса",
        drafts: [
          { label: "1", temperature: 0.75, angleId: "facts", instruction: "Опирайся на проверяемые факты и цифры кейса" },
          { label: "2", temperature: 0.9, angleId: "story", instruction: "История" },
        ],
      },
    }),
  ]);
  const day2 = buildDailyRollups([
    makeGeneratedRun({ id: "r3", source: "cron", modelProfile: "base", durationMs: 300_000, createdAt: new Date("2026-12-27T10:00:00.000Z") }),
    makeGeneratedRun({
      id: "r4",
      source: "cron",
      modelProfile: "base",
      status: "failed",
      durationMs: 400_000,
      createdAt: new Date("2026-12-27T11:00:00.000Z"),
      validation: null,
      draftJudge: null,
    }),
  ]);

  const rows: StatsDailyRollupRow[] = [...day1, ...day2];

  const detailed = mergeDetailedRollups(rows, "7d");
  assert.equal(detailed.economics.totalRuns, 4);
  assert.equal(detailed.economics.generatedRuns, 3);
  assert.equal(detailed.economics.failedRuns, 1);
  assert.equal(detailed.economics.successRatePct, 75);
  assert.equal(detailed.economics.durationMs.p50, 200_000);
  assert.equal(detailed.economics.durationMs.p95, 400_000);
  assert.equal(
    roundUsd(detailed.economics.validationCost + detailed.economics.regenerationCost),
    detailed.economics.reworkCost,
  );
  assert.equal(
    roundUsd(
      detailed.economics.goodOnGeneratedCost +
        detailed.economics.retryWasteCost +
        detailed.economics.failedRunCost,
    ),
    detailed.economics.totalCost,
  );
  assert.ok(detailed.modelRadar.byProfile.base.length > 0);
  assert.ok(detailed.modelRadar.byProfile.gemini.length > 0);
  assert.equal(detailed.quality.draftJudgeStats.all.totalJudges, 0);
  assert.deepEqual(detailed.quality.draftJudgeStats.availableProfiles, []);

  const summary = mergeSummaryRollups(rows, "7d");
  assert.equal(summary.totalRuns, 4);
  const cronContour = summary.contours.find((c) => c.source === "cron")!;
  const devContour = summary.contours.find((c) => c.source === "dev")!;
  assert.equal(cronContour.runs, 3);
  assert.equal(devContour.runs, 1);
  assert.ok(Math.abs(cronContour.budgetSharePct + devContour.budgetSharePct - 100) <= 0.2);

  const emptyDetailed = mergeDetailedRollups([], "7d");
  const serialized = JSON.stringify(emptyDetailed);
  assert.ok(!serialized.includes("NaN"));
  assert.ok(!serialized.includes("Infinity"));
  assert.equal(emptyDetailed.economics.totalRuns, 0);
  assert.equal(emptyDetailed.economics.avgSuccessCost, null);
});

test("buildDailyRollups учитывает eval.slots (rerank + judge) раздельно в modelsJson без искажения сумм", () => {
  const evalRerank = buildStepCostEntry({
    totalCost: 0.004,
    goodCost: 0.003,
    model: "cohere/rerank-5-fast",
    attempts: 2,
    fallback: false,
    durationMs: 400,
  });
  const evalJudge = buildStepCostEntry({
    totalCost: 0.01,
    goodCost: 0.01,
    model: "deepseek/r1",
    attempts: 1,
    fallback: false,
    durationMs: 5000,
  });
  const run = makeGeneratedRun({
    costs: {
      eval: buildStepCostEntry({
        totalCost: 0.014,
        goodCost: 0.013,
        model: "deepseek/r1",
        attempts: 3,
        durationMs: 5400,
        slots: { rerank: evalRerank, judge: evalJudge },
      }),
    },
    validation: null,
  });

  const [bucket] = buildDailyRollups([run]);
  assert.equal(bucket.totalCost, 0.014);
  assert.equal(bucket.goodCost, 0.013);
  assert.equal(bucket.wastedCost, 0.001);
  assert.equal(bucket.modelsJson["cohere/rerank-5-fast"]?.cost, 0.004);
  assert.equal(bucket.modelsJson["cohere/rerank-5-fast"]?.goodCost, 0.003);
  assert.equal(bucket.modelsJson["cohere/rerank-5-fast"]?.wastedCost, 0.001);
  assert.equal(bucket.modelsJson["cohere/rerank-5-fast"]?.calls, 1);
  assert.equal(bucket.modelsJson["deepseek/r1"]?.cost, 0.01);
  assert.equal(bucket.modelsJson["deepseek/r1"]?.calls, 1);
});

test("buildDailyRollups & mergeDetailedRollups: Round-Robin баллы 2/1/0 и Кондорсе 2/1/1, angle×t, профили, thirdLabel, validation Pass%", () => {
  const runNoCycle = makeGeneratedRun({
    id: "dj_no_cycle",
    modelProfile: "claudehub",
    validation: {
      verdict: "pass",
      durationMs: 20_000,
      costs: {},
      stepErrors: [],
      checks: [],
      summary: null,
    },
    draftJudge: {
      winnerLabel: "1",
      winnerAngleId: "facts",
      winnerInstruction: "Факты",
      drafts: [
        { label: "1", temperature: 0.7, angleId: "facts", instruction: "Факты", model: "claude-opus-5", textLen: 1200 },
        { label: "2", temperature: 0.85, angleId: "story", instruction: "История", model: "gpt-6-astra", textLen: 900 },
        { label: "3", temperature: 1.0, angleId: "contrast", instruction: "Контраст", model: "claude-sonnet-5-5", textLen: 1000 },
      ],
      steps: [
        { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1" }, // longer, left
        { step: 2, leftLabel: "3", rightLabel: "1", thirdLabel: null, winnerLabel: "1" }, // longer, right
        { step: 3, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2" }, // shorter, left
      ],
    },
  });

  const runCycle = makeGeneratedRun({
    id: "dj_cycle",
    modelProfile: "claudehub",
    createdAt: new Date("2026-12-27T10:00:00.000Z"),
    validation: {
      verdict: "warn",
      durationMs: 20_000,
      costs: {},
      stepErrors: [],
      checks: [],
      summary: null,
    },
    draftJudge: {
      winnerLabel: "3",
      winnerAngleId: "contrast",
      winnerInstruction: "Контраст",
      drafts: [
        { label: "1", temperature: 0.7, angleId: "facts", instruction: "Факты", model: "claude-opus-5", textLen: 800 },
        { label: "2", temperature: 0.85, angleId: "story", instruction: "История", model: "gpt-6-astra", textLen: 1000 },
        { label: "3", temperature: 1.0, angleId: "contrast", instruction: "Контраст", model: "claude-sonnet-5-5", textLen: 1100 },
      ],
      steps: [
        { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1" }, // shorter, left
        { step: 2, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2" }, // shorter, left
        { step: 3, leftLabel: "3", rightLabel: "1", thirdLabel: null, winnerLabel: "3" }, // longer, left
        { step: 4, leftLabel: "2", rightLabel: "1", thirdLabel: "3", winnerLabel: "3" }, // tie-breaker, pos #3 won
      ],
    },
  });

  const runBaseRR = makeGeneratedRun({
    id: "dj_base_rr",
    modelProfile: "base",
    createdAt: new Date("2026-12-27T11:00:00.000Z"),
    validation: {
      verdict: "fail",
      durationMs: 20_000,
      costs: {},
      stepErrors: [],
      checks: [],
      summary: null,
    },
    draftJudge: {
      winnerLabel: "2",
      winnerAngleId: "facts",
      winnerInstruction: "Факты",
      drafts: [
        { label: "1", temperature: 0.7, angleId: "story", instruction: "История", model: "deepseek/v4.1", textLen: 900 },
        { label: "2", temperature: 0.85, angleId: "facts", instruction: "Факты", model: "deepseek/v4.1", textLen: 1000 },
        { label: "3", temperature: 1.0, angleId: "contrast", instruction: "Контраст", model: "deepseek/v4.1", textLen: 950 },
      ],
      steps: [
        { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "2" },
        { step: 2, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2" },
        { step: 3, leftLabel: "1", rightLabel: "3", thirdLabel: null, winnerLabel: "1" },
      ],
    },
  });

  // Старый 2-шаговый прогон должен полностью игнорироваться и не искажать cycleRatePct и баллы.
  const runLegacy2Steps = makeGeneratedRun({
    id: "dj_legacy_2steps",
    modelProfile: "claudehub",
    createdAt: new Date("2026-12-27T12:00:00.000Z"),
    draftJudge: {
      winnerLabel: "1",
      winnerAngleId: "facts",
      winnerInstruction: "Факты",
      drafts: [
        { label: "1", temperature: 0.75, angleId: "facts", model: "claude-opus-5", textLen: 900 },
        { label: "2", temperature: 0.9, angleId: "story", model: "gpt-6-astra", textLen: 900 },
        { label: "3", temperature: 1.05, angleId: "contrast", model: "claude-opus-5", textLen: 900 },
      ],
      steps: [
        { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1" },
        { step: 2, leftLabel: "1", rightLabel: "3", thirdLabel: null, winnerLabel: "1" },
      ],
    },
  });

  const rows = buildDailyRollups([runNoCycle, runCycle, runBaseRR, runLegacy2Steps]);
  const detailed = mergeDetailedRollups(rows, "7d");
  const dj = detailed.quality.draftJudgeStats;

  assert.deepEqual(dj.availableProfiles, ["base", "claudehub"]);
  assert.equal(dj.all.totalJudges, 3);
  assert.equal(dj.byProfile.base.totalJudges, 1);

  const ch = dj.byProfile.claudehub;
  assert.equal(ch.totalJudges, 2);
  assert.equal(ch.tiebreakerCount, 1);
  assert.equal(ch.cycleRatePct, 50);
  assert.equal(ch.pairwiseMatches, 6);
  assert.equal(ch.bias.leftWins, 5);
  assert.equal(ch.bias.rightWins, 1);
  assert.equal(ch.bias.longerWins, 3);
  assert.equal(ch.bias.shorterWins, 3);
  assert.equal(ch.bias.tiebreakerPos1Wins, 0);
  assert.equal(ch.bias.tiebreakerPos2Wins, 0);
  assert.equal(ch.bias.tiebreakerPos3Wins, 1);
  assert.equal(ch.bias.tiebreakerPosTotal, 1);

  // facts в claudehub: 1-е место (2 б., pass) + цикл не-победитель (1 б.) → 3 балла за 2 участия, avg = 1.5
  const factsStat = ch.byAngle.find((a) => a.key === "facts")!;
  assert.equal(factsStat.wins, 3);
  assert.equal(factsStat.matches, 4);
  assert.equal(factsStat.winRatePct, 75);
  assert.equal(factsStat.points, 3);
  assert.equal(factsStat.appearances, 2);
  assert.equal(factsStat.avgPoints, 1.5);
  assert.equal(factsStat.first, 1);
  assert.equal(factsStat.second, 1);
  assert.equal(factsStat.third, 0);
  assert.equal(factsStat.zeroPct, 0);
  assert.equal(factsStat.lowSample, true);
  assert.equal(factsStat.instruction, "Факты");
  assert.deepEqual(factsStat.validation, { pass: 1, warn: 0, fail: 0, total: 1, passPct: 100 });

  // contrast в claudehub: 3-е место (0 б.) + цикл победитель (1+1 = 2 б., warn) → 2 балла за 2 участия, third = 1 (50%)
  const contrastStat = ch.byAngle.find((a) => a.key === "contrast")!;
  assert.equal(contrastStat.points, 2);
  assert.equal(contrastStat.first, 1);
  assert.equal(contrastStat.second, 0);
  assert.equal(contrastStat.third, 1);
  assert.equal(contrastStat.zeroPct, 50);
  assert.deepEqual(contrastStat.validation, { pass: 0, warn: 1, fail: 0, total: 1, passPct: 0 });

  // Связка angle × temperature (facts × 0.7 в claudehub)
  const facts07 = ch.angleByTemperature.find((p) => p.primary === "facts" && p.secondary === "0.7")!;
  assert.equal(facts07.points, 3);
  assert.equal(facts07.appearances, 2);
  assert.equal(facts07.avgPoints, 1.5);
  assert.equal(facts07.wins, 3);
  assert.equal(facts07.matches, 4);
  assert.equal(facts07.winRatePct, 75);

  const h2hContrastFacts = ch.headToHeadAngles.find(
    (h) => h.angleA === "contrast" && h.angleB === "facts",
  )!;
  assert.equal(h2hContrastFacts.winsA, 1);
  assert.equal(h2hContrastFacts.winsB, 1);
  assert.equal(h2hContrastFacts.matches, 2);
  assert.equal(h2hContrastFacts.winRateAPct, 50);

  assert.deepEqual(ch.tiebreaker.byAngle, [{ key: "contrast", wins: 1 }]);
  assert.deepEqual(ch.tiebreaker.byModel, [{ key: "claude-sonnet-5-5", wins: 1 }]);
  assert.deepEqual(ch.tiebreaker.byTemperature, [{ key: "1", wins: 1 }]);

  // Проверка валидации в профиле base (facts выиграл с fail → passPct = 0)
  const baseFacts = dj.byProfile.base.byAngle.find((a) => a.key === "facts")!;
  assert.equal(baseFacts.points, 2);
  assert.deepEqual(baseFacts.validation, { pass: 0, warn: 0, fail: 1, total: 1, passPct: 0 });
});

test("mergeDetailedRollups: байесовское сглаживание не даёт случайному 1/1 обогнать стабильного лидера", () => {
  const makeRR = (id: string, winnerAngle: string, day: number): RawRollupRunInput =>
    makeGeneratedRun({
      id,
      createdAt: new Date(`2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`),
      draftJudge: {
        winnerLabel: "1",
        winnerAngleId: winnerAngle,
        winnerInstruction: winnerAngle,
        drafts: [
          { label: "1", temperature: 0.7, angleId: winnerAngle, model: "m1", textLen: 1000 },
          { label: "2", temperature: 0.85, angleId: "mid", model: "m2", textLen: 1000 },
          { label: "3", temperature: 1.0, angleId: "weak", model: "m3", textLen: 1000 },
        ],
        steps: [
          { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1" },
          { step: 2, leftLabel: "1", rightLabel: "3", thirdLabel: null, winnerLabel: "1" },
          { step: 3, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2" },
        ],
      },
    });

  // "steady": 4 победы подряд (8/4 = 2.00, bayesian = 10/6 = 1.67) + 1 второе место → 9/5 = 1.80, bayesian = 11/7 = 1.57
  // "lucky": 1 победа из 1 (2/1 = 2.00, bayesian = 4/3 = 1.33)
  const steadySecond = makeGeneratedRun({
    id: "r_s5",
    createdAt: new Date("2026-12-25T10:00:00.000Z"),
    draftJudge: {
      winnerLabel: "1",
      winnerAngleId: "other",
      winnerInstruction: "other",
      drafts: [
        { label: "1", temperature: 0.7, angleId: "other", model: "m1", textLen: 1000 },
        { label: "2", temperature: 0.85, angleId: "steady", model: "m2", textLen: 1000 },
        { label: "3", temperature: 1.0, angleId: "weak", model: "m3", textLen: 1000 },
      ],
      steps: [
        { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1" },
        { step: 2, leftLabel: "1", rightLabel: "3", thirdLabel: null, winnerLabel: "1" },
        { step: 3, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2" },
      ],
    },
  });

  const rows = buildDailyRollups([
    makeRR("r_s1", "steady", 20),
    makeRR("r_s2", "steady", 21),
    makeRR("r_s3", "steady", 22),
    makeRR("r_s4", "steady", 23),
    steadySecond,
    makeRR("r_l1", "lucky", 24),
  ]);
  const { byAngle } = mergeDetailedRollups(rows, "30d").quality.draftJudgeStats.all;
  const steadyIdx = byAngle.findIndex((a) => a.key === "steady");
  const luckyIdx = byAngle.findIndex((a) => a.key === "lucky");
  assert.ok(steadyIdx < luckyIdx, `steady (${steadyIdx}) должен быть выше lucky (${luckyIdx})`);
  assert.equal(byAngle[steadyIdx].lowSample, false);
  assert.equal(byAngle[luckyIdx].lowSample, true);
});
