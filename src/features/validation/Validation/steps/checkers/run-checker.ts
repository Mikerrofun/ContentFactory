// Общий раннер субагентов-чекеров: base-промт субагентов + специфичный промт агента ->
// (при CHECKER_ENSEMBLE_ENABLED) x2 параллельных прогона на разных моделях -> простое
// сложение resA.issues + resB.issues кодом -> computeCheckerScore -> заключение.
// После всех ретраев без валидного заключения раннер БРОСАЕТ (не error-entry): пустых
// заключений дальше не уходит, а оркестратор/пайплайн изолируют падение шага целиком.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject as sharedExtractJsonObject } from "@/shared/lib/extract-json";
import {
  CHECKER_ENSEMBLE_ENABLED,
  SUBAGENTS_BASE_PROMPT_FILE,
} from "../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";
import { buildQuoteIndex, type QuoteIndex } from "../analyst/validate";
import { validateCheckerAnswer } from "./validate";
import { computeCheckerScore } from "./score";
import type { ChatFn, ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerDeps, CheckerEntry, CheckerIssue, CheckerResult } from "./types";

// CheckerEntry реэкспортируется для обратной совместимости импортов шага groundedness.
export type { CheckerEntry };

export interface RunCheckerInput {
  checkerId: string;
  round: number;
  // Проверяемый текст (цитаты находок привязываются к нему).
  text: string;
  // Реестр утверждений паспорта: claimId находок валидируется по нему.
  claimIds: ReadonlySet<string>;
  // Специфичный промт чекера из ValidationFiles.
  loadCheckerPrompt: () => Promise<{ text: string; version: string }>;
  // Третья часть system (только compliance: полный GUARDRAILS из PromptGenerationsFiles).
  // Без неё system = base + специфичный, как у groundedness.
  loadExtraSystem?: () => Promise<{ text: string; version: string }>;
  // Билдер user-сообщения чекера; lastError — текст ошибки предыдущей попытки.
  buildMessages: (lastError: string | null) => ChatMessage[];
}

async function defaultLoadBasePrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(SUBAGENTS_BASE_PROMPT_FILE);
}

interface SingleRunOutput {
  issues: CheckerIssue[];
  model: string;
  cost: number;
  attempts: number;
  droppedQuotes: number;
}

async function runSingleAttemptCycle(params: {
  label: string;
  system: string;
  buildMessages: (lastError: string | null) => ChatMessage[];
  text: string;
  claimIds: ReadonlySet<string>;
  quoteIndex: QuoteIndex;
  chat: ChatFn;
  extract: (raw: string) => string | null;
}): Promise<SingleRunOutput> {
  let lastError: string | null = null;
  let lastDropped = 0;
  let totalCost = 0;
  let model = "";

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages: ChatMessage[] = [
      { role: "system", content: params.system },
      ...params.buildMessages(lastError),
    ];
    const llm = await params.chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.model) model = llm.model;

    const jsonText = params.extract(llm.text);
    if (!jsonText) {
      lastError = "ответ не содержит JSON-объект заключения";
      console.warn(`[validation/${params.label}] попытка ${attempt}: ${lastError}`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      lastError = "JSON заключения не парсится";
      console.warn(`[validation/${params.label}] попытка ${attempt}: ${lastError}`);
      continue;
    }
    const verdict = validateCheckerAnswer(parsed, params.text, params.claimIds, params.quoteIndex);
    lastDropped = verdict.droppedQuotes;
    if (verdict.ok) {
      return {
        issues: verdict.value.issues,
        model,
        cost: totalCost,
        attempts: attempt,
        droppedQuotes: verdict.droppedQuotes,
      };
    }
    lastError = verdict.error;
    console.warn(`[validation/${params.label}] попытка ${attempt}: невалидное заключение — ${verdict.error}`);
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
  const useEnsemble = deps.ensembleEnabled ?? CHECKER_ENSEMBLE_ENABLED;

  // Промты грузятся один раз до цикла; нет строки в ValidationFiles — ошибка шага
  // (фолбэка в коде нет, как у аналитика).
  const base = await loadBase();
  const specific = await input.loadCheckerPrompt();
  // Третья часть system — только у compliance (полный GUARDRAILS между base и специфичным).
  const extra = input.loadExtraSystem ? await input.loadExtraSystem() : null;
  const system = extra
    ? `${base.text}\n\n---\n\n${extra.text}\n\n---\n\n${specific.text}`
    : `${base.text}\n\n---\n\n${specific.text}`;

  const quoteIndex = buildQuoteIndex(input.text);

  if (!useEnsemble) {
    const single = await runSingleAttemptCycle({
      label: input.checkerId,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat,
      extract,
    });
    return {
      conclusion: {
        score: computeCheckerScore(input.checkerId, single.issues),
        issues: single.issues,
      },
      model: single.model,
      cost: single.cost,
      promptVersion: specific.version,
      basePromptVersion: base.version,
      attempts: single.attempts,
      droppedQuotes: single.droppedQuotes,
    };
  }

  // x2-ансамбль: два параллельных прогона (Слот A и Слот B), простое сложение находок кодом.
  const chatB = deps.chatB ?? chat;

  const [resA, resB] = await Promise.all([
    runSingleAttemptCycle({
      label: `${input.checkerId}/A`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat,
      extract,
    }),
    runSingleAttemptCycle({
      label: `${input.checkerId}/B`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat: chatB,
      extract,
    }),
  ]);

  const mergedIssues = [...resA.issues, ...resB.issues];

  return {
    conclusion: {
      score: computeCheckerScore(input.checkerId, mergedIssues),
      issues: mergedIssues,
    },
    model: `${resA.model || "—"} + ${resB.model || "—"}`,
    cost: resA.cost + resB.cost,
    promptVersion: specific.version,
    basePromptVersion: base.version,
    attempts: resA.attempts + resB.attempts,
    droppedQuotes: resA.droppedQuotes + resB.droppedQuotes,
  };
}

// Успешное заключение -> строка checks[] (метрики агент не возвращает: только score).
export function toCheckerEntry(input: { checkerId: string; round: number }, result: CheckerResult): CheckerEntry {
  return {
    checkerId: input.checkerId,
    round: input.round,
    score: result.conclusion.score,
    issues: result.conclusion.issues,
    metrics: {},
    model: result.model || null,
    cost: result.cost,
    promptVersion: result.promptVersion,
    basePromptVersion: result.basePromptVersion,
    attempts: result.attempts,
    droppedQuotes: result.droppedQuotes,
    error: null,
  };
}
