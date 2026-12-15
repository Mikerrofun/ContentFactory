// primary → fallback → fallback2; внутри каждой модели — перебор провайдеров.
// Плохой (пустой/не-JSON) ответ провайдера ведёт к СЛЕДУЮЩЕМУ провайдеру той же
// модели, а не к повторам того же провайдера. withRetry на провайдере — только
// для retryable HTTP/сетевых ошибок (дефолт shared).
import { RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { getCase, type ProviderRoute } from "@/config/model-registry";
import { GEN } from "../config/models.config";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./chat-types";
import { chatText } from "./openrouter";

function buildChat(
  model: string,
  temperature: number,
  maxTokens?: number,
  provider?: ProviderRoute,
  signal?: AbortSignal,
  responseFormat?: { type: "json_object" },
): ChatFn {
  return (messages) => chatText(messages, { model, temperature, maxTokens, provider, signal, responseFormat });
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
  const temperature = deps.temperature ?? GEN.temperature;
  const maxTokens = deps.maxTokens;
  const signal = deps.signal;
  const responseFormat = deps.responseFormat;
  const attempts = deps.retryAttempts ?? RETRY_DEFAULTS.attempts;
  const modelCase = deps.case ?? "generation";
  // Модель + прибитые провайдеры — из реестра по кейсу (по умолчанию generation).
  const spec = getCase(modelCase);
  const model = deps.model ?? spec.primary.model;
  const fallbackModel = deps.fallbackModel ?? spec.fallback.model;

  // Провайдерный фолбэк встроен прямо сюда, в основную ручку:
  // перебираем provider.order МОДЕЛИ по одному провайдеру за запрос.
  // Плохой (пустой/не-JSON) ответ или ошибка транспорта -> СЛЕДУЮЩИЙ провайдер
  // той же модели; только когда провайдеры модели исчерпаны, вызывающий код
  // переходит на следующую модель (fallback / fallback2 ниже).
  // DI primary/fallback (тесты) идут одним «провайдером» без слага, но с той же проверкой.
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
    let lastError: Error | null = null;

    for (const provider of queue) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      // Один провайдер за запрос: order сужаем до текущего слага.
      const singleRoute: ProviderRoute | undefined = provider && route
        ? { order: [provider], allow_fallbacks: route.allow_fallbacks }
        : route;
      try {
        const r = await withRetry(
          () => buildChat(specModel, temperature, maxTokens, singleRoute, signal, responseFormat)(msgs),
          { attempts, signal },
        );
        if (!isUsableChatResult(r, responseFormat)) {
          throw new Error(`ответ модели ${specModel} у провайдера ${provider || "—"} пуст или не является валидным JSON`);
        }
        return r;
      } catch (err) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(
          `[generation] ${specModel} провайдер ${provider || "—"} не дал валидного ответа: ${lastError.message.slice(0, 200)}`,
        );
      }
    }

    throw lastError ?? new Error(`модель ${specModel}: нет доступных провайдеров`);
  };

  try {
    const r = await runModel(model, spec.primary.provider, deps.primary, messages);
    console.log(`[generation] ${model} ответил (cost=${r.cost ?? 0})`);
    return { text: r.text, model, fallback: false, cost: r.cost };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[generation] основная модель ${model} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${model} не ответила на всех провайдерах: ${reason}. Выполни задачу.` },
    ];
    console.warn(`[generation] пробуем fallback ${fallbackModel} (кейс ${modelCase})`);
    try {
      const r = await runModel(fallbackModel, spec.fallback.provider, deps.fallback, fallbackMessages);
      console.warn(`[generation] fallback ${fallbackModel} ответил (cost=${r.cost ?? 0})`);
      return { text: r.text, model: fallbackModel, fallback: true, cost: r.cost };
    } catch (fbErr) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const fbReason = (fbErr as Error).message.slice(0, 300);
      console.error(`[generation] fallback ${fallbackModel} тоже недоступен: ${fbReason}`);
      // Третий уровень (если задан в реестре) — другая модель на другом провайдере.
      const second = spec.fallback2;
      if (!second) throw fbErr;
      const secondModel = second.model;
      console.warn(`[generation] пробуем второй fallback ${secondModel} (кейс ${modelCase})`);
      try {
        const r = await runModel(secondModel, second.provider, undefined, fallbackMessages);
        console.warn(`[generation] второй fallback ${secondModel} ответил (cost=${r.cost ?? 0})`);
        return { text: r.text, model: secondModel, fallback: true, cost: r.cost };
      } catch (secondErr) {
        const secondReason = (secondErr as Error).message.slice(0, 300);
        console.error(`[generation] второй fallback ${secondModel} тоже недоступен: ${secondReason}`);
        throw secondErr;
      }
    }
  }
}
