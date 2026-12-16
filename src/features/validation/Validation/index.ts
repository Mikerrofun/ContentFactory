// Оркестратор Validation (Shadow): аналитик -> паспорт -> ValidationRun.
// Строка ValidationRun создаётся в начале прогона, progress подэтапов пишется по ходу
// (и дублируется SSE-сигналом validation_step), в конце дописываются analysis/checks/verdict.
// Ошибки шага: вызывающий код (pipeline) изолирует в своём try/catch; здесь — честный throw
// после дедлайна/ретраев, чтобы пайплайн мог залогировать и продолжить с неизменным G7.
import { readFileSync } from "node:fs";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import {
  initialValidationProgress,
  saveValidationRun,
  startValidationRunProgress,
  updateValidationRunProgress,
  type ValidationProgress,
  type ValidationStepProgress,
} from "../lib/persist-validation";
import type { ValidationStepEvent, ValidationStepId } from "@/features/pipeline/events";
import type { ModelCase } from "@/config/model-registry";
import { ANALYST_MAX_TOKENS, ANALYST_STEP_TIMEOUT_MS, COMPLIANCE_MAX_TOKENS, COMPLIANCE_STEP_TIMEOUT_MS, GROUNDEDNESS_MAX_TOKENS, GROUNDEDNESS_STEP_TIMEOUT_MS, VOICE_TONE_MAX_TOKENS, VOICE_TONE_STEP_TIMEOUT_MS, AI_TELLS_MAX_TOKENS, AI_TELLS_STEP_TIMEOUT_MS, STRUCTURE_MAX_TOKENS, STRUCTURE_STEP_TIMEOUT_MS, SYNTHESIZER_MAX_TOKENS, SYNTHESIZER_STEP_TIMEOUT_MS } from "./config/validation.config";
import { analyzeText } from "./steps/analyst";
import { checkGroundedness, GROUNDEDNESS_CHECKER_ID, groundednessEntry } from "./steps/checkers/groundedness";
import { checkCompliance, COMPLIANCE_CHECKER_ID, complianceEntry } from "./steps/checkers/compliance";
import { checkVoiceTone, VOICE_TONE_CHECKER_ID, voiceToneEntry } from "./steps/checkers/voice-tone";
import { checkAiTells, AI_TELLS_CHECKER_ID, aiTellsEntry } from "./steps/checkers/ai-tells";
import { checkStructure, STRUCTURE_CHECKER_ID, structureEntry } from "./steps/checkers/structure";
import { computeVerdict } from "./steps/checkers/verdict";
import { synthesizeValidation, type ValidationSummary } from "./steps/synthesizer";
import type { CheckerEntry } from "./steps/checkers/types";
import { computePassportMetrics } from "./steps/analyst/metrics";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { RunValidationInput, RunValidationOutput, ValidationDeps } from "./types/validation-flow.types";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";

// Дефолт: четыре словаря по MARKER_REFERENCES (пути из чанкинга не дублируем).
async function defaultLoadMarkerRules(): Promise<MarkerRule[]> {
  const dicts = {
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  };
  return buildMarkerRules(dicts);
}

// Дедлайн шага в стиле Generation.withStepDeadline; label — для текста ошибки (аналитик/чекер).
async function withStepDeadline<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  groupSignal?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const signal = groupSignal ? AbortSignal.any([ctrl.signal, groupSignal]) : ctrl.signal;
  try {
    return await fn(signal);
  } catch (e) {
    if (ctrl.signal.aborted) {
      throw new Error(`validation/${label}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function runValidation(input: RunValidationInput, deps: ValidationDeps = {}): Promise<RunValidationOutput> {
  const loadMarkerRules = deps.loadMarkerRules ?? defaultLoadMarkerRules;
  const rules = await loadMarkerRules();
  const metrics = computePassportMetrics(input.text, rules);

  const runId = input.pipelineRunId ?? "";
  const emitStep = (evt: Omit<ValidationStepEvent, "type" | "runId">): void => {
    deps.onEvent?.({ type: "validation_step", runId, ...evt });
  };
  const now = (): string => new Date().toISOString();
  const progress: ValidationProgress = initialValidationProgress();
  const persist = deps.persistValidationRun ?? ((report) => saveValidationRun(report));
  // Строку ValidationRun создаём в начале валидации, чтобы писать progress по ходу.
  // В тестах с подменённым persistValidationRun строку не создаём — только события.
  const validationRunId = deps.persistValidationRun
    ? null
    : await startValidationRunProgress({
        generatedPostId: input.generatedPostId,
        pipelineRunId: input.pipelineRunId,
        pillar: input.pillar,
        inputText: input.text,
      });
  // Снимок целиком собирается в памяти и пишется одним update; запись в БД — до эмита
  // события, чтобы фронт по сигналу сразу увидел новое состояние в GET /api/validation.
  const writeProgress = async (step: ValidationStepId, patch: ValidationStepProgress): Promise<void> => {
    progress[step] = { ...progress[step], ...patch };
    if (validationRunId) await updateValidationRunProgress(validationRunId, progress);
  };

  // Аналитик: температура 0, JSON-режим, отдельный кейс реестра.
  const makeChatAnalyst = (sig: AbortSignal): ChatFn =>
    deps.chat ?? ((m) => chatWithFallback(m, { case: "analyst", temperature: 0, maxTokens: ANALYST_MAX_TOKENS, responseFormat: { type: "json_object" }, signal: sig }));

  let trackedCost = 0;
  let analyst: Awaited<ReturnType<typeof analyzeText>>;
  await writeProgress("analyst", { status: "active", startedAt: now() });
  emitStep({ step: "analyst", status: "started" });
  try {
    analyst = await withStepDeadline("analyst", ANALYST_STEP_TIMEOUT_MS, async (sig) => {
      const base = makeChatAnalyst(sig);
      const tracked: ChatFn = async (m) => {
        const r = await base(m);
        trackedCost += r.cost ?? 0;
        return r;
      };
      return analyzeText(
        { text: input.text, title: input.title ?? null, pillar: input.pillar, topic: input.topic, format: input.format },
        tracked,
        { loadAnalystPrompt: deps.loadAnalystPrompt, loadMarkerRules: deps.loadMarkerRules, extractJsonObject: deps.extractJsonObject },
        rules,
      );
    });
    await writeProgress("analyst", {
      status: "done",
      finishedAt: now(),
      model: analyst.model,
      cost: analyst.cost,
      promptVersion: analyst.promptVersion,
      passport: analyst.passport,
    });
    emitStep({ step: "analyst", status: "done" });
  } catch (e) {
    // Shadow: цена попыток не теряется даже при падении аналитика; ошибка возвращается
    // отчётом (pipeline дополнительно ловит throw в своём try/catch).
    const message = (e as Error).message;
    const cost = trackedCost;
    await writeProgress("analyst", { status: "error", finishedAt: now(), error: message, cost });
    emitStep({ step: "analyst", status: "error", error: message });
    if (deps.recordCost) await deps.recordCost("validation", cost).catch(() => {});
    deps.onEvent?.({ type: "validated", runId, model: null, hasPassport: false, error: message });
    return { validationRunId, passport: null, metrics, model: null, cost, error: message, checks: [], verdict: null, summary: null };
  }

  // --- Субагенты-чеки после аналитика (Shadow: groundedness + compliance + voice_tone + ai_tells + structure) ---
  // Все 5 чекеров запускаются параллельно через Promise.all с общим AbortController (fail-fast):
  // если любой чекер падает окончательно после всех ретраев/фолбэков — остальные отменяются
  // через groupCtrl.abort(), а накопленная стоимость уже завершившихся вызовов не теряется.
  let checks: CheckerEntry[] = [];
  let checkerCost = 0;
  const bundleContext = input.bundleContext?.trim() ? input.bundleContext : null;
  const groupCtrl = new AbortController();

  const makeTrackedChat = (modelCase: ModelCase, maxTokens: number, sig: AbortSignal): ChatFn => {
    const base: ChatFn =
      deps.chat ??
      ((m) =>
        chatWithFallback(m, {
          case: modelCase,
          temperature: 0,
          maxTokens,
          responseFormat: { type: "json_object" },
          signal: sig,
        }));
    return async (m) => {
      const r = await base(m);
      checkerCost += r.cost ?? 0;
      return r;
    };
  };

  // Один чекер: active + started → done + check + done; ошибка шага помечается в progress,
  // отменяет всю группу через groupCtrl.abort() и пробрасывается дальше.
  const runChecker = async (step: ValidationStepId, run: () => Promise<CheckerEntry>): Promise<CheckerEntry> => {
    await writeProgress(step, { status: "active", startedAt: now() });
    emitStep({ step, status: "started" });
    try {
      const entry = await run();
      await writeProgress(step, {
        status: "done",
        finishedAt: now(),
        model: entry.model,
        cost: entry.cost,
        promptVersion: entry.promptVersion,
        check: entry,
      });
      emitStep({ step, status: "done" });
      return entry;
    } catch (e) {
      groupCtrl.abort();
      const message = (e as Error).message;
      await writeProgress(step, { status: "error", finishedAt: now(), error: message });
      emitStep({ step, status: "error", error: message });
      throw e;
    }
  };

  try {
    if (!bundleContext) {
      const message = "groundedness: нет bundleContext — сверка с бандлом невозможна";
      await writeProgress("groundedness", { status: "error", finishedAt: now(), error: message });
      emitStep({ step: "groundedness", status: "error", error: message });
      throw new Error(message);
    }

    const [grounded, compliant, voiceTone, aiTells, structured] = await Promise.all([
      runChecker("groundedness", async () => {
        const res = await withStepDeadline(
          GROUNDEDNESS_CHECKER_ID,
          GROUNDEDNESS_STEP_TIMEOUT_MS,
          async (sig) =>
            checkGroundedness(
              { text: input.text, passport: analyst.passport, bundleContext, pillar: input.pillar, topic: input.topic, format: input.format },
              makeTrackedChat("groundedness", GROUNDEDNESS_MAX_TOKENS, sig),
              {
                loadCheckerPrompt: deps.loadGroundednessPrompt,
                loadBasePrompt: deps.loadSubAgentsBasePrompt,
                extractJsonObject: deps.extractJsonObject,
                chatB: makeTrackedChat("groundedness_ensemble_b", GROUNDEDNESS_MAX_TOKENS, sig),
                ensembleEnabled: deps.ensembleEnabled,
              },
              1,
            ),
          groupCtrl.signal,
        );
        return groundednessEntry(1, res);
      }),

      runChecker("compliance", async () => {
        const res = await withStepDeadline(
          COMPLIANCE_CHECKER_ID,
          COMPLIANCE_STEP_TIMEOUT_MS,
          async (sig) =>
            checkCompliance(
              { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic, format: input.format },
              makeTrackedChat("compliance", COMPLIANCE_MAX_TOKENS, sig),
              {
                loadCheckerPrompt: deps.loadCompliancePrompt,
                loadBasePrompt: deps.loadSubAgentsBasePrompt,
                loadGuardrails: deps.loadGuardrails,
                extractJsonObject: deps.extractJsonObject,
                chatB: makeTrackedChat("validation_ensemble_b", COMPLIANCE_MAX_TOKENS, sig),
                ensembleEnabled: deps.ensembleEnabled,
              },
              1,
            ),
          groupCtrl.signal,
        );
        return complianceEntry(1, res);
      }),

      runChecker("voice_tone", async () => {
        const res = await withStepDeadline(
          VOICE_TONE_CHECKER_ID,
          VOICE_TONE_STEP_TIMEOUT_MS,
          async (sig) =>
            checkVoiceTone(
              { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic, format: input.format },
              makeTrackedChat("voice_tone", VOICE_TONE_MAX_TOKENS, sig),
              {
                loadCheckerPrompt: deps.loadVoiceTonePrompt,
                loadBasePrompt: deps.loadSubAgentsBasePrompt,
                extractJsonObject: deps.extractJsonObject,
                chatB: makeTrackedChat("validation_ensemble_b", VOICE_TONE_MAX_TOKENS, sig),
                ensembleEnabled: deps.ensembleEnabled,
              },
              1,
            ),
          groupCtrl.signal,
        );
        return voiceToneEntry(1, res);
      }),

      runChecker("ai_tells", async () => {
        const res = await withStepDeadline(
          AI_TELLS_CHECKER_ID,
          AI_TELLS_STEP_TIMEOUT_MS,
          async (sig) =>
            checkAiTells(
              { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic, format: input.format },
              makeTrackedChat("ai_tells", AI_TELLS_MAX_TOKENS, sig),
              {
                loadCheckerPrompt: deps.loadAiTellsPrompt,
                loadBasePrompt: deps.loadSubAgentsBasePrompt,
                extractJsonObject: deps.extractJsonObject,
                chatB: makeTrackedChat("validation_ensemble_b", AI_TELLS_MAX_TOKENS, sig),
                ensembleEnabled: deps.ensembleEnabled,
              },
              1,
            ),
          groupCtrl.signal,
        );
        return aiTellsEntry(1, res);
      }),

      runChecker("structure", async () => {
        const res = await withStepDeadline(
          STRUCTURE_CHECKER_ID,
          STRUCTURE_STEP_TIMEOUT_MS,
          async (sig) =>
            checkStructure(
              { text: input.text, passport: analyst.passport, pillar: input.pillar, topic: input.topic, format: input.format },
              makeTrackedChat("structure", STRUCTURE_MAX_TOKENS, sig),
              {
                loadCheckerPrompt: deps.loadStructurePrompt,
                loadBasePrompt: deps.loadSubAgentsBasePrompt,
                extractJsonObject: deps.extractJsonObject,
                chatB: makeTrackedChat("validation_ensemble_b", STRUCTURE_MAX_TOKENS, sig),
                ensembleEnabled: deps.ensembleEnabled,
              },
              1,
            ),
          groupCtrl.signal,
        );
        return structureEntry(1, res);
      }),
    ]);

    checks = [grounded, compliant, voiceTone, aiTells, structured];
  } catch (e) {
    // Падение шага целиком: цена попыток не теряется, событие validated несёт ошибку
    // (с паспортом, если аналитик успел), затем честный throw наверх в catch пайплайна.
    const message = (e as Error).message;
    const failedCost = Math.max(trackedCost, analyst.cost) + checkerCost;
    if (deps.recordCost) await deps.recordCost("validation", failedCost).catch(() => {});
    deps.onEvent?.({ type: "validated", runId, model: analyst.model, hasPassport: true, error: message });
    throw e;
  }
  const verdict = computeVerdict(checks);

  // --- Агент-синтезатор: сводка всех 5 чекеров раунда в ValidationRun.summary ---
  // Внутри synthesizeValidation уже работает retry-цикл и кодовый fallback (degraded: true).
  let synthesizerCost = 0;
  await writeProgress("synthesizer", { status: "active", startedAt: now() });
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
          }));
      const tracked: ChatFn = async (m) => {
        const r = await base(m);
        synthesizerCost += r.cost ?? 0;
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
  );
  await writeProgress("synthesizer", {
    status: "done",
    finishedAt: now(),
    model: summary.model,
    cost: summary.cost,
    promptVersion: summary.promptVersion,
    ...(summary.error ? { error: summary.error } : {}),
  });
  emitStep({ step: "synthesizer", status: "done" });

  const cost = Math.max(trackedCost, analyst.cost) + checkerCost + Math.max(synthesizerCost, summary.cost);
  let savedId: string | null;
  try {
    savedId = await persist({
      generatedPostId: input.generatedPostId,
      pipelineRunId: input.pipelineRunId,
      pillar: input.pillar,
      inputText: input.text,
      analysis: [{ round: 1, model: analyst.model, cost: analyst.cost, promptVersion: analyst.promptVersion, passport: analyst.passport }],
      checks,
      verdict,
      summary,
      progress,
    });
  } catch (e) {
    // Паспорт составлен, но запись упала: цена шага всё равно пишется в costs, иначе
    // Shadow-отчёты будут врать: модель отработала, а цены нет.
    const message = (e as Error).message;
    if (deps.recordCost) await deps.recordCost("validation", cost).catch(() => {});
    deps.onEvent?.({ type: "validated", runId, model: analyst.model, hasPassport: true, error: message });
    return { validationRunId, passport: analyst.passport, metrics, model: analyst.model, cost, error: message, checks, verdict, summary };
  }

  if (deps.recordCost) await deps.recordCost("validation", cost);
  deps.onEvent?.({
    type: "validated",
    runId,
    model: analyst.model,
    hasPassport: true,
    error: null,
  });

  return { validationRunId: savedId ?? validationRunId, passport: analyst.passport, metrics, model: analyst.model, cost, error: null, checks, verdict, summary };
}

export * from "./types/validation-flow.types";
export * from "./steps/analyst/types";
