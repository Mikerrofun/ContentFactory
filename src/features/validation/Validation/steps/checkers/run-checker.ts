// Общий раннер субагентов-чекеров: всегда x2-ансамбль (Слот A + Слот B) → Span-Overlap дедуп и агрегация severity.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject as sharedExtractJsonObject } from "@/shared/lib/extract-json";
import { SUBAGENTS_BASE_PROMPT_FILE } from "../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";
import { buildQuoteIndex, type QuoteIndex } from "../analyst/validate";
import { validateCheckerAnswer } from "./validate";
import { mergeEnsembleIssues } from "./dedup";
import { computeCheckerScore } from "./score";
import type { ChatFn, ChatMessage } from "@/shared/lib/llm";
import { createStepError, type ValidationErrorStep, type ValidationStepError } from "@/shared/lib/step-errors";
import type { CheckerDeps, CheckerEntry, CheckerResult, LocatedCheckerIssue } from "./types";

export type { CheckerEntry };

export interface RunCheckerInput {
  checkerId: string;
  round: number;
  text: string;
  claimIds: ReadonlySet<string>;
  loadCheckerPrompt: () => Promise<{ text: string; version: string }>;
  loadExtraSystem?: () => Promise<{ text: string; version: string }>;
  buildMessages: (lastError: string | null) => ChatMessage[];
}

async function defaultLoadBasePrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(SUBAGENTS_BASE_PROMPT_FILE);
}

interface SingleRunOutput {
  located: LocatedCheckerIssue[];
  model: string;
  fallback: boolean;
  cost: number;
  goodCost: number;
  attempts: number;
  durationMs: number;
  droppedQuotes: number;
}

async function runSingleAttemptCycle(params: {
  checkerId: string;
  slot: "A" | "B";
  label: string;
  system: string;
  buildMessages: (lastError: string | null) => ChatMessage[];
  text: string;
  claimIds: ReadonlySet<string>;
  quoteIndex: QuoteIndex;
  chat: ChatFn;
  extract: (raw: string) => string | null;
  onStepError?: (error: ValidationStepError) => void;
}): Promise<SingleRunOutput> {
  const startedAt = Date.now();
  let lastError: string | null = null;
  let lastDropped = 0;
  let totalCost = 0;
  let model = "";
  let usedFallback = false;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages: ChatMessage[] = [
      { role: "system", content: params.system },
      ...params.buildMessages(lastError),
    ];
    let llm;
    try {
      llm = await params.chat(messages);
    } catch (e) {
      const msg = (e as Error).message;
      params.onStepError?.(
        createStepError({
          step: params.checkerId as ValidationErrorStep,
          error: e,
          attempts: attempt,
          message: `${params.label}: ${msg}`,
          fatal: true,
          model: model || null,
        }),
      );
      throw e;
    }
    totalCost += llm.cost ?? 0;
    if (llm.model) model = llm.model;
    if (llm.fallback) usedFallback = true;

    const jsonText = params.extract(llm.text);
    if (!jsonText) {
      lastError = "ответ не содержит JSON-объект заключения";
      console.warn(`[validation/${params.label}] попытка ${attempt}: ${lastError}`);
      params.onStepError?.(
        createStepError({
          step: params.checkerId as ValidationErrorStep,
          code: "parse_schema_error",
          attempts: attempt,
          message: `${params.label}: ${lastError}`,
          fatal: attempt === RETRY_DEFAULTS.validateAttempts,
          model: model || null,
        }),
      );
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      lastError = "JSON заключения не парсится";
      console.warn(`[validation/${params.label}] попытка ${attempt}: ${lastError}`);
      params.onStepError?.(
        createStepError({
          step: params.checkerId as ValidationErrorStep,
          code: "parse_schema_error",
          attempts: attempt,
          message: `${params.label}: ${lastError}`,
          fatal: attempt === RETRY_DEFAULTS.validateAttempts,
          model: model || null,
        }),
      );
      continue;
    }
    const verdict = validateCheckerAnswer(parsed, params.text, params.claimIds, params.quoteIndex);
    lastDropped = verdict.droppedQuotes;
    if (verdict.ok) {
      return {
        located: verdict.value.located,
        model,
        fallback: usedFallback,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        attempts: attempt,
        durationMs: Date.now() - startedAt,
        droppedQuotes: verdict.droppedQuotes,
      };
    }
    lastError = verdict.error;
    console.warn(`[validation/${params.label}] попытка ${attempt}: невалидное заключение — ${verdict.error}`);
    params.onStepError?.(
      createStepError({
        step: params.checkerId as ValidationErrorStep,
        code: "parse_schema_error",
        attempts: attempt,
        message: `${params.label}: ${verdict.error}`,
        fatal: attempt === RETRY_DEFAULTS.validateAttempts,
        model: model || null,
      }),
    );
  }

  throw new Error(
    `${params.label}: не удалось получить валидное заключение после ${RETRY_DEFAULTS.validateAttempts} попыток (${lastError ?? "—"}; droppedQuotes=${lastDropped}, cost=${totalCost}, model=${model || "—"})`,
  );
}

export async function runChecker(
  input: RunCheckerInput,
  chat: CheckerDeps["chat"],
  deps: CheckerDeps = {},
): Promise<CheckerResult> {
  if (!chat) throw new Error(`${input.checkerId}: chat обязателен`);
  const loadBase = deps.loadBasePrompt ?? defaultLoadBasePrompt;
  const extract = deps.extractJsonObject ?? sharedExtractJsonObject;

  const base = await loadBase();
  const specific = await input.loadCheckerPrompt();

  const extra = input.loadExtraSystem ? await input.loadExtraSystem() : null;
  const system = extra
    ? `${base.text}\n\n---\n\n${extra.text}\n\n---\n\n${specific.text}`
    : `${base.text}\n\n---\n\n${specific.text}`;

  const quoteIndex = buildQuoteIndex(input.text);
  const chatB = deps.chatB ?? chat;

  const [resA, resB] = await Promise.all([
    runSingleAttemptCycle({
      checkerId: input.checkerId,
      slot: "A",
      label: `${input.checkerId}/A`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat,
      extract,
      onStepError: deps.onStepError,
    }),
    runSingleAttemptCycle({
      checkerId: input.checkerId,
      slot: "B",
      label: `${input.checkerId}/B`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat: chatB,
      extract,
      onStepError: deps.onStepError,
    }),
  ]);

  const mergedIssues = mergeEnsembleIssues(input.checkerId, input.text, resA.located, resB.located);

  return {
    conclusion: {
      score: computeCheckerScore(input.checkerId, mergedIssues),
      issues: mergedIssues,
    },
    model: `${resA.model || "—"} + ${resB.model || "—"}`,
    fallback: resA.fallback || resB.fallback,
    cost: resA.cost + resB.cost,
    goodCost: resA.goodCost + resB.goodCost,
    promptVersion: specific.version,
    basePromptVersion: base.version,
    attempts: resA.attempts + resB.attempts,
    droppedQuotes: resA.droppedQuotes + resB.droppedQuotes,
  };
}

export function toCheckerEntry(input: { checkerId: string; round: number }, result: CheckerResult): CheckerEntry {
  return {
    checkerId: input.checkerId,
    round: input.round,
    score: result.conclusion.score,
    issues: result.conclusion.issues,
    metrics: {},
    model: result.model || null,
    promptVersion: result.promptVersion,
    basePromptVersion: result.basePromptVersion,
    attempts: result.attempts,
    droppedQuotes: result.droppedQuotes,
    error: null,
  };
}
