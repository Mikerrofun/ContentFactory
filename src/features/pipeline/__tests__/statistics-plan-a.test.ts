// Unit-тесты Подэтапа 2A (StatisticsPlanA §5):
// 1) Единый классификатор ошибок (ErrorCode / ERROR_CATALOG / classifyStepError) и строгий step-errors;
// 2) Строгий контракт тройной стоимости (costs.ts) без legacy-адаптеров;
// 3) Детерминированный computePromptConfigHash и проброс в createRun;
// 4) Расчёт cost / goodCost / wastedCost и ErrorCode на реальных сценариях ретраев/откатов по шагам.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyStepError,
  ERROR_CATALOG,
  ERROR_CODES,
  formatErrorMessage,
  isValidErrorCode,
} from "@/shared/lib/error-codes";
import { createStepError, normalizeStepErrors } from "@/shared/lib/step-errors";
import {
  buildStepCostEntry,
  extractEntryCost,
  mergePipelineAndValidationCosts,
  normalizeFlatStepCosts,
  normalizeStepCostEntry,
  normalizeStepCostsMap,
  sumFlatStepCosts,
  sumStepCostBreakdown,
  type StepCostEntry,
} from "@/shared/lib/costs";
import { computePromptConfigHash, type PromptSnapshot } from "@/shared/lib/prompt-cache";
import { ReasoningLoopError } from "@/shared/lib/llm/reasoning-loop";
import { evalChatJSONWithFallback } from "@/features/retrieval/eval/llm";
import { judgeBundle } from "@/features/retrieval/eval/judge";
import { runGeneration } from "@/features/generation/Generation";
import { judgeDrafts } from "@/features/generation/Generation/steps/judge";
import { cleanPrompt } from "@/features/generation/Generation/steps/cleaner";
import { generateTitle } from "@/features/generation/title";
import { runValidation } from "@/features/validation/Validation";
import { runRegeneration } from "@/features/regeneration";
import { runPunctuation } from "@/features/punctuation";
import { runPipeline } from "../index";
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { Draft } from "@/features/generation/Generation/types/generation-flow.types";
import type { PipelineStepError } from "@/shared/lib/step-errors";
import type { CreateRunMeta } from "../lib/pipeline-run";

function makeBundle(): BundleResult {
  return {
    context: "=== НАЧАЛО ЯКОРЯ ===\nФакты: 100 сайтов за 3 года.\n=== КОНЕЦ ЯКОРЯ ===\n\nДополнительный материал: дубль абзаца.",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: {
      id: "A",
      profile: {
        id: "A",
        type: "knowledge",
        text: "Факты: 100 сайтов за 3 года.",
        topic: "сайты",
        pillars: [],
        sScheme: null,
        closingType: null,
        fearClosed: [],
        markers: null,
        emotion: null,
        depletion: 0,
        embedding: null,
        factEmbeddings: null,
      },
    },
    proxy: {
      typeCoverage: 0,
      perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };
}

// ─────────────────────────── 1. error-codes & step-errors ───────────────────────────

test("error-codes: ERROR_CATALOG содержит все 17 кодов и валидируется isValidErrorCode", () => {
  assert.equal(ERROR_CODES.length, 17);
  for (const code of ERROR_CODES) {
    assert.equal(isValidErrorCode(code), true);
    const meta = ERROR_CATALOG[code];
    assert.equal(meta.code, code);
    assert.ok(meta.label.length > 0);
    assert.ok(meta.description.length > 0);
  }
  assert.equal(isValidErrorCode("bogus_code"), false);
  assert.equal(isValidErrorCode(null), false);
  assert.equal(isValidErrorCode(42), false);
});

test("classifyStepError: точная классификация всех категорий ошибок", () => {
  // provider (только с явным HTTP/провайдерным контекстом)
  assert.equal(classifyStepError("OpenRouter 429: rate limit exceeded"), "provider_rate_limit");
  assert.equal(classifyStepError("Gemini status 429"), "provider_rate_limit");
  assert.equal(classifyStepError("OpenRouter 503: service unavailable"), "provider_http_5xx");
  assert.equal(classifyStepError("ClaudeHub error 502"), "provider_http_5xx");
  assert.equal(classifyStepError("HTTP 504 gateway timeout"), "provider_http_5xx");
  assert.equal(classifyStepError("OpenRouter 404: model not found"), "provider_http_5xx");
  assert.equal(
    classifyStepError(new TypeError("fetch failed", { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) })),
    "network_error",
  );
  assert.equal(classifyStepError("OpenRouter: отсутствует тело SSE-стрима"), "network_error");
  // Голые числа 429/500/502/503/504 в сообщениях гвардов НЕ должны триггерить provider_*
  assert.equal(classifyStepError("Number-Lock: в тексте появились новые цифры: [429, 500, 503]"), "guard_rejected");
  assert.equal(classifyStepError("длина текста отклонилась на 45% (было 1000, стало 500)"), "guard_rejected");
  assert.equal(classifyStepError("длина текста отклонилась на 40% (было 800, стало 429)"), "guard_rejected");

  // timeout + приоритет network_error / db_transient над общим timeout
  assert.equal(classifyStepError("OpenRouter stream TTFT timeout (45s)"), "timeout_ttft");
  assert.equal(classifyStepError("OpenRouter stream Idle timeout (30s)"), "timeout_idle");
  assert.equal(classifyStepError("title: превышен дедлайн шага (3 мин)"), "timeout_step");
  assert.equal(classifyStepError(new DOMException("Aborted", "AbortError")), "timeout_step");
  assert.equal(classifyStepError("[drafts] Прервано перезапуском сервера"), "timeout_zombie");
  assert.equal(classifyStepError("[timeout] Прогон прерван (таймаут или рестарт процесса)"), "timeout_zombie");
  assert.equal(classifyStepError("connect timeout while dialing upstream"), "network_error");
  assert.equal(classifyStepError("database timeout P1002"), "db_transient");
  assert.equal(classifyStepError("operation timeout"), "timeout_step");

  // model
  assert.equal(
    classifyStepError(
      new ReasoningLoopError("loop", { period: 10, repeats: 5, reasoningChars: 1000, sample: "abc", phase: "reasoning" }),
    ),
    "reasoning_loop",
  );
  assert.equal(
    classifyStepError(
      new ReasoningLoopError("loop", { period: 10, repeats: 5, reasoningChars: 1000, sample: "abc", phase: "content" }),
    ),
    "content_loop",
  );
  assert.equal(classifyStepError("OpenRouter: ответ обрезан по лимиту токенов (finish_reason=length)"), "output_truncated");
  assert.equal(classifyStepError("OpenRouter: пустой ответ модели (reasoningChunks=5)"), "empty_response");

  // parser_guard
  assert.equal(classifyStepError("JSON паспорта не парсится"), "parse_schema_error");
  assert.equal(classifyStepError("ответ модели не содержит тег <regenerated_post>...</regenerated_post>"), "parse_schema_error");
  assert.equal(classifyStepError("Number-Lock: в тексте появились новые цифры: [999]"), "guard_rejected");
  assert.equal(classifyStepError("Заголовок длиннее 60 символов. Сократи до 60."), "guard_rejected");
  assert.equal(classifyStepError("в реестре claims всего 1 записей на 5 абзацев"), "guard_rejected");
  assert.equal(classifyStepError("synthesizer degraded to code fallback"), "synthesizer_degraded");

  // db
  assert.equal(classifyStepError(Object.assign(new Error("Server closed"), { code: "P1017" })), "db_transient");
  assert.equal(classifyStepError("Connection terminated unexpectedly"), "db_transient");
  assert.equal(classifyStepError(Object.assign(new Error("Unique constraint failed"), { code: "P2002" })), "db_error");

  // other
  assert.equal(classifyStepError("совершенно неизвестная строка ошибки"), "unknown");
});

test("formatErrorMessage и strict normalizeStepErrors", () => {
  const long = "a".repeat(350);
  const formatted = formatErrorMessage(long, 300);
  assert.equal(formatted.length, 300);
  assert.ok(formatted.endsWith("…"));

  const created = createStepError({
    step: "regeneration",
    error: new Error("Number-Lock: в тексте появились новые цифры"),
    fatal: true,
    attempts: 2,
    model: "deepseek",
  });
  assert.equal(created.code, "guard_rejected");
  assert.equal(created.step, "regeneration");
  assert.equal(created.fatal, true);
  assert.equal(created.attempts, 2);

  const normalized = normalizeStepErrors([
    created,
    { subStep: "analyst", attempt: 2, message: "legacy", fatal: true, at: "2026-12-26T00:00:00Z" },
    { step: "analyst", message: "no code", fatal: true, at: "2026-12-26T00:00:00Z" },
    { step: "analyst", code: "bad_code", message: "invalid code", fatal: true, at: "2026-12-26T00:00:00Z" },
  ]);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].code, "guard_rejected");
});

// ─────────────────────────── 2. costs.ts (strict triple cost) ───────────────────────────

test("costs: buildStepCostEntry гарантирует инвариант без float-артефактов и строгий парсер отбрасывает legacy", () => {
  const e = buildStepCostEntry({ totalCost: 0.3, goodCost: 0.1, model: "m", attempts: 2 });
  assert.equal(e.goodCost, 0.1);
  assert.equal(e.wastedCost, 0.2);
  assert.equal(e.cost, 0.3);

  // goodCost > totalCost зажимается до totalCost
  const clamped = buildStepCostEntry({ totalCost: 0.05, goodCost: 0.12 });
  assert.deepEqual(clamped, { cost: 0.05, goodCost: 0.05, wastedCost: 0 });

  // Строгий отказ от плоских чисел и неполных объектов
  assert.equal(normalizeStepCostEntry(0.05), null);
  assert.equal(normalizeStepCostEntry({ cost: 0.05 }), null);
  assert.equal(normalizeStepCostEntry({ cost: 0.05, goodCost: 0.05 }), null);
  assert.equal(extractEntryCost(0.05), null);
  assert.equal(extractEntryCost({ cost: 0.05 }), null);
  assert.equal(extractEntryCost(e), 0.3);

  // sumStepCostBreakdown
  const map = {
    eval: buildStepCostEntry({ totalCost: 0.01, goodCost: 0.004 }),
    title: buildStepCostEntry({ totalCost: 0.02, goodCost: 0.02 }),
    legacyNum: 0.99,
  };
  assert.deepEqual(sumStepCostBreakdown(map), { cost: 0.03, goodCost: 0.024, wastedCost: 0.006 });

  // mergePipelineAndValidationCosts без fallback на PipelineRun.costs.validation
  const merged = mergePipelineAndValidationCosts(
    { eval: map.eval, validation: buildStepCostEntry({ totalCost: 5, goodCost: 5 }) },
    { analyst: buildStepCostEntry({ totalCost: 0.04, goodCost: 0.03 }) },
  );
  assert.deepEqual(merged, { eval: 0.01, validation: 0.04 });
  assert.deepEqual(mergePipelineAndValidationCosts({ eval: map.eval, validation: buildStepCostEntry({ totalCost: 5, goodCost: 5 }) }, null), {
    eval: 0.01,
  });

  // Flat summary helpers для Dev UI
  assert.deepEqual(normalizeFlatStepCosts({ eval: 0.01, validation: 0.04, bad: -1, obj: e }, ["eval", "validation"]), {
    eval: 0.01,
    validation: 0.04,
  });
  assert.equal(sumFlatStepCosts({ eval: 0.01, validation: 0.04 }), 0.05);
});

// ─────────────────────────── 3. computePromptConfigHash ───────────────────────────

test("computePromptConfigHash: детерминированный 12-hex хэш не зависит от порядка ключей и меняется при правке любого из 32 файлов", () => {
  const genA: Record<string, number> = {};
  const genB: Record<string, number> = {};
  for (let i = 1; i <= 23; i += 1) genA[`gen_file_${i}`] = i;
  for (let i = 23; i >= 1; i -= 1) genB[`gen_file_${i}`] = i;

  const valA: Record<string, number> = {};
  const valB: Record<string, number> = {};
  for (let i = 1; i <= 9; i += 1) valA[`val_file_${i}`] = i;
  for (let i = 9; i >= 1; i -= 1) valB[`val_file_${i}`] = i;

  const snapA: PromptSnapshot = { generation: genA, validation: valA };
  const snapB: PromptSnapshot = { generation: genB, validation: valB };

  const hashA = computePromptConfigHash(snapA);
  const hashB = computePromptConfigHash(snapB);
  assert.match(hashA, /^[0-9a-f]{12}$/);
  assert.equal(hashA, hashB);

  // Смена версии любого файла меняет хэш
  const snapChangedGen: PromptSnapshot = {
    generation: { ...genA, gen_file_17: 99 },
    validation: valA,
  };
  const snapChangedVal: PromptSnapshot = {
    generation: genA,
    validation: { ...valA, val_file_5: 99 },
  };
  assert.notEqual(computePromptConfigHash(snapChangedGen), hashA);
  assert.notEqual(computePromptConfigHash(snapChangedVal), hashA);
});

test("runPipeline: передаёт вычисленный promptConfigHash в createRun", async () => {
  const snapshot: PromptSnapshot = {
    generation: { VOICE: 5, Body_Base_Prompt: 2 },
    validation: { Validation_Analyst_Prompt: 6 },
  };
  let created: CreateRunMeta | null = null;
  await assert.rejects(
    runPipeline("PROOF", {
      warmupPromptCache: async () => snapshot,
      pickAnchor: async () => "anc-hash",
      createRun: async (meta) => {
        created = meta;
        return "run-hash";
      },
      retrieve: async () => {
        throw new Error("stop early");
      },
      updateRun: async () => {},
    }),
    /stop early/,
  );
  assert.equal(created!.promptConfigHash, computePromptConfigHash(snapshot));
});

// ─────────────────────────── 4. Triple cost & ErrorCode на шагах ───────────────────────────

test("eval: 1 сгоревшая попытка primary + 1 успешный fallback → goodCost + wastedCost === cost", async () => {
  const outcome = await evalChatJSONWithFallback<{ ok: boolean }>(
    [{ role: "user", content: "eval" }],
    {},
    {
      primary: async () => {
        const err = new Error("OpenRouter 503") as Error & { cost?: number };
        err.cost = 0.005;
        throw err;
      },
      fallback: async () => ({ data: { ok: true }, cost: 0.003 }),
    },
  );
  assert.equal(outcome.fallback, true);
  assert.ok(Math.abs(outcome.cost - 0.008) < 1e-9);
  assert.ok(Math.abs(outcome.goodCost - 0.003) < 1e-9);
  assert.ok(Math.abs(outcome.wastedCost - 0.005) < 1e-9);

  // judgeBundle: попытка 1 дала невалидную схему ($0.004), попытка 2 прошла ($0.002)
  let attempt = 0;
  const judged = await judgeBundle(makeBundle(), null, {
    loadSystemPrompt: async () => "sys",
    primary: async () => {
      attempt += 1;
      if (attempt === 1) return { data: { broken: true }, cost: 0.004 };
      return {
        data: {
          coherence: 3,
          coverage: 3,
          legibility: 3,
          noise: 3,
          reasoning: { coherence: "a", coverage: "b", legibility: "c", noise: "d" },
        },
        cost: 0.002,
      };
    },
  });
  assert.ok(Math.abs(judged.cost - 0.006) < 1e-9);
  assert.ok(Math.abs((judged.goodCost ?? 0) - 0.002) < 1e-9);
  assert.ok(Math.abs((judged.wastedCost ?? 0) - 0.004) < 1e-9);
});

test("Generation: cleaner rollback (goodCost=0 + guard_rejected), drafts с ретраем слота и judge с 2 попарными вызовами", async () => {
  const recorded: Record<string, StepCostEntry> = {};
  const stepErrors: PipelineStepError[] = [];

  const mkDraft = (label: Draft["label"]): Draft => ({
    label,
    text: `Текст драфта ${label}`,
    temperature: 0.8,
    instruction: "inst",
    angleId: `ang-${label}`,
    pillars: ["PROOF"],
    model: "m",
    fallback: false,
  });

  // 1) cleaner откатился (ok=false) → goodCost=0, wastedCost=cost, stepError с code="guard_rejected"
  // 2) drafts: слоты 1/2/3 с точными goodCost/wastedCost
  // 3) judge: 3 попарных шага Round-Robin; один из них имел 1 невалидную попытку ($0.01) + 1 валидную ($0.02),
  //    два других сразу валидные ($0.03 каждая) → goodCost = 0.02 + 0.03 + 0.03 = 0.08, wastedCost = 0.01, cost = 0.09
  let judgeFailedOnce = false;
  const chatJudge: ChatFn = async (messages) => {
    const all = messages.map((m) => m.content).join("\n");
    const labels = [...all.matchAll(/<draft label="(\d)">/g)].map((m) => m[1]);
    const winner = labels.sort()[0] ?? "1";
    if (!judgeFailedOnce) {
      judgeFailedOnce = true;
      return { text: "не json", model: "judge-m", fallback: false, cost: 0.01 };
    }
    if (all.includes("Прошлая попытка невалидна")) {
      return { text: JSON.stringify({ winner, justification: "шаг retry ок" }), model: "judge-m", fallback: false, cost: 0.02 };
    }
    return { text: JSON.stringify({ winner, justification: "шаг ок" }), model: "judge-m", fallback: false, cost: 0.03 };
  };

  await runGeneration(
    {
      pipelineRunId: "run-gen-triple",
      pillar: "PROOF",
      anchorId: "A",
      topic: "сайты",
      description: "сайты",
      bundle: makeBundle(),
      evalContext: {
        metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
        reasoning: { coherence: "ok", coverage: "ok", legibility: "ok", noise: "есть дубль" },
      },
    },
    {
      assemble: async () =>
        `<section id="01" name="bundle">\n=== НАЧАЛО ЯКОРЯ ===\nЯкорь\n=== КОНЕЦ ЯКОРЯ ===\nТело бандла\n</section>\n<section id="09" name="final">\nОк\n</section>`,
      createGeneratedPost: async () => "gp-triple",
      persistPrompts: async () => {},
      saveResult: async () => {},
      chatCleaner: async () => ({ text: "NO_CHANGES", model: "clean-m", fallback: false, cost: 0.005 }),
      cleanPrompt: (id, c, ctx, anchor, assembled) =>
        cleanPrompt(
          id,
          c,
          ctx,
          { assembledPrompt: assembled, loadCleanerPrompt: async () => ({ text: "clean", version: "1" }) },
          anchor,
        ),
      chatTemp: async (_m, _t, slot) => ({
        text: `Драфт ${slot}`,
        model: `draft-m-${slot}`,
        fallback: false,
        cost: slot === "1" ? 0.01 : slot === "2" ? 0.02 : 0.03,
      }),
      generateDrafts: async (_clean, chatTemp) => {
        await chatTemp([{ role: "user", content: "1" }], 0.7, "1");
        await chatTemp([{ role: "user", content: "2" }], 0.85, "2");
        await chatTemp([{ role: "user", content: "3" }], 0.95, "3");
        return [mkDraft("1"), mkDraft("2"), mkDraft("3")];
      },
      chat: chatJudge,
      judge: (drafts, c) =>
        judgeDrafts("gp-triple", drafts, c, {
          loadRules: async () => ({ rules: "rules", version: "1" }),
          loadBasePrompt: async () => "base",
          loadTiebreakerPrompt: async () => "tiebreaker",
          createDraftJudge: async () => "dj-triple",
          saveStep: async () => {},
          setWinner: async () => {},
        }),
      onStepError: (err) => stepErrors.push(err),
      recordCost: async (step, entry) => {
        recorded[step] = entry;
      },
    },
  );

  // cleaner откатился после 3 попыток × $0.005 = $0.015 → всё в wastedCost
  assert.equal(recorded.cleaned.goodCost, 0);
  assert.equal(recorded.cleaned.wastedCost, 0.015);
  assert.equal(recorded.cleaned.cost, 0.015);
  assert.equal(stepErrors.length, 1);
  assert.equal(stepErrors[0].step, "cleaned");
  assert.equal(stepErrors[0].code, "guard_rejected");

  // drafts: родитель = сумма слотов
  assert.equal(recorded.drafts.cost, 0.06);
  assert.equal(recorded.drafts.goodCost, 0.06);
  assert.equal(recorded.drafts.wastedCost, 0);
  assert.equal(recorded.drafts.slots?.["1"]?.goodCost, 0.01);
  assert.equal(recorded.drafts.slots?.["2"]?.goodCost, 0.02);
  assert.equal(recorded.drafts.slots?.["3"]?.goodCost, 0.03);

  // judge: 3 попарных успешных вызова (0.02 + 0.03 + 0.03 = 0.08) в goodCost, битая попытка (0.01) в wastedCost
  assert.equal(recorded.judge.cost, 0.09);
  assert.equal(recorded.judge.goodCost, 0.08);
  assert.equal(recorded.judge.wastedCost, 0.01);
});

test("Generation: при падении шага drafts целиком в catch родитель и все слоты получают goodCost=0, wastedCost=cost", async () => {
  const recorded: Record<string, StepCostEntry> = {};

  await assert.rejects(
    runGeneration(
      {
        pipelineRunId: "run-drafts-fail",
        pillar: "PROOF",
        anchorId: "A",
        topic: "сайты",
        description: "сайты",
        bundle: makeBundle(),
        evalContext: {
          metrics: { coherence: 3, coverage: 3, legibility: 3, noise: 3, composite: 3 },
          reasoning: { coherence: "ok", coverage: "ok", legibility: "ok", noise: "ok" },
        },
      },
      {
        assemble: async () =>
          `<section id="01" name="bundle">\n=== НАЧАЛО ЯКОРЯ ===\nЯкорь\n=== КОНЕЦ ЯКОРЯ ===\nТело\n</section>`,
        createGeneratedPost: async () => "gp-drafts-fail",
        persistPrompts: async () => {},
        saveResult: async () => {},
        cleanPrompt: async () => ({ text: "clean", ok: true, goodCost: 0.002 }),
        chatTemp: async (_m, _t, slot) => {
          if (slot === "2") throw new Error("OpenRouter 503");
          return { text: `Драфт ${slot}`, model: `draft-m-${slot}`, fallback: false, cost: 0.015 };
        },
        generateDrafts: async (_clean, chatTemp) => {
          await chatTemp([{ role: "user", content: "1" }], 0.7, "1");
          await chatTemp([{ role: "user", content: "2" }], 0.85, "2");
          return [];
        },
        recordCost: async (step, entry) => {
          recorded[step] = entry;
        },
      },
    ),
    /OpenRouter 503/,
  );

  assert.ok(recorded.drafts);
  assert.equal(recorded.drafts.cost, 0.015);
  assert.equal(recorded.drafts.goodCost, 0);
  assert.equal(recorded.drafts.wastedCost, 0.015);
  assert.equal(recorded.drafts.slots?.["1"]?.cost, 0.015);
  assert.equal(recorded.drafts.slots?.["1"]?.goodCost, 0);
  assert.equal(recorded.drafts.slots?.["1"]?.wastedCost, 0.015);
});

test("Validation: ретраи аналитика/чекеров, synthesizer degraded (goodCost=0 + synthesizer_degraded) и отсутствие bundleContext (unknown)", async () => {
  const sampleText = "Первый абзац про сайты.\n\nВторой абзац про трафик.";
  const validPassport = {
    summary: "Сводка",
    paragraphs: [
      { index: 1, function: "заход", linkToNeighbor: null },
      { index: 2, function: "пример", linkToNeighbor: "связь" },
    ],
    claims: [
      { id: "C1", type: "fact", text: "Сайты", quote: "Первый абзац про сайты.", paragraphIndex: 0 },
      { id: "C2", type: "fact", text: "Трафик", quote: "Второй абзац про трафик.", paragraphIndex: 1 },
    ],
    numbers: [],
    timeline: [],
    repetitions: [],
    transitions: { openings: ["Первый"], finale: ["Второй"] },
    voiceObservations: [],
    suspicious: [],
  };

  let analystCalls = 0;
  let persistedCosts: Record<string, StepCostEntry> = {};
  let persistedErrors: Array<{ step: string; code: string; fatal: boolean }> = [];

  const out = await runValidation(
    {
      text: sampleText,
      pillar: "PROOF",
      topic: "сайты",
      generatedPostId: "gp-val-2a",
      pipelineRunId: "pr-val-2a",
      bundleContext: "Сайты и трафик из бандла.",
    },
    {
      loadMarkerRules: async () => [],
      loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
      loadSubAgentsBasePrompt: async () => ({ text: "BASE", version: "1" }),
      loadGroundednessPrompt: async () => ({ text: "GROUNDEDNESS", version: "1" }),
      loadCompliancePrompt: async () => ({ text: "COMPLIANCE", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARDRAILS", version: "1" }),
      loadVoiceTonePrompt: async () => ({ text: "VOICE_TONE", version: "1" }),
      loadAiTellsPrompt: async () => ({ text: "AI_TELLS", version: "1" }),
      loadStructurePrompt: async () => ({ text: "STRUCTURE", version: "1" }),
      loadSynthesizerPrompt: async () => ({ text: "SYNTHESIZER", version: "1" }),
      chat: async (messages) => {
        const sys = messages[0]?.content ?? "";
        if (sys === "ANALYST") {
          analystCalls += 1;
          if (analystCalls === 1) {
            return { text: "не json", model: "m-an", fallback: false, cost: 0.003 };
          }
          return { text: JSON.stringify(validPassport), model: "m-an", fallback: false, cost: 0.005 };
        }
        if (sys === "SYNTHESIZER") {
          // Все попытки синтезатора возвращают мусор → degraded=true, goodCost=0, code="synthesizer_degraded"
          return { text: "битый json", model: "m-synth", fallback: false, cost: 0.002 };
        }
        // 2 разных замечания (чтобы пропустить fast-path синтезатора и вызвать LLM)
        if (sys.includes("VOICE_TONE")) {
          return {
            text: JSON.stringify({
              checkerId: "voice_tone",
              issues: [
                { quote: "Первый абзац про сайты.", reason: "тон 1", severity: "low" },
                { quote: "Второй абзац про трафик.", reason: "тон 2", severity: "low" },
              ],
            }),
            model: "m-chk",
            fallback: false,
            cost: 0.001,
          };
        }
        return { text: JSON.stringify({ checkerId: "x", issues: [] }), model: "m-chk", fallback: false, cost: 0.001 };
      },
      persistValidationRun: async (report) => {
        persistedCosts = (report.costs as Record<string, StepCostEntry>) ?? {};
        persistedErrors = (report.stepErrors ?? []).map((e) => ({ step: e.step, code: e.code, fatal: e.fatal }));
        return "vr-2a";
      },
    },
  );

  assert.equal(out.error, null);
  assert.equal(out.summary?.degraded, true);

  // Аналитик: попытка 1 ($0.003) сгорела с parse_schema_error, попытка 2 ($0.005) прошла → good=0.005, wasted=0.003
  assert.equal(persistedCosts.analyst.cost, 0.008);
  assert.equal(persistedCosts.analyst.goodCost, 0.005);
  assert.equal(persistedCosts.analyst.wastedCost, 0.003);
  assert.ok(persistedErrors.some((e) => e.step === "analyst" && e.code === "parse_schema_error" && !e.fatal));

  // Синтезатор деградировал: 3 попытки × $0.002 = $0.006, всё в wastedCost + code="synthesizer_degraded"
  assert.equal(persistedCosts.synthesizer.cost, 0.006);
  assert.equal(persistedCosts.synthesizer.goodCost, 0);
  assert.equal(persistedCosts.synthesizer.wastedCost, 0.006);
  assert.ok(persistedErrors.some((e) => e.step === "synthesizer" && e.code === "synthesizer_degraded" && !e.fatal));

  // Отсутствие bundleContext → groundedness падает с понятной ошибкой
  await assert.rejects(
    runValidation(
      {
        text: sampleText,
        pillar: "PROOF",
        topic: "сайты",
        generatedPostId: "gp-nobundle",
        pipelineRunId: "pr-nobundle",
        bundleContext: null,
      },
      {
        loadMarkerRules: async () => [],
        loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
        chat: async () => ({ text: JSON.stringify(validPassport), model: "m-an", fallback: false, cost: 0.001 }),
        persistValidationRun: async () => "vr-x",
      },
    ),
    /нет bundleContext/,
  );

  // Падение аналитика (timeout_ttft) → goodCost=0, wastedCost=cost, stepError с code="timeout_ttft"
  const analystFail = await runValidation(
    {
      text: sampleText,
      pillar: "PROOF",
      topic: "сайты",
      generatedPostId: "gp-anfail",
      pipelineRunId: "pr-anfail",
      bundleContext: "ctx",
    },
    {
      loadMarkerRules: async () => [],
      loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
      chat: async () => {
        throw new Error("OpenRouter stream TTFT timeout (45s)");
      },
      persistValidationRun: async () => "vr-anfail",
    },
  );
  assert.ok(analystFail.error);
  assert.equal(analystFail.costs?.analyst?.goodCost, 0);
  assert.ok(analystFail.stepErrors?.some((e) => e.step === "analyst" && e.code === "timeout_ttft" && e.fatal));
});

test("Regeneration, Punctuation и Title: точный расчёт goodCost / wastedCost при ретраях и отказах", async () => {
  // 1) Regeneration: попытка 1 без тега ($0.004) + попытка 2 валидная ($0.006)
  let regenTry = 0;
  const regenOk = await runRegeneration(
    {
      pipelineRunId: "pr-reg",
      pillar: "PROOF",
      topic: "сайты",
      oldText: "Исходный текст поста про 10 сайтов.",
      verdict: "warn",
      summary: {
        round: 1,
        inputCount: 1,
        issues: [
          {
            paragraph: "P1",
            quote: "Исходный текст поста про 10 сайтов.",
            checkers: ["voice_tone"],
            severity: "medium",
            agreedByBoth: true,
            sourceIds: ["I1"],
            reason: "поправить тон",
          },
        ],
        dropped: [],
        degraded: false,
        error: null,
        model: null,
        cost: 0,
        promptVersion: null,
        attempts: 0,
      },
      bundleContext: null,
    },
    {
      loadRegenerationPrompt: async () => ({ text: "REGEN", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARD", version: "1" }),
      loadBestExamples: async () => [],
      loadMarkerRules: async () => [],
      persistRegenerationRun: async () => "reg-ok",
      chat: async () => {
        regenTry += 1;
        if (regenTry === 1) return { text: "без xml тега", model: "m-reg", fallback: false, cost: 0.004 };
        return {
          text: '<fixes>[{"id":"F1","paragraph":"P1","severity":"medium","action":"rewritten","note":"поправил тон"}]</fixes>\n<regenerated_post>Обновлённый живой текст поста про 10 сайтов.</regenerated_post>',
          model: "m-reg",
          fallback: false,
          cost: 0.006,
        };
      },
    },
  );
  assert.equal(regenOk.status, "done");
  assert.equal(regenOk.cost, 0.01);
  assert.equal(regenOk.goodCost, 0.006);
  assert.equal(regenOk.wastedCost, 0.004);

  // 2) Regeneration failed → goodCost=0, wastedCost=cost
  const regenFail = await runRegeneration(
    {
      pipelineRunId: "pr-reg-fail",
      pillar: "PROOF",
      topic: "сайты",
      oldText: "Исходный текст.",
      verdict: "warn",
      summary: {
        round: 1,
        inputCount: 1,
        issues: [
          {
            paragraph: "P1",
            quote: "Исходный текст.",
            checkers: ["voice_tone"],
            severity: "medium",
            agreedByBoth: true,
            sourceIds: ["I1"],
            reason: "поправить",
          },
        ],
        dropped: [],
        degraded: false,
        error: null,
        model: null,
        cost: 0,
        promptVersion: null,
        attempts: 0,
      },
    },
    {
      loadRegenerationPrompt: async () => ({ text: "REGEN", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARD", version: "1" }),
      loadBestExamples: async () => [],
      loadMarkerRules: async () => [],
      persistRegenerationRun: async () => "reg-fail",
      chat: async () => ({ text: "мусор", model: "m-reg", fallback: false, cost: 0.003 }),
    },
  );
  assert.equal(regenFail.status, "failed");
  assert.equal(regenFail.goodCost, 0);
  assert.ok(Math.abs((regenFail.wastedCost ?? 0) - 0.009) < 1e-9);

  // 3) Punctuation stateful-раунды:
  // раунд 1: 1 валидная правка + 1 отклонённая (50% >= 30%) → применена 1 правка → goodCost += 0.002
  // раунд 2: битый JSON → wastedCost += 0.001
  // раунд 3: edits: [] (clean) → goodCost += 0.002
  let punctTry = 0;
  const punctOut = await runPunctuation(
    {
      pipelineRunId: "pr-punct",
      pillar: "PROOF",
      text: "Привет мир, это тест.",
    },
    {
      loadPrompt: async () => ({ text: "PUNCT", version: "1" }),
      persist: async () => "p-1",
      chat: async () => {
        punctTry += 1;
        if (punctTry === 1) {
          return {
            text: JSON.stringify({
              edits: [
                { paragraph: "P1", find: "Привет мир", replace: "Привет, мир", category: "punctuation", reason: "запятая" },
                { paragraph: "P1", find: "несуществующая фраза", replace: "другая", category: "punctuation", reason: "тест" },
              ],
            }),
            model: "m-p",
            fallback: false,
            cost: 0.002,
          };
        }
        if (punctTry === 2) {
          return { text: "не json вообще", model: "m-p", fallback: false, cost: 0.001 };
        }
        return { text: JSON.stringify({ edits: [] }), model: "m-p", fallback: false, cost: 0.002 };
      },
    },
  );
  assert.equal(punctOut.status, "done");
  assert.ok(Math.abs(punctOut.cost - 0.005) < 1e-9);
  assert.ok(Math.abs((punctOut.goodCost ?? 0) - 0.004) < 1e-9);
  assert.ok(Math.abs((punctOut.wastedCost ?? 0) - 0.001) < 1e-9);

  // 4) Title: попытка 1 (>60 символов, $0.001) + попытка 2 (валидная, $0.002)
  let titleTry = 0;
  const titleOut = await generateTitle(
    {
      topic: "сайты",
      pillar: "PROOF",
      body: "Тело поста.",
      files: new Map([
        ["Title_Base_Prompt", "## role\nроль\n## output\nвывод"],
        ["GUARDRAILS", "g"],
        ["VOICE", "v"],
        ["STANDARD", "s"],
        ["title-examples", "ex"],
        ["SKILL(Title_generation)", "sk"],
      ]),
    },
    async () => {
      titleTry += 1;
      if (titleTry === 1) return { text: "Очень длинный заголовок ".repeat(5), model: "m-t", fallback: false, cost: 0.001 };
      return { text: "Короткий заголовок", model: "m-t", fallback: false, cost: 0.002 };
    },
  );
  assert.equal(titleOut.title, "Короткий заголовок");
  assert.ok(Math.abs(titleOut.cost - 0.003) < 1e-9);
  assert.ok(Math.abs((titleOut.goodCost ?? 0) - 0.002) < 1e-9);
});
