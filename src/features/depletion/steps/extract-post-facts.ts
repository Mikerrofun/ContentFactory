// Шаг 2 Depletion: LLM-извлечение 5–12 атомарных фактов из finalBody с Zod-валидацией и честным onCost.
import { z } from "zod";
import { chatWithFallback } from "@/shared/lib/llm";
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn, ChatMessage } from "@/shared/lib/llm/types";
import {
  DEPLETION_MODEL_CASE,
  DEPLETION_TEMPERATURE,
  POST_FACTS_MAX,
  POST_FACTS_MIN,
} from "../config/depletion.config";
import { loadPostFactsPrompt } from "../lib/prompts";
import type { StepRunFailureInfo } from "../types/depletion.types";

const postFactsSchema = z.object({
  facts: z.array(z.string()),
});

export interface ExtractPostFactsResult {
  facts: string[];
  costEntry: StepCostEntry;
}

export interface ExtractPostFactsDeps {
  signal?: AbortSignal;
  chat?: ChatFn;
  loadPrompt?: () => Promise<string>;
}

function normalizeUniqueFacts(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function attachStepFailureInfo(err: unknown, info: StepRunFailureInfo): Error {
  const wrapped = err instanceof Error ? err : new Error(String(err));
  (wrapped as Error & { depletionStepInfo?: StepRunFailureInfo }).depletionStepInfo = info;
  return wrapped;
}

export async function extractPostFacts(
  finalBody: string,
  deps: ExtractPostFactsDeps = {},
): Promise<ExtractPostFactsResult> {
  const startedAt = Date.now();
  const systemPrompt = await (deps.loadPrompt ?? loadPostFactsPrompt)();

  let totalCost = 0;
  let attempts = 0;
  let model: string | null = null;
  let usedFallback = false;
  let lastError = "неизвестная ошибка";
  let lastAssistantText: string | null = null;

  const addCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) totalCost += c;
  };

  // При DI-моке deps.chat onCost не вызывается внутри chatWithFallback — добавляем cost вручную.
  const chat: ChatFn =
    deps.chat ??
    ((messages) =>
      chatWithFallback(messages, {
        case: DEPLETION_MODEL_CASE,
        temperature: DEPLETION_TEMPERATURE,
        responseFormat: { type: "json_object" },
        signal: deps.signal,
        onCost: addCost,
      }));

  const baseMessages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        `Извлеки ${POST_FACTS_MIN}–${POST_FACTS_MAX} атомарных фактов из текста поста ниже.`,
        "Верни СТРОГО JSON {\"facts\": [\"...\"]}.",
        "",
        "ТЕКСТ ПОСТА:",
        finalBody,
      ].join("\n"),
    },
  ];

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    attempts = attempt;
    if (deps.signal?.aborted) {
      throw attachStepFailureInfo(new DOMException("Aborted", "AbortError"), {
        attempts,
        model,
        costEntry: buildStepCostEntry({
          totalCost,
          goodCost: 0,
          model,
          fallback: usedFallback,
          attempts,
          durationMs: Date.now() - startedAt,
        }),
      });
    }

    const messages: ChatMessage[] =
      attempt === 1 || lastAssistantText === null
        ? baseMessages
        : [
            ...baseMessages,
            { role: "assistant", content: lastAssistantText },
            {
              role: "user",
              content: `Прошлый ответ не прошёл проверку: ${lastError}. Верни СТРОГО JSON {"facts": ["..."]} (${POST_FACTS_MIN}–${POST_FACTS_MAX} уникальных непустых фактов).`,
            },
          ];

    let llm;
    try {
      llm = await chat(messages);
    } catch (err) {
      lastAssistantText = null;
      lastError = (err as Error).message;
      if (deps.signal?.aborted || attempt >= RETRY_DEFAULTS.validateAttempts) {
        throw attachStepFailureInfo(err, {
          attempts,
          model,
          costEntry: buildStepCostEntry({
            totalCost,
            goodCost: 0,
            model,
            fallback: usedFallback,
            attempts,
            durationMs: Date.now() - startedAt,
          }),
        });
      }
      continue;
    }

    lastAssistantText = llm.text;

    if (deps.chat) addCost(llm.cost ?? 0);
    if (llm.model) model = llm.model;
    if (llm.fallback) usedFallback = true;

    const jsonText = extractJsonObject(llm.text);
    if (!jsonText) {
      lastError = "не найден JSON-объект в ответе";
      continue;
    }

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(jsonText);
    } catch {
      lastError = "невалидный JSON";
      continue;
    }

    const checked = postFactsSchema.safeParse(parsedRaw);
    if (!checked.success) {
      lastError = checked.error.message;
      continue;
    }

    const unique = normalizeUniqueFacts(checked.data.facts);
    if (unique.length === 0) {
      lastError = "массив facts пуст после фильтрации пустых/дублей";
      continue;
    }

    // Если фактов меньше минимума — запрашиваем повтор; на последней попытке принимаем >= 1,
    // чтобы очень короткие посты не роняли расчёт износа.
    if (unique.length < POST_FACTS_MIN && attempt < RETRY_DEFAULTS.validateAttempts) {
      lastError = `получено только ${unique.length} фактов (нужно ${POST_FACTS_MIN}–${POST_FACTS_MAX})`;
      continue;
    }

    const facts = unique.length > POST_FACTS_MAX ? unique.slice(0, POST_FACTS_MAX) : unique;
    if (unique.length > POST_FACTS_MAX) {
      console.warn(
        `[depletion] post_facts: извлечено ${unique.length} фактов (> ${POST_FACTS_MAX}), обрезано до ${POST_FACTS_MAX}`,
      );
    }
    if (unique.length < POST_FACTS_MIN) {
      console.warn(`[depletion] post_facts: принято ${facts.length} фактов (< ${POST_FACTS_MIN}) на последней попытке`);
    }

    return {
      facts,
      costEntry: buildStepCostEntry({
        totalCost,
        goodCost: llm.cost ?? 0,
        model,
        fallback: usedFallback,
        attempts,
        durationMs: Date.now() - startedAt,
      }),
    };
  }

  throw attachStepFailureInfo(
    new Error(`post_facts: невалидный ответ после ${RETRY_DEFAULTS.validateAttempts} попыток: ${lastError}`),
    {
      attempts,
      model,
      costEntry: buildStepCostEntry({
        totalCost,
        goodCost: 0,
        model,
        fallback: usedFallback,
        attempts,
        durationMs: Date.now() - startedAt,
      }),
    },
  );
}
