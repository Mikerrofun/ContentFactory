// Оркестратор Validation (автономный V4): аналитик -> 5 чекеров x2 -> синтезатор -> ValidationRun.
// ValidationRun самодостаточен: costs (единый контракт StepCostsMap на 7 подэтапов, плоский StepCostEntry без slots),
// durationMs, error и stepErrors пишутся ТОЛЬКО сюда — без дублирования в PipelineRun.
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import { loadMarkerDictsFromDb } from "@/shared/lib/marker-dicts";
import { getCachedMarkerRules } from "@/shared/lib/prompt-cache";
import {
  buildStepCostEntry,
  sumStepCostBreakdown,
  sumStepCosts,
  type StepCostEntry,
  type StepCostsMap,
} from "@/shared/lib/costs";
import { createStepError, type ValidationStepError } from "@/shared/lib/step-errors";
import {
  recordValidationRunCost,
  saveValidationRun,
  startValidationRun,
  updateValidationRunPartial,
} from "../lib/persist-validation";
import { loadValidationFile } from "../lib/load-validation-files";
import type { ValidationStepEvent, ValidationStepId } from "@/features/pipeline/events";
import type { ModelCase } from "@/config/model-registry";
import {
  ANALYST_MAX_TOKENS,
  ANALYST_STEP_TIMEOUT_MS,
  COMPLIANCE_MAX_TOKENS,
  COMPLIANCE_STEP_TIMEOUT_MS,
  GROUNDEDNESS_MAX_TOKENS,
  GROUNDEDNESS_STEP_TIMEOUT_MS,
  SUBAGENTS_BASE_PROMPT_FILE,
  VOICE_TONE_MAX_TOKENS,
  VOICE_TONE_STEP_TIMEOUT_MS,
  AI_TELLS_MAX_TOKENS,
  AI_TELLS_STEP_TIMEOUT_MS,
  STRUCTURE_MAX_TOKENS,
  STRUCTURE_STEP_TIMEOUT_MS,
  SYNTHESIZER_MAX_TOKENS,
  SYNTHESIZER_STEP_TIMEOUT_MS,
} from "./config/validation.config";
import { analyzeText } from "./steps/analyst";
import { checkGroundedness, GROUNDEDNESS_CHECKER_ID, groundednessEntry } from "./steps/checkers/groundedness";
import { checkCompliance, COMPLIANCE_CHECKER_ID, complianceEntry } from "./steps/checkers/compliance";
import { checkVoiceTone, VOICE_TONE_CHECKER_ID, voiceToneEntry } from "./steps/checkers/voice-tone";
import { checkAiTells, AI_TELLS_CHECKER_ID, aiTellsEntry } from "./steps/checkers/ai-tells";
import { checkStructure, STRUCTURE_CHECKER_ID, structureEntry } from "./steps/checkers/structure";
import { computeFinalVerdict } from "./steps/checkers/verdict";
import { synthesizeValidation, type ValidationSummary } from "./steps/synthesizer";
import type { CheckerEntry, CheckerResult } from "./steps/checkers/types";
import { computePassportMetrics } from "./steps/analyst/metrics";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { AnalysisEntry, RunValidationInput, RunValidationOutput, ValidationDeps } from "./types/validation-flow.types";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";

async function defaultLoadMarkerRules(): Promise<MarkerRule[]> {
  return getCachedMarkerRules(async () => {
    const dicts = await loadMarkerDictsFromDb();
    return buildMarkerRules(dicts);
  });
}

async function withStepDeadline<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  ...parentSignals: Array<AbortSignal | undefined>
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const activeParents = parentSignals.filter((s): s is AbortSignal => Boolean(s));
  const signal = activeParents.length > 0 ? AbortSignal.any([ctrl.signal, ...activeParents]) : ctrl.signal;
  try {
    return await fn(signal);
  } catch (e) {
    const parentAborted = activeParents.some((s) => s.aborted);
    if (ctrl.signal.aborted && !parentAborted) {
      throw new Error(`validation/${label}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function runValidation(input: RunValidationInput, deps: ValidationDeps = {}): Promise<RunValidationOutput> {
  const validationStartedAt = Date.now();
  const loadMarkerRules = deps.loadMarkerRules ?? defaultLoadMarkerRules;
  const rules = await loadMarkerRules();
  const metrics = computePassportMetrics(input.text, rules);

  const runId = input.pipelineRunId ?? "";
  const emitStep = (evt: Omit<ValidationStepEvent, "type" | "runId">): void => {
    deps.onEvent?.({ type: "validation_step", runId, ...evt });
  };
  const persist = deps.persistValidationRun ?? ((report) => saveValidationRun(report));
  const validationRunId = deps.persistValidationRun
    ? null
    : await startValidationRun({
        generatedPostId: input.generatedPostId,
        pipelineRunId: input.pipelineRunId,
        postId: input.postId,
        targetKind: input.targetKind,
        pillar: input.pillar,
        inputText: input.text,
      });

  const costs: StepCostsMap<ValidationStepId> = {};
  const stepErrors: ValidationStepError[] = [];
  const pushStepError = (err: ValidationStepError): void => {
    stepErrors.push(err);
  };

  const recordSubCost = async (subStep: ValidationStepId, entry: StepCostEntry): Promise<void> => {
    costs[subStep] = entry;
    if (deps.recordSubStepCost && validationRunId) {
      await deps.recordSubStepCost(validationRunId, subStep, entry);
      return;
    }
    if (validationRunId) {
      await recordValidationRunCost(validationRunId, subStep, entry);
    }
  };

  let writeQueue = Promise.resolve();
  const enqueueWrite = (patch: {
    analysis?: AnalysisEntry[];
    checks?: CheckerEntry[];
    summary?: ValidationSummary | null;
    durationMs?: number | null;
    error?: string | null;
    stepErrors?: ValidationStepError[] | null;
  }): Promise<void> => {
    if (!validationRunId) return Promise.resolve();
    writeQueue = writeQueue.then(() => updateValidationRunPartial(validationRunId, patch));
    return writeQueue;
  };

  // ── 1. Аналитик ──
  const analystStartedAt = Date.now();
  let analystCost = 0;
  let analystModel: string | null = null;
  let analystFallback = false;
  let analystAttempts = 0;
  const addAnalystCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) analystCost += c;
  };

  let analyst: Awaited<ReturnType<typeof analyzeText>>;
  emitStep({ step: "analyst", status: "started" });
  try {
    analyst = await withStepDeadline(
      "analyst",
      ANALYST_STEP_TIMEOUT_MS,
      async (sig) => {
        const base: ChatFn =
          deps.chat ??
          ((m) =>
            chatWithFallback(m, {
              case: "analyst",
              temperature: 0,
              maxTokens: ANALYST_MAX_TOKENS,
              responseFormat: { type: "json_object" },
              signal: sig,
              onCost: addAnalystCost,
            }));
        const tracked: ChatFn = async (m) => {
          analystAttempts += 1;
          const r = await base(m);
          if (deps.chat) addAnalystCost(r.cost ?? 0);
          if (r.model) analystModel = r.model;
          if (r.fallback) analystFallback = true;
          return r;
        };
        return analyzeText(
          { text: input.text, pillar: input.pillar, topic: input.topic },
          tracked,
          {
            loadAnalystPrompt: deps.loadAnalystPrompt,
            loadMarkerRules: deps.loadMarkerRules,
            extractJsonObject: deps.extractJsonObject,
            onStepError: pushStepError,
          },
          rules,
        );
      },
      deps.signal,
    );

    const analystCostEntry: StepCostEntry = buildStepCostEntry({
      totalCost: Math.max(analystCost, analyst.cost),
      goodCost: analyst.goodCost ?? analyst.cost,
      model: analyst.model || analystModel,
      fallback: analyst.fallback ?? analystFallback,
      attempts: analyst.attempts || analystAttempts,
      durationMs: Date.now() - analystStartedAt,
    });
    await recordSubCost("analyst", analystCostEntry);

    const analystEntry: AnalysisEntry = {
      round: 1,
      model: analyst.model,
      promptVersion: analyst.promptVersion,
      passport: analyst.passport,
    };
    await enqueueWrite({ analysis: [analystEntry] });
    emitStep({ step: "analyst", status: "done" });
  } catch (e) {
    const message = (e as Error).message;
    const durationMs = Date.now() - validationStartedAt;
    if (!stepErrors.some((err) => err.step === "analyst" && err.fatal)) {
      pushStepError(
        createStepError({
          step: "analyst",
          error: e,
          attempts: analystAttempts || 1,
          message,
          fatal: true,
          model: analystModel,
        }),
      );
    }
    const failedAnalystEntry = buildStepCostEntry({
      totalCost: analystCost,
      goodCost: 0,
      model: analystModel,
      fallback: analystFallback,
      attempts: analystAttempts,
      durationMs: Date.now() - analystStartedAt,
    });
    await recordSubCost("analyst", failedAnalystEntry);
    await enqueueWrite({ durationMs, error: message, stepErrors: [...stepErrors] });
    emitStep({ step: "analyst", status: "error", error: message });
    if (deps.recordCost) await deps.recordCost("validation", failedAnalystEntry).catch(() => {});
    deps.onEvent?.({ type: "validated", runId, model: null, hasPassport: false, error: message });
    return {
      validationRunId,
      passport: null,
      metrics,
      model: null,
      cost: analystCost,
      costs,
      durationMs,
      error: message,
      stepErrors,
      checks: [],
      verdict: null,
      summary: null,
    };
  }

  // ── 2. Пять параллельных чекеров x2-ансамбля (слоты A и B) ──
  let checks: CheckerEntry[] = [];
  const bundleContext = input.bundleContext?.trim() ? input.bundleContext : null;
  const groupCtrl = new AbortController();
  const completedChecks: CheckerEntry[] = [];

  const runTrackedChecker = async (
    step: ValidationStepId,
    caseA: ModelCase,
    caseB: ModelCase,
    maxTokens: number,
    timeoutMs: number,
    exec: (sig: AbortSignal, chatA: ChatFn, chatB: ChatFn) => Promise<CheckerResult>,
    toEntry: (res: CheckerResult) => CheckerEntry,
  ): Promise<CheckerEntry> => {
    const startedAt = Date.now();
    let totalCost = 0;
    let attempts = 0;
    let usedFallback = false;
    let modelA: string | null = null;
    let modelB: string | null = null;

    const addCost = (c: number) => {
      if (Number.isFinite(c) && c >= 0) totalCost += c;
    };

    const makeSlotChat = (slot: "A" | "B", modelCase: ModelCase, sig: AbortSignal): ChatFn => {
      const base: ChatFn =
        deps.chat ??
        ((m) =>
          chatWithFallback(m, {
            case: modelCase,
            temperature: 0,
            maxTokens,
            responseFormat: { type: "json_object" },
            signal: sig,
            onCost: addCost,
          }));
      return async (m) => {
        attempts += 1;
        const r = await base(m);
        if (deps.chat) addCost(r.cost ?? 0);
        if (r.model) {
          if (slot === "A") modelA = r.model;
          else modelB = r.model;
        }
        if (r.fallback) usedFallback = true;
        return r;
      };
    };

    emitStep({ step, status: "started" });
    let result: CheckerResult | null = null;
    let costRecorded = false;
    const persistCheckerCost = async () => {
      if (costRecorded) return;
      const combinedModel =
        result?.model || (modelA || modelB ? `${modelA ?? "—"} + ${modelB ?? "—"}` : null);
      const checkerTotalCost = Math.max(totalCost, result?.cost ?? 0);
      const checkerGoodCost = result ? (result.goodCost ?? result.cost) : 0;
      const checkerEntryCost: StepCostEntry = buildStepCostEntry({
        totalCost: checkerTotalCost,
        goodCost: checkerGoodCost,
        model: combinedModel,
        fallback: Boolean(result?.fallback || usedFallback),
        attempts: Math.max(attempts, result?.attempts ?? 0),
        durationMs: Date.now() - startedAt,
      });
      if (checkerEntryCost.cost > 0 || (checkerEntryCost.attempts ?? 0) > 0 || result) {
        costRecorded = true;
        await recordSubCost(step, checkerEntryCost).catch(() => {});
      }
    };
    try {
      result = await withStepDeadline(
        step,
        timeoutMs,
        (sig) => exec(sig, makeSlotChat("A", caseA, sig), makeSlotChat("B", caseB, sig)),
        groupCtrl.signal,
        deps.signal,
      );
      const entry = toEntry(result);
      completedChecks.push(entry);
      await enqueueWrite({ checks: [...completedChecks] });
      await persistCheckerCost();
      emitStep({ step, status: "done" });
      return entry;
    } catch (e) {
      groupCtrl.abort();
      const message = (e as Error).message;
      await persistCheckerCost();
      emitStep({ step, status: "error", error: message });
      throw e;
    } finally {
      // Страховка на случай отмены/неожиданного выхода: фиксируем плоскую стоимость чекера без slots.
      await persistCheckerCost();
    }
  };

  try {
    if (!bundleContext) {
      const message = "groundedness: нет bundleContext — сверка с бандлом невозможна";
      pushStepError(
        createStepError({
          step: "groundedness",
          code: "unknown",
          message,
          fatal: true,
        }),
      );
      emitStep({ step: "groundedness", status: "error", error: message });
      throw new Error(message);
    }

    const basePrompt = await (deps.loadSubAgentsBasePrompt ?? (() => loadValidationFile(SUBAGENTS_BASE_PROMPT_FILE)))();
    const loadBasePromptOnce = () => Promise.resolve(basePrompt);

    const [grounded, compliant, voiceTone, aiTells, structured] = await Promise.all([
      runTrackedChecker(
        GROUNDEDNESS_CHECKER_ID,
        "groundedness",
        "groundedness_ensemble_b",
        GROUNDEDNESS_MAX_TOKENS,
        GROUNDEDNESS_STEP_TIMEOUT_MS,
        (_sig, chatA, chatB) =>
          checkGroundedness(
            { text: input.text, passport: analyst.passport, bundleContext, pillar: input.pillar, topic: input.topic },
            chatA,
            {
              loadCheckerPrompt: deps.loadGroundednessPrompt,
              loadBasePrompt: loadBasePromptOnce,
              extractJsonObject: deps.extractJsonObject,
              chatB,
              onStepError: pushStepError,
            },
            1,
          ),
        (res) => groundednessEntry(1, res),
      ),

      runTrackedChecker(
        COMPLIANCE_CHECKER_ID,
        "compliance",
        "compliance_ensemble_b",
        COMPLIANCE_MAX_TOKENS,
        COMPLIANCE_STEP_TIMEOUT_MS,
        (_sig, chatA, chatB) =>
          checkCompliance(
            { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic },
            chatA,
            {
              loadCheckerPrompt: deps.loadCompliancePrompt,
              loadBasePrompt: loadBasePromptOnce,
              loadGuardrails: deps.loadGuardrails,
              extractJsonObject: deps.extractJsonObject,
              chatB,
              onStepError: pushStepError,
            },
            1,
          ),
        (res) => complianceEntry(1, res),
      ),

      runTrackedChecker(
        VOICE_TONE_CHECKER_ID,
        "voice_tone",
        "voice_tone_ensemble_b",
        VOICE_TONE_MAX_TOKENS,
        VOICE_TONE_STEP_TIMEOUT_MS,
        (_sig, chatA, chatB) =>
          checkVoiceTone(
            { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic },
            chatA,
            {
              loadCheckerPrompt: deps.loadVoiceTonePrompt,
              loadBasePrompt: loadBasePromptOnce,
              extractJsonObject: deps.extractJsonObject,
              chatB,
              onStepError: pushStepError,
            },
            1,
          ),
        (res) => voiceToneEntry(1, res),
      ),

      runTrackedChecker(
        AI_TELLS_CHECKER_ID,
        "ai_tells",
        "ai_tells_ensemble_b",
        AI_TELLS_MAX_TOKENS,
        AI_TELLS_STEP_TIMEOUT_MS,
        (_sig, chatA, chatB) =>
          checkAiTells(
            { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic },
            chatA,
            {
              loadCheckerPrompt: deps.loadAiTellsPrompt,
              loadBasePrompt: loadBasePromptOnce,
              extractJsonObject: deps.extractJsonObject,
              chatB,
              onStepError: pushStepError,
            },
            1,
          ),
        (res) => aiTellsEntry(1, res),
      ),

      runTrackedChecker(
        STRUCTURE_CHECKER_ID,
        "structure",
        "structure_ensemble_b",
        STRUCTURE_MAX_TOKENS,
        STRUCTURE_STEP_TIMEOUT_MS,
        (_sig, chatA, chatB) =>
          checkStructure(
            { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic },
            chatA,
            {
              loadCheckerPrompt: deps.loadStructurePrompt,
              loadBasePrompt: loadBasePromptOnce,
              extractJsonObject: deps.extractJsonObject,
              chatB,
              onStepError: pushStepError,
            },
            1,
          ),
        (res) => structureEntry(1, res),
      ),
    ]);

    checks = [grounded, compliant, voiceTone, aiTells, structured];
  } catch (e) {
    const message = (e as Error).message;
    const durationMs = Date.now() - validationStartedAt;
    await enqueueWrite({ durationMs, error: message, stepErrors: [...stepErrors] });
    const failedBreakdown = sumStepCostBreakdown(costs);
    if (deps.recordCost) {
      await deps
        .recordCost(
          "validation",
          buildStepCostEntry({ totalCost: failedBreakdown.cost, goodCost: failedBreakdown.goodCost, durationMs }),
        )
        .catch(() => {});
    }
    deps.onEvent?.({ type: "validated", runId, model: analyst.model, hasPassport: true, error: message });
    throw e;
  }

  // ── 3. Агент-синтезатор ──
  const synthStartedAt = Date.now();
  let synthesizerCost = 0;
  let synthModel: string | null = null;
  let synthFallback = false;
  let synthAttempts = 0;
  const addSynthCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) synthesizerCost += c;
  };

  emitStep({ step: "synthesizer", status: "started" });
  const summary: ValidationSummary = await withStepDeadline(
    "synthesizer",
    SYNTHESIZER_STEP_TIMEOUT_MS,
    async (sig) => {
      const base: ChatFn =
        deps.chat ??
        ((m) =>
          chatWithFallback(m, {
            case: "synthesizer",
            temperature: 0,
            maxTokens: SYNTHESIZER_MAX_TOKENS,
            responseFormat: { type: "json_object" },
            signal: sig,
            onCost: addSynthCost,
          }));
      const tracked: ChatFn = async (m) => {
        synthAttempts += 1;
        const r = await base(m);
        if (deps.chat) addSynthCost(r.cost ?? 0);
        if (r.model) synthModel = r.model;
        if (r.fallback) synthFallback = true;
        return r;
      };
      return synthesizeValidation(
        { text: input.text, checks, round: 1 },
        {
          chat: tracked,
          loadSynthesizerPrompt: deps.loadSynthesizerPrompt,
          extractJsonObject: deps.extractJsonObject,
        },
      );
    },
    deps.signal,
  );

  if (summary.degraded) {
    pushStepError(
      createStepError({
        step: "synthesizer",
        code: "synthesizer_degraded",
        attempts: summary.attempts || synthAttempts || 1,
        message: summary.error ?? "synthesizer degraded to code fallback",
        fatal: false,
        model: summary.model ?? synthModel,
      }),
    );
  }

  const synthTotalCost = Math.max(synthesizerCost, summary.cost);
  const synthGoodCost = summary.degraded ? 0 : (summary.goodCost ?? summary.cost);
  await recordSubCost(
    "synthesizer",
    buildStepCostEntry({
      totalCost: synthTotalCost,
      goodCost: synthGoodCost,
      model: summary.model ?? synthModel,
      fallback: synthFallback,
      attempts: summary.attempts || synthAttempts,
      durationMs: Date.now() - synthStartedAt,
    }),
  );

  await enqueueWrite({ summary });
  emitStep({ step: "synthesizer", status: "done" });

  const verdict = computeFinalVerdict(checks, summary);
  const breakdown = sumStepCostBreakdown(costs);
  const totalCost = sumStepCosts(costs);
  const durationMs = Date.now() - validationStartedAt;
  const aggregatedValidationEntry = buildStepCostEntry({
    totalCost: breakdown.cost,
    goodCost: breakdown.goodCost,
    durationMs,
  });

  let savedId: string | null;
  try {
    savedId = await persist({
      validationRunId,
      generatedPostId: input.generatedPostId,
      pipelineRunId: input.pipelineRunId,
      postId: input.postId,
      targetKind: input.targetKind,
      pillar: input.pillar,
      inputText: input.text,
      analysis: [
        {
          round: 1,
          model: analyst.model,
          promptVersion: analyst.promptVersion,
          passport: analyst.passport,
        },
      ],
      checks,
      verdict,
      summary,
      costs,
      durationMs,
      error: null,
      stepErrors: stepErrors.length > 0 ? stepErrors : null,
    });
  } catch (e) {
    const message = (e as Error).message;
    if (deps.recordCost) await deps.recordCost("validation", aggregatedValidationEntry).catch(() => {});
    deps.onEvent?.({ type: "validated", runId, model: analyst.model, hasPassport: true, error: message });
    return {
      validationRunId,
      passport: analyst.passport,
      metrics,
      model: analyst.model,
      cost: totalCost,
      costs,
      durationMs,
      error: message,
      stepErrors,
      checks,
      verdict,
      summary,
    };
  }

  if (deps.recordCost) await deps.recordCost("validation", aggregatedValidationEntry);
  deps.onEvent?.({
    type: "validated",
    runId,
    model: analyst.model,
    hasPassport: true,
    error: null,
  });

  return {
    validationRunId: savedId ?? validationRunId,
    passport: analyst.passport,
    metrics,
    model: analyst.model,
    cost: totalCost,
    costs,
    durationMs,
    error: null,
    stepErrors,
    checks,
    verdict,
    summary,
  };
}

export * from "./types/validation-flow.types";
export * from "./steps/analyst/types";
