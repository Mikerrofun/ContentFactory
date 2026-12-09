// primary → fallback → fallback2; на каждой модели withRetry (дефолт shared).
import { RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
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

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? GEN.temperature;
  const maxTokens = deps.maxTokens;
  const signal = deps.signal;
  const responseFormat = deps.responseFormat;
  const attempts = deps.retryAttempts ?? RETRY_DEFAULTS.attempts;
  const modelCase = deps.case ?? "generation";
  // Модель + прибитый провайдер — из реестра по кейсу (по умолчанию generation).
  const spec = getCase(modelCase);
  const model = deps.model ?? spec.primary.model;
  const fallbackModel = deps.fallbackModel ?? spec.fallback.model;
  const p = deps.primary ?? buildChat(model, temperature, maxTokens, spec.primary.provider, signal, responseFormat);
  const f = deps.fallback ?? buildChat(fallbackModel, temperature, maxTokens, spec.fallback.provider, signal, responseFormat);

  try {
    const r = await withRetry(() => p(messages), { attempts, signal });
    console.log(`[generation] ${model} ответил (cost=${r.cost ?? 0})`);
    return { text: r.text, model, fallback: false, cost: r.cost };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[generation] основная модель ${model} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${model} не ответила после ${attempts} попыток: ${reason}. Выполни задачу.` },
    ];
    console.warn(`[generation] пробуем fallback ${fallbackModel} (кейс ${modelCase})`);
    try {
      const r = await withRetry(() => f(fallbackMessages), { attempts, signal });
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
      const s = buildChat(secondModel, temperature, maxTokens, second.provider, signal, responseFormat);
      console.warn(`[generation] пробуем второй fallback ${secondModel} (кейс ${modelCase})`);
      try {
        const r = await withRetry(() => s(fallbackMessages), { attempts, signal });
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
