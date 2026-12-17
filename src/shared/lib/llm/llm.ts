// Общий оркестратор вызовов OpenRouter: primary → fallback → fallback2;
// внутри каждой модели — round-robin перебор провайдеров (без повтора подряд) + withRetry
// только для retryable HTTP/сетевых ошибок. Ошибки SSE-таймаута (TTFT/Idle) и пустого/не-JSON
// ответа сразу переводят запрос на следующего провайдера той же модели.
import { RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { getCase, type ProviderRoute } from "@/config/model-registry";
import { MODEL_PROVIDER_MAX_ATTEMPTS } from "./config";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./types";
import { chatText } from "./openrouter";
import { ReasoningLoopError } from "./reasoning-loop";

function defaultTemperature(): number {
  const n = Number(process.env.LLM_TEMPERATURE);
  return Number.isFinite(n) ? n : 0;
}

function buildChat(
  model: string,
  temperature: number,
  maxTokens?: number,
  provider?: ProviderRoute,
  signal?: AbortSignal,
  responseFormat?: { type: "json_object" },
  ttftTimeoutMs?: number,
  idleTimeoutMs?: number,
  apiKey?: string,
): ChatFn {
  return (messages) =>
    chatText(messages, {
      model,
      temperature,
      maxTokens,
      provider,
      signal,
      responseFormat,
      ttftTimeoutMs,
      idleTimeoutMs,
      apiKey,
    });
}

function isUsableChatResult(value: unknown, responseFormat?: { type: "json_object" }): boolean {
  if (!value || typeof value !== "object") return false;
  const text = (value as { text?: unknown }).text;
  if (typeof text !== "string" || !text.trim()) return false;
  if (!responseFormat) return true;
  const jsonText = extractJsonObject(text);
  if (!jsonText) return false;
  try {
    JSON.parse(jsonText);
    return true;
  } catch {
    return false;
  }
}

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? defaultTemperature();
  const maxTokens = deps.maxTokens;
  const signal = deps.signal;
  const responseFormat = deps.responseFormat;
  const ttftTimeoutMs = deps.ttftTimeoutMs;
  const idleTimeoutMs = deps.idleTimeoutMs;
  const apiKey = deps.apiKey;
  const attempts = deps.retryAttempts ?? RETRY_DEFAULTS.attempts;
  const modelCase = deps.case ?? "generation";
  const spec = getCase(modelCase);
  const model = deps.model ?? spec.primary.model;
  const fallbackModel = deps.fallbackModel ?? spec.fallback.model;

  const runModel = async (
    specModel: string,
    route: ProviderRoute | undefined,
    chatFn: ChatFn | undefined,
    msgs: ChatMessage[],
  ): Promise<ChatResult> => {
    if (chatFn) {
      const r = await withRetry(() => chatFn(msgs), { attempts, signal });
      if (!isUsableChatResult(r, responseFormat)) throw new Error(`ответ модели ${specModel} пуст или не является валидным JSON`);
      return r;
    }

    const providers = route?.order.filter(Boolean) ?? [];
    const queue = providers.length > 0 ? providers : [""];
    // При нескольких провайдерах обходим их по кругу (round-robin) до MODEL_PROVIDER_MAX_ATTEMPTS,
    // не повторяя одного и того же провайдера подряд (напр. A → B → A).
    const attemptQueue =
      queue.length > 1
        ? Array.from({ length: MODEL_PROVIDER_MAX_ATTEMPTS }, (_, i) => queue[i % queue.length])
        : queue;
    let lastError: Error | null = null;
    const loopedProviders = new Set<string>();

    for (const provider of attemptQueue) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (provider && loopedProviders.has(provider)) continue;
      const singleRoute: ProviderRoute | undefined = provider && route
        ? { order: [provider], allow_fallbacks: route.allow_fallbacks }
        : route;
      try {
        const r = await withRetry(
          () =>
            buildChat(
              specModel,
              temperature,
              maxTokens,
              singleRoute,
              signal,
              responseFormat,
              ttftTimeoutMs,
              idleTimeoutMs,
              apiKey,
            )(msgs),
          { attempts, signal },
        );
        if (!isUsableChatResult(r, responseFormat)) {
          throw new Error(`ответ модели ${specModel} у провайдера ${provider || "—"} пуст или не является валидным JSON`);
        }
        return r;
      } catch (err) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (err instanceof ReasoningLoopError && provider) {
          loopedProviders.add(provider);
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(
          `[llm] ${specModel} провайдер ${provider || "—"} не дал валидного ответа: ${lastError.message.slice(0, 200)}`,
        );
      }
    }

    throw lastError ?? new Error(`модель ${specModel}: нет доступных провайдеров`);
  };

  try {
    const r = await runModel(model, spec.primary.provider, deps.primary, messages);
    console.log(`[llm] ${model} ответил (cost=${r.cost ?? 0})`);
    return { text: r.text, model, fallback: false, cost: r.cost };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[llm] основная модель ${model} недоступна: ${reason}`);
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${model} не ответила на всех провайдерах: ${reason}. Выполни задачу.` },
    ];
    console.warn(`[llm] пробуем fallback ${fallbackModel} (кейс ${modelCase})`);
    try {
      const r = await runModel(fallbackModel, spec.fallback.provider, deps.fallback, fallbackMessages);
      console.warn(`[llm] fallback ${fallbackModel} ответил (cost=${r.cost ?? 0})`);
      return { text: r.text, model: fallbackModel, fallback: true, cost: r.cost };
    } catch (fbErr) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const fbReason = (fbErr as Error).message.slice(0, 300);
      console.error(`[llm] fallback ${fallbackModel} тоже недоступен: ${fbReason}`);
      const second = spec.fallback2;
      if (!second) throw fbErr;
      const secondModel = second.model;
      console.warn(`[llm] пробуем второй fallback ${secondModel} (кейс ${modelCase})`);
      try {
        const r = await runModel(secondModel, second.provider, undefined, fallbackMessages);
        console.warn(`[llm] второй fallback ${secondModel} ответил (cost=${r.cost ?? 0})`);
        return { text: r.text, model: secondModel, fallback: true, cost: r.cost };
      } catch (secondErr) {
        const secondReason = (secondErr as Error).message.slice(0, 300);
        console.error(`[llm] второй fallback ${secondModel} тоже недоступен: ${secondReason}`);
        throw secondErr;
      }
    }
  }
}
