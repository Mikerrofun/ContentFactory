// Шаг синтезатора валидации: сводит замечания всех 5 чекеров раунда в ValidationSummary.
// Fast-path: при 0 или 1 замечании LLM не вызывается (cost = 0).
// При отказе LLM после всех ретраев не роняет валидацию — возвращает кодовый fallback (degraded: true).
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject as sharedExtractJsonObject } from "@/shared/lib/extract-json";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import { SYNTHESIZER_PROMPT_FILE } from "../../config/validation.config";
import { splitParagraphs } from "../analyst/metrics";
import { buildQuoteIndex } from "../analyst/validate";
import { buildSynthesizerUserMessage, prepareSynthesizerInput } from "./input";
import { validateSynthesizerAnswer } from "./validate";
import { buildFallbackSummary } from "./fallback";
import type { SynthesizerDeps, SynthesizerInput, ValidationSummary } from "./types";

async function defaultLoadSynthesizerPrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(SYNTHESIZER_PROMPT_FILE);
}

export async function synthesizeValidation(
  input: SynthesizerInput,
  deps: SynthesizerDeps = {},
): Promise<ValidationSummary> {
  const round = input.round ?? 1;
  const items = prepareSynthesizerInput(input.text, input.checks);

  // Fast-path N === 0: LLM не вызывается.
  if (items.length === 0) {
    return {
      round,
      inputCount: 0,
      issues: [],
      dropped: [],
      degraded: false,
      error: null,
      model: null,
      cost: 0,
      goodCost: 0,
      promptVersion: null,
      attempts: 0,
    };
  }

  // Fast-path N === 1: дубли невозможны, упаковываем кодом без LLM.
  if (items.length === 1) {
    const only = items[0];
    return {
      round,
      inputCount: 1,
      issues: [
        {
          paragraph: only.paragraph,
          quote: only.quote,
          ...(only.claimId ? { claimId: only.claimId } : {}),
          checkers: [only.checkerId],
          severity: only.severity,
          agreedByBoth: Boolean(only.agreedByBoth),
          sourceIds: [only.id],
          reason: only.reason,
        },
      ],
      dropped: [],
      degraded: false,
      error: null,
      model: null,
      cost: 0,
      goodCost: 0,
      promptVersion: null,
      attempts: 0,
    };
  }

  const chat = deps.chat;
  if (!chat) {
    return buildFallbackSummary(items, {
      round,
      model: null,
      cost: 0,
      promptVersion: null,
      attempts: 0,
      error: "synthesizer: chat не передан",
    });
  }

  const loadPrompt = deps.loadSynthesizerPrompt ?? defaultLoadSynthesizerPrompt;
  const extract = deps.extractJsonObject ?? sharedExtractJsonObject;
  const paragraphCount = splitParagraphs(input.text).length;
  const quoteIndex = buildQuoteIndex(input.text);

  let promptVersion: string | null = null;
  let promptText = "";
  let totalCost = 0;
  let model: string | null = null;
  let attempts = 0;
  let lastError: string | null = null;

  try {
    const loaded = await loadPrompt();
    promptText = loaded.text;
    promptVersion = loaded.version;

    for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
      attempts = attempt;
      const messages: ChatMessage[] = [
        { role: "system", content: promptText },
        { role: "user", content: buildSynthesizerUserMessage(input.text, items, lastError) },
      ];
      const llm = await chat(messages);
      totalCost += llm.cost ?? 0;
      if (llm.model) model = llm.model;

      const jsonText = extract(llm.text);
      if (!jsonText) {
        lastError = "ответ синтезатора не содержит JSON-объект";
        console.warn(`[validation/synthesizer] попытка ${attempt}: ${lastError}`);
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        lastError = "JSON синтезатора не парсится";
        console.warn(`[validation/synthesizer] попытка ${attempt}: ${lastError}`);
        continue;
      }

      const verdict = validateSynthesizerAnswer(parsed, input.text, paragraphCount, items, quoteIndex);
      if (verdict.ok) {
        return {
          round,
          inputCount: items.length,
          issues: verdict.value.issues,
          dropped: verdict.value.dropped,
          degraded: false,
          error: null,
          model,
          cost: totalCost,
          goodCost: llm.cost ?? 0,
          promptVersion,
          attempts,
        };
      }

      lastError = verdict.error;
      console.warn(`[validation/synthesizer] попытка ${attempt}: невалидный ответ — ${verdict.error}`);
    }
  } catch (e) {
    lastError = (e as Error).message;
    console.warn(`[validation/synthesizer] ошибка выполнения: ${lastError}`);
  }

  return buildFallbackSummary(items, {
    round,
    model,
    cost: totalCost,
    promptVersion,
    attempts,
    error: lastError ?? `не удалось получить валидный JSON после ${RETRY_DEFAULTS.validateAttempts} попыток`,
  });
}

export * from "./types";
