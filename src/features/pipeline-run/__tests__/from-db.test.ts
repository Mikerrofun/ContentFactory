// Unit-тесты маппинга прогона из БД в view-модель (кнопка «Загрузить из БД» и /compare).
// Проверяют контракт BeforeLearning: finalTitle/finalBody, stepErrors обоих уровней,
// ошибки валидации, метаданные победителя судьи и шапки загруженной карточки.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runFromDbToCompare, runFromDbToLoaded, type RunFromDb } from "../model/from-db";
import { serializeRunForCompare, type RunFromDbPayload } from "../server/run-from-db";
import { normalizeRegeneration } from "../api/regeneration";
import { STEP_ORDER } from "../config";

function baseRun(overrides: Partial<RunFromDb> = {}): RunFromDb {
  return {
    id: "run-1",
    source: "dev",
    modelProfile: "balanced",
    type: "proof",
    anchorId: "chunk-1",
    topic: "Тема якоря",
    status: "generated",
    finalTitle: "Финальный заголовок",
    finalBody: "Финальный текст поста.",
    error: null,
    stepErrors: null,
    costs: { eval: 0.01, title: 0.002 },
    promptSnapshot: { generation: { "assembler.md": 3 } },
    durationMs: 42_500,
    finishedAt: "2026-12-26T10:00:00.000Z",
    createdAt: "2026-12-26T09:59:00.000Z",
    anchor: { id: "chunk-1", type: "proof", topic: "Тема якоря" },
    bundle: null,
    eval: null,
    post: {
      title: "Заголовок из поста",
      body: "Текст из поста.",
      model: "gpt-x",
      fallback: false,
      status: "generated",
      promptDraft: "G1 промпт",
      prompt: "G2 промпт",
      promptFiles: [{ name: "assembler.md", version: "3" }],
      draftJudge: {
        winnerLabel: "B",
        winnerAngleId: "case-study",
        winnerInstruction: "Показать кейс из практики",
        promptFileVersion: "2",
        drafts: [
          {
            label: "B",
            angleId: "case-study",
            pillars: ["PROOF"],
            text: "драфт B",
            temperature: 0.7,
            model: "gpt-x",
          },
        ],
        steps: [
          {
            step: 1,
            leftLabel: "A",
            rightLabel: "B",
            winnerLabel: "B",
            justification: "B убедительнее",
          },
        ],
      },
    },
    validation: null,
    regeneration: null,
    punctuation: null,
    ...overrides,
  };
}

test("runFromDbToLoaded: finalTitle/finalBody важнее post, метаданные из БД попадают в шапку", () => {
  const run = runFromDbToLoaded(baseRun());
  assert.equal(run.steps.title?.title, "Финальный заголовок");
  assert.equal(run.steps.final?.body, "Финальный текст поста.");
  assert.equal(run.steps.final?.title, "Финальный заголовок");
  assert.equal(run.stepStatus.final, "done");
  assert.equal(run.stepStatus.cleaned, "done");
  assert.deepEqual(run.steps.assembled, { promptFiles: [{ name: "assembler.md", version: "3" }] });

  assert.ok(run.loadedFromDb);
  assert.equal(run.loadedFromDb.source, "dev");
  assert.equal(run.loadedFromDb.modelProfile, "balanced");
  assert.equal(run.loadedFromDb.durationMs, 42_500);
  assert.equal(run.loadedFromDb.finishedAt, "2026-12-26T10:00:00.000Z");
  assert.equal(run.loadedFromDb.promptDraft, "G1 промпт");
  assert.equal(run.loadedFromDb.prompt, "G2 промпт");
  assert.deepEqual(run.loadedFromDb.stepErrors, []);
  assert.equal(run.loadedFromDb.dbStatus, "generated");
});

test("runFromDbToLoaded: без PipelineRun.finalTitle/finalBody шаги title и final остаются pending (без legacy-реконструкции из post)", () => {
  const run = runFromDbToLoaded(baseRun({ finalTitle: null, finalBody: null }));
  assert.equal(run.steps.title, undefined);
  assert.equal(run.steps.final, undefined);
  assert.equal(run.stepStatus.title, "pending");
  assert.equal(run.stepStatus.final, "pending");
});

test("runFromDbToLoaded: судья получает угол и инструкцию победителя", () => {
  const run = runFromDbToLoaded(baseRun());
  assert.equal(run.steps.judge?.winnerAngleId, "case-study");
  assert.equal(run.steps.judge?.winnerInstruction, "Показать кейс из практики");
  assert.equal(run.steps.judge?.promptFileVersion, "2");
  assert.equal(run.steps.drafts?.drafts.length, 1);
  assert.deepEqual(run.steps.drafts?.legend, { PROOF: ["case-study"] });
});

test("runFromDbToLoaded: pipeline stepErrors красят пустой шаг в error и видны в метаданных", () => {
  const run = runFromDbToLoaded(
    baseRun({
      status: "failed",
      error: "Пайплайн упал на регенерации",
      stepErrors: [
        { step: "regeneration", code: "empty_response", message: "Модель вернула пустой ответ", fatal: true, attempts: 2, at: "2026-12-26T10:00:00.000Z" },
        { step: "punctuation", code: "provider_rate_limit", message: "retry после 429", fatal: false, attempts: 1, at: "2026-12-26T09:59:30.000Z" },
      ],
    }),
  );
  assert.equal(run.stepStatus.regeneration, "error");
  // non-fatal ошибка не делает шаг error — он остаётся pending (данных в БД нет).
  assert.equal(run.stepStatus.punctuation, "pending");
  assert.equal(run.loadedFromDb?.stepErrors.length, 2);
  assert.equal(run.loadedFromDb?.stepErrors[0].fatal, true);
  assert.equal(run.loadedFromDb?.stepErrors[0].attempts, 2);
});

test("runFromDbToLoaded: упавшая валидация с error/stepErrors показывает причину", () => {
  const run = runFromDbToLoaded(
    baseRun({
      validation: {
        analysis: [],
        checks: [],
        verdict: null,
        summary: null,
        costs: { analyst: { cost: 0.02, goodCost: 0, wastedCost: 0.02 } },
        error: "Аналитик не вернул паспорт",
        stepErrors: [
          { step: "analyst", code: "parse_schema_error", message: "Аналитик не вернул паспорт", fatal: true, attempts: 3, at: "2026-12-26T09:59:10.000Z" },
        ],
      },
    }),
  );
  assert.equal(run.stepStatus.validation, "error");
  assert.equal(run.steps.validation?.error, "Аналитик не вернул паспорт");
  assert.equal(run.steps.validation?.failed, true);
  assert.equal(run.steps.validation?.subSteps.analyst.status, "error");
  assert.equal(run.steps.validation?.subSteps.analyst.error, "Аналитик не вернул паспорт");
  assert.equal(run.steps.validation?.subSteps.analyst.cost, 0.02);
});

test("runFromDbToLoaded: валидация с результатом и stepErrors остаётся done, если подэтап успешен", () => {
  const run = runFromDbToLoaded(
    baseRun({
      validation: {
        analysis: [],
        checks: [{ checkerId: "structure", score: 0.8, round: 1, issues: [] }],
        verdict: "pass",
        summary: null,
        costs: { structure: { cost: 0.01, goodCost: 0.005, wastedCost: 0.005 } },
        error: null,
        stepErrors: [
          { step: "structure", code: "network_error", message: "временная ошибка сети", fatal: false, attempts: 2, at: "2026-12-26T09:59:20.000Z" },
        ],
      },
    }),
  );
  assert.equal(run.stepStatus.validation, "done");
  assert.equal(run.steps.validation?.failed, false);
  assert.equal(run.steps.validation?.subSteps.structure.status, "done");
  assert.equal(run.steps.validation?.checks.length, 1);
  assert.equal(run.steps.validation?.verdict, "pass");
});

test("runFromDbToLoaded: все шаги STEP_ORDER имеют статус", () => {
  const run = runFromDbToLoaded(baseRun({ status: "pending", finalTitle: null, finalBody: null }));
  for (const stepId of STEP_ORDER) {
    assert.ok(run.stepStatus[stepId], `нет статуса для шага ${stepId}`);
  }
});

test("runFromDbToCompare: ошибки и метаданные судьи маппятся так же", () => {
  const cmp = runFromDbToCompare(
    baseRun({
      status: "failed",
      error: "boom",
      validation: {
        analysis: [],
        checks: [],
        verdict: null,
        summary: null,
        error: "Валидатор упал",
        stepErrors: [{ step: "synthesizer", code: "synthesizer_degraded", message: "Синтезатор упал", fatal: true, at: "2026-12-26T09:59:59.000Z" }],
      },
    }),
  );
  assert.equal(cmp.state.stepStatus.validation, "error");
  assert.equal(cmp.state.steps.validation?.error, "Валидатор упал");
  assert.equal(cmp.state.steps.validation?.subSteps.synthesizer.status, "error");
  assert.equal(cmp.state.steps.judge?.winnerAngleId, "case-study");
  assert.equal(cmp.state.steps.judge?.winnerInstruction, "Показать кейс из практики");
  assert.equal(cmp.state.status, "error");
});

test("normalizeRegeneration: корректно читает fixes и возвращает null для старых записей без поля", () => {
  const withFixes = normalizeRegeneration({
    status: "done",
    mode: "surgical",
    usedFullBundle: true,
    oldText: "старый текст",
    regeneratedText: "новый текст",
    diff: null,
    fixes: [
      { id: "F1", claimId: "C1", paragraph: "P1", severity: "HIGH", action: "REMOVED", note: "убрал выдумку" },
      { id: "F2", paragraph: "P2", severity: "low", action: "invalid_action", note: "пропуск" },
    ],
    bestExampleIds: ["BEST-0003"],
    model: "m",
    promptVersion: "2",
  });
  assert.ok(withFixes);
  assert.equal(withFixes.fixes?.length, 1);
  assert.deepEqual(withFixes.fixes?.[0], {
    id: "F1",
    claimId: "C1",
    paragraph: "P1",
    severity: "high",
    action: "removed",
    note: "убрал выдумку",
  });

  const legacyWithoutFixes = normalizeRegeneration({
    status: "done",
    mode: "surgical",
    usedFullBundle: false,
    oldText: "старый текст",
    regeneratedText: "новый текст",
    diff: null,
    bestExampleIds: [],
    model: "m",
    promptVersion: "1",
  });
  assert.ok(legacyWithoutFixes);
  assert.equal(legacyWithoutFixes.fixes, null);
});

test("runFromDbToLoaded/Compare и serializeRunForCompare: 3 попарных шага и шаг 4 (тай-брейк ×3) с thirdLabel", () => {
  const steps = [
    { step: 3, leftLabel: "2", rightLabel: "3", thirdLabel: null, winnerLabel: "2", justification: "j3" },
    { step: 1, leftLabel: "1", rightLabel: "2", thirdLabel: null, winnerLabel: "1", justification: "j1" },
    { step: 4, leftLabel: "3", rightLabel: "1", thirdLabel: "2", winnerLabel: "2", justification: "j4" },
    { step: 2, leftLabel: "1", rightLabel: "3", thirdLabel: null, winnerLabel: "3", justification: "j2" },
  ];

  const loaded = runFromDbToLoaded(
    baseRun({
      post: {
        ...baseRun().post!,
        draftJudge: {
          ...baseRun().post!.draftJudge!,
          winnerLabel: "2",
          steps,
        },
      },
    }),
  );

  assert.deepEqual(
    loaded.steps.judge?.steps.map((s) => s.step),
    [1, 2, 3, 4],
  );
  assert.equal(loaded.steps.judge?.steps[0].thirdLabel, null);
  assert.equal(loaded.steps.judge?.steps[3].thirdLabel, "2");
  assert.equal(loaded.steps.judge?.steps[3].winnerLabel, "2");

  const payload = baseRun({
    post: {
      ...baseRun().post!,
      draftJudge: {
        ...baseRun().post!.draftJudge!,
        winnerLabel: "2",
        steps: [...steps].sort((a, b) => a.step - b.step),
      },
    },
  }) as unknown as RunFromDbPayload;

  const dump = serializeRunForCompare(payload);
  assert.ok(dump.includes("Шаг 1: 1 vs 2 → победил 1"));
  assert.ok(dump.includes("Шаг 2: 1 vs 3 → победил 3"));
  assert.ok(dump.includes("Шаг 3: 2 vs 3 → победил 2"));
  assert.ok(dump.includes("Шаг 4 (тай-брейк ×3): 3 vs 1 vs 2 → победил 2"));
});
