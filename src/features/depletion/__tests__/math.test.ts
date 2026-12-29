import test from "node:test";
import assert from "node:assert/strict";
import {
  BODY_HIGH_BONUS,
  BODY_HIGH_TAU_BY_TYPE,
  buildThresholdsSnapshot,
  DEPLETION_PREFILTER_TAU,
  MAX_CHECKER_CANDIDATES,
  W_BODY,
  W_FACT,
} from "@/features/depletion/config/depletion.config";
import {
  buildCaseEntityPassport,
  buildCoreDepletionPlan,
  factVerdictKey,
  scoreCoreFactCandidates,
} from "@/features/depletion/lib/math";
import type { CoreChunkForDepletion, FactUsageLevel } from "@/features/depletion/types/depletion.types";

function unitVecWithSim(sim: number): number[] {
  return [sim, Math.sqrt(Math.max(0, 1 - sim * sim))];
}

function makeCoreChunk(overrides: Partial<CoreChunkForDepletion> = {}): CoreChunkForDepletion {
  return {
    id: "KNOW-0001",
    type: "knowledge",
    role: "anchor",
    facts: ["Факт 1", "Факт 2", "Факт 3", "Факт 4", "Факт 5"],
    factEmbeddings: null,
    chunkEmbedding: null,
    bundleHits: 0,
    depletion: 0,
    entityPassport: null,
    ...overrides,
  };
}

test("buildCaseEntityPassport extracts START/RESULT fields and strips source tails", () => {
  const text = [
    "START (контекст): • кто: из Молдовы; работал системным администратором и 1С-программистом",
    "(страница кейса; интервью 00:00:28--00:03:37) (puzat.ru)",
    "• было: на работе около 450\\$; на сайтах около 100\\$ (страница кейса) (Пузат)",
    "• ограничения: не хватало времени",
    "RESULT (что получил): • цифра/факт: 100 000 руб/мес (по странице кейса). (puzat.ru)",
    "• срок: ~1 год",
  ].join("\n");

  const passport = buildCaseEntityPassport(text, ["Запасной факт"]);
  assert.equal(
    passport,
    "из Молдовы; работал системным администратором и 1С-программистом; было: на работе около 450$; на сайтах около 100$; итог: 100 000 руб/мес",
  );
});

test("buildCaseEntityPassport falls back to facts[0] when START is absent and handles missing RESULT header", () => {
  const textWithoutStart = [
    "GOAL (цель): • масштабировать доход (puzat.ru)",
    "(что получил):",
    "• цифра/факт: 1 700 000 руб/мес (страница кейса) (puzat.ru)",
    "KEY INSIGHT (1--2 вывода): • делегирование",
  ].join("\n");

  const passport = buildCaseEntityPassport(textWithoutStart, [
    "Владелец построил портфель из 20 сайтов.",
  ]);
  assert.equal(
    passport,
    "Владелец построил портфель из 20 сайтов; итог: 1 700 000 руб/мес",
  );

  assert.equal(buildCaseEntityPassport(null, []), null);
});

test("buildCaseEntityPassport truncates long passports to <= 240 chars without splitting words", () => {
  const longWho = Array.from({ length: 40 }, (_, i) => `слово${i + 1}`).join(" ");
  const text = `START (контекст): • кто: ${longWho}\nRESULT (что получил): • цифра/факт: 500 000 руб/мес`;
  const passport = buildCaseEntityPassport(text, []);
  assert.ok(passport !== null);
  assert.ok(passport.length <= 240, `expected <= 240, got ${passport.length}`);
  assert.ok(passport.endsWith("…"));
  // Последнее слово до многоточия не должно быть обрезано посередине.
  const withoutEllipsis = passport.slice(0, -1);
  const lastWord = withoutEllipsis.split(/\s+/).at(-1) ?? "";
  assert.match(lastWord, /^слово\d+$/);
});

test("scoreCoreFactCandidates applies V2 weights (0.75/0.25), prefilterTau (0.50), no_embedding_fallback, entityPassport, and cap 25", () => {
  assert.equal(W_FACT, 0.75);
  assert.equal(W_BODY, 0.25);
  assert.equal(DEPLETION_PREFILTER_TAU, 0.5);
  assert.equal(MAX_CHECKER_CANDIDATES, 25);

  const postVec = [1, 0];
  const postFacts = ["Пост факт 1"];
  const postFactVecs = [[1, 0]];

  const caseChunk = makeCoreChunk({
    id: "CASE_0025",
    type: "case",
    role: "anchor",
    entityPassport: "из Молдовы; итог: 100 000 руб/мес",
    chunkEmbedding: unitVecWithSim(0.8),
    facts: [
      "Погранично проходит префильтр (0.75*0.40 + 0.25*0.80 = 0.50)",
      "Отсекается префильтром (0.75*0.39 + 0.25*0.80 = 0.4925)",
      "Высокий скор (0.75*0.80 + 0.25*0.80 = 0.80)",
    ],
    factEmbeddings: [unitVecWithSim(0.4), unitVecWithSim(0.39), unitVecWithSim(0.8)],
  });

  const knowNoEmb = makeCoreChunk({
    id: "KNOW-0009",
    type: "knowledge",
    role: "donor",
    entityPassport: "не должно попасть для knowledge",
    chunkEmbedding: unitVecWithSim(0.2),
    facts: ["Факт без эмбеддинга обходит префильтр"],
    factEmbeddings: null,
  });

  const res = scoreCoreFactCandidates([caseChunk, knowNoEmb], postVec, postFacts, postFactVecs);
  assert.equal(res.factsChecked, 4);
  assert.equal(res.vectorRejected, 1);
  assert.equal(res.candidates.length, 3);

  // Сортировка по pairScore DESC: 0.80 -> 0.50 -> 0.20 (no_embedding_fallback)
  assert.equal(res.candidates[0].pairId, "P1");
  assert.equal(res.candidates[0].pairScore, 0.8);
  assert.equal(res.candidates[0].chunkType, "case");
  assert.equal(res.candidates[0].entityPassport, "из Молдовы; итог: 100 000 руб/мес");

  assert.equal(res.candidates[1].pairId, "P2");
  assert.equal(res.candidates[1].pairScore, 0.5);
  assert.equal(res.candidates[1].decision, "llm_checked");

  assert.equal(res.candidates[2].pairId, "P3");
  assert.equal(res.candidates[2].chunkId, "KNOW-0009");
  assert.equal(res.candidates[2].chunkType, "knowledge");
  assert.equal(res.candidates[2].entityPassport, null);
  assert.equal(res.candidates[2].decision, "no_embedding_fallback");
  assert.equal(res.candidates[2].factSim, null);

  const rejectedDiag = res.byChunkId.get("CASE_0025")?.facts.find((f) => f.index === 1);
  assert.equal(rejectedDiag?.decision, "vector_reject");
  assert.equal(rejectedDiag?.pairScore, 0.4925);

  // Проверка капа MAX_CHECKER_CANDIDATES = 25 на 30 фактах
  const manyFacts = Array.from({ length: 30 }, (_, i) => `Плотный факт #${i + 1}`);
  const manyVecs = Array.from({ length: 30 }, () => unitVecWithSim(0.9));
  const denseChunk = makeCoreChunk({
    id: "KNOW-DENSE",
    chunkEmbedding: unitVecWithSim(0.9),
    facts: manyFacts,
    factEmbeddings: manyVecs,
  });
  const capRes = scoreCoreFactCandidates([denseChunk], postVec, postFacts, postFactVecs);
  assert.equal(capRes.candidates.length, 25);
  assert.equal(capRes.candidates[24].pairId, "P25");
  const truncated = capRes.byChunkId
    .get("KNOW-DENSE")!
    .facts.filter((f) => f.decision === "truncated_cap");
  assert.equal(truncated.length, 5);
});

test("buildCoreDepletionPlan enforces BODY_HIGH_TAU_BY_TYPE (knowledge 0.78 / case 0.84) and updated high cooldown >= 0.50", () => {
  const now = new Date("2026-12-29T12:00:00.000Z");
  const snapshot = buildThresholdsSnapshot();
  assert.deepEqual(snapshot.bodyHighTauByType, { knowledge: 0.78, case: 0.84 });
  assert.equal(BODY_HIGH_TAU_BY_TYPE.case, 0.84);
  assert.equal(BODY_HIGH_TAU_BY_TYPE.knowledge, 0.78);

  // 1) case donor с bodySim = 0.784 -> bodyBonus = 0 (в V1 был ложный +0.10 на CASE_0026)
  const caseDonorLow = makeCoreChunk({ id: "CASE_0026", type: "case", role: "donor" });
  const planCaseLow = buildCoreDepletionPlan(
    caseDonorLow,
    { bodySim: 0.784, avgFactSim: null, facts: [] },
    new Map(),
    now,
  );
  assert.equal(planCaseLow.factMatches?.bodyBonus, 0);
  assert.equal(planCaseLow.plannedDelta, 0.03);
  assert.equal(planCaseLow.plannedCooldownTier, "none");

  // 2) case anchor с bodySim = 0.85 -> bodyBonus = 0.10
  const caseAnchorHigh = makeCoreChunk({ id: "CASE_0025", type: "case", role: "anchor" });
  const planCaseHigh = buildCoreDepletionPlan(
    caseAnchorHigh,
    { bodySim: 0.85, avgFactSim: null, facts: [] },
    new Map(),
    now,
  );
  assert.equal(planCaseHigh.factMatches?.bodyBonus, BODY_HIGH_BONUS);
  assert.equal(planCaseHigh.plannedDelta, 0.13);

  // 3) knowledge anchor с bodySim = 0.79 -> bodyBonus = 0.10
  const knowHighBody = makeCoreChunk({ id: "KNOW-0004", type: "knowledge", role: "anchor" });
  const planKnowHighBody = buildCoreDepletionPlan(
    knowHighBody,
    { bodySim: 0.79, avgFactSim: null, facts: [] },
    new Map(),
    now,
  );
  assert.equal(planKnowHighBody.factMatches?.bodyBonus, BODY_HIGH_BONUS);

  // 4) knowledge anchor с 2/5 full фактов и без bodyBonus -> plannedDelta = 0.43 -> medium (7d)
  const knowTwoFacts = makeCoreChunk({ id: "KNOW-0005", type: "knowledge", role: "anchor" });
  const scoringTwoFacts = {
    bodySim: 0.7,
    avgFactSim: 0.6,
    facts: [0, 1, 2, 3, 4].map((index) => ({
      index,
      factSim: 0.6,
      pairScore: 0.63,
      bestPostFact: "pf",
      level: "none" as FactUsageLevel,
      decision: "llm_checked" as const,
    })),
  };
  const verdictsTwo = new Map<string, FactUsageLevel>([
    [factVerdictKey("KNOW-0005", 0), "full"],
    [factVerdictKey("KNOW-0005", 1), "full"],
  ]);
  const planMedium = buildCoreDepletionPlan(knowTwoFacts, scoringTwoFacts, verdictsTwo, now);
  assert.equal(planMedium.plannedDelta, 0.43);
  assert.equal(planMedium.plannedCooldownTier, "medium");
  assert.equal(planMedium.plannedCooldownDays, 7);

  // 5) 2/5 full фактов + bodyBonus (0.80 >= 0.78) -> plannedDelta = 0.53 -> high (12d)
  const planHigh = buildCoreDepletionPlan(
    knowTwoFacts,
    { ...scoringTwoFacts, bodySim: 0.8 },
    verdictsTwo,
    now,
  );
  assert.equal(planHigh.plannedDelta, 0.53);
  assert.equal(planHigh.plannedCooldownTier, "high");
  assert.equal(planHigh.plannedCooldownDays, 12);
});
