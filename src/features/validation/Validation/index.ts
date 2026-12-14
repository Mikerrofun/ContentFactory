// Оркестратор Validation (Shadow): аналитик -> паспорт -> ValidationRun одним insert.
// Ошибки шага: вызывающий код (pipeline) изолирует в своём try/catch; здесь — честный throw
// после дедлайна/ретраев, чтобы пайплайн мог залогировать и продолжить с неизменным G7.
import { readFileSync } from "node:fs";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import { saveValidationRun } from "../lib/persist-validation";
import { ANALYST_MAX_TOKENS, ANALYST_STEP_TIMEOUT_MS } from "./config/validation.config";
import { analyzeText } from "./steps/analyst";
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

// Дедлайн шага в стиле Generation.withStepDeadline.
async function withAnalystDeadline<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted) {
      throw new Error(`validation/analyst: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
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

  // Аналитик: температура 0, JSON-режим, отдельный кейс реестра.
  const makeChatAnalyst = (sig: AbortSignal): ChatFn =>
    deps.chat ?? ((m) => chatWithFallback(m, { case: "analyst", temperature: 0, maxTokens: ANALYST_MAX_TOKENS, responseFormat: { type: "json_object" }, signal: sig }));

  let trackedCost = 0;
  let analyst: Awaited<ReturnType<typeof analyzeText>>;
  try {
    analyst = await withAnalystDeadline(ANALYST_STEP_TIMEOUT_MS, async (sig) => {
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
  } catch (e) {
    // Shadow: цена попыток не теряется даже при падении аналитика; ошибка возвращается
    // отчётом (pipeline дополнительно ловит throw в своём try/catch).
    const message = (e as Error).message;
    const cost = trackedCost;
    if (deps.recordCost) await deps.recordCost("validation", cost).catch(() => {});
    deps.onEvent?.({ type: "validated", runId: input.pipelineRunId ?? "", model: null, hasPassport: false, error: message });
    return { validationRunId: null, passport: null, metrics, model: null, cost, error: message };
  }

  const cost = Math.max(trackedCost, analyst.cost);
  const persist = deps.persistValidationRun ?? ((report) => saveValidationRun(report));
  let validationRunId: string | null;
  try {
    validationRunId = await persist({
      generatedPostId: input.generatedPostId,
      pipelineRunId: input.pipelineRunId,
      pillar: input.pillar,
      inputText: input.text,
      analysis: [{ round: 1, model: analyst.model, cost: analyst.cost, promptVersion: analyst.promptVersion, passport: analyst.passport }],
    });
  } catch (e) {
    // Паспорт составлен, но запись упала: цена шага всё равно пишется в costs, иначе
    // Shadow-отчёты будут врать: модель отработала, а цены нет.
    const message = (e as Error).message;
    if (deps.recordCost) await deps.recordCost("validation", cost).catch(() => {});
    deps.onEvent?.({ type: "validated", runId: input.pipelineRunId ?? "", model: analyst.model, hasPassport: true, error: message });
    return { validationRunId: null, passport: analyst.passport, metrics, model: analyst.model, cost, error: message };
  }

  if (deps.recordCost) await deps.recordCost("validation", cost);
  deps.onEvent?.({
    type: "validated",
    runId: input.pipelineRunId ?? "",
    model: analyst.model,
    hasPassport: true,
    error: null,
  });

  return { validationRunId, passport: analyst.passport, metrics, model: analyst.model, cost, error: null };
}

export * from "./types/validation-flow.types";
export * from "./steps/analyst/types";
