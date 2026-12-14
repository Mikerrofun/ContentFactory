// Общий раннер субагентов-чекеров: base-промт субагентов + специфичный промт агента ->
// validate-retry цикл (паттерн аналитика/судьи) -> заключение. После всех ретраев без
// валидного заключения раннер БРОСАЕТ (не error-entry): пустых заключений дальше не уходит,
// а оркестратор/пайплайн изолируют падение шага целиком.
// Base-промт получают только субагенты-чеки (и позже синтезатор): единый стиль заключений
// нужен тому, кто их потом сводит и проверяет (квалификатор). Аналитику он не даётся.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject as sharedExtractJsonObject } from "@/shared/lib/extract-json";
import { SUBAGENTS_BASE_PROMPT_FILE } from "../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";
import { buildQuoteIndex } from "../analyst/validate";
import { validateCheckerAnswer } from "./validate";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerDeps, CheckerEntry, CheckerResult } from "./types";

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

export async function runChecker(
  input: RunCheckerInput,
  chat: CheckerDeps["chat"],
  deps: CheckerDeps = {},
): Promise<CheckerResult> {
  if (!chat) throw new Error(`${input.checkerId}: chat обязателен`);
  const loadBase = deps.loadBasePrompt ?? defaultLoadBasePrompt;
  const extract = deps.extractJsonObject ?? sharedExtractJsonObject;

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
  let lastError: string | null = null;
  let lastDropped = 0;
  let totalCost = 0;
  let model = "";

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages: ChatMessage[] = [
      { role: "system", content: system },
      ...input.buildMessages(lastError),
    ];
    const llm = await chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.model) model = llm.model;

    const jsonText = extract(llm.text);
    if (!jsonText) {
      lastError = "ответ не содержит JSON-объект заключения";
      console.warn(`[validation/${input.checkerId}] попытка ${attempt}: ${lastError}`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      lastError = "JSON заключения не парсится";
      console.warn(`[validation/${input.checkerId}] попытка ${attempt}: ${lastError}`);
      continue;
    }
    const verdict = validateCheckerAnswer(parsed, input.text, input.claimIds, quoteIndex);
    lastDropped = verdict.droppedQuotes;
    if (verdict.ok) {
      return {
        conclusion: verdict.value,
        model,
        cost: totalCost,
        promptVersion: specific.version,
        basePromptVersion: base.version,
        attempts: attempt,
        droppedQuotes: verdict.droppedQuotes,
      };
    }
    lastError = verdict.error;
    console.warn(`[validation/${input.checkerId}] попытка ${attempt}: невалидное заключение — ${verdict.error}`);
  }

  // После всех ретраев валидного заключения нет — дальше пустое заключение не отдаём:
  // шаг валидации обязан упасть целиком (см. оркестратор), а не продолжиться по пустоте.
  throw new Error(
    `${input.checkerId}: не удалось получить валидное заключение после ${RETRY_DEFAULTS.validateAttempts} попыток (${lastError ?? "—"}; droppedQuotes=${lastDropped}, cost=${totalCost}, model=${model || "—"})`,
  );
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
