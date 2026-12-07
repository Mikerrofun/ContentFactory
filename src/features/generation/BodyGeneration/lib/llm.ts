// LLM-клиент генерации: текстовое завершение. Основная модель → фоллбэк.
// Primary: withRetry(3, backoff 750ms). Fallback: одна попытка (без withRetry) + контекст ошибок.
// signal (опц.) — общий дедлайн/отмена прогона: при abort все вызовы падают быстро (AbortError,
// не ретраится) → шаг/generation завершается ошибкой, а не висит.
import { withRetry } from "@/shared/lib/net/with-retry";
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
): ChatFn {
  return (messages) => chatText(messages, { model, temperature, maxTokens, provider, signal });
}

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? GEN.temperature;
  const maxTokens = deps.maxTokens;
  const signal = deps.signal;
  // Модель + прибитый провайдер — из реестра по кейсу (по умолчанию generation).
  const spec = getCase(deps.case ?? "generation");
  const model = deps.model ?? spec.primary.model;
  const fallbackModel = deps.fallbackModel ?? spec.fallback.model;
  const p = deps.primary ?? buildChat(model, temperature, maxTokens, spec.primary.provider, signal);
  const f = deps.fallback ?? buildChat(fallbackModel, temperature, maxTokens, spec.fallback.provider, signal);

  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 750, signal });
    console.log(`[generation] ${model} ответил (cost=${r.cost ?? 0})`);
    return { text: r.text, model, fallback: false, cost: r.cost };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[generation] основная модель ${model} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${model} не ответила после 3 попыток: ${reason}. Выполни задачу.` },
    ];
    console.warn(`[generation] пробуем fallback ${fallbackModel} (кейс ${deps.case ?? "generation"})`);
    try {
      // Одна попытка: не умножаем вызовы (primary уже отработал 3 попытки).
      const r = await f(fallbackMessages);
      console.warn(`[generation] fallback ${fallbackModel} ответил (cost=${r.cost ?? 0})`);
      return { text: r.text, model: fallbackModel, fallback: true, cost: r.cost };
    } catch (fbErr) {
      const fbReason = (fbErr as Error).message.slice(0, 300);
      console.error(`[generation] fallback ${fallbackModel} тоже недоступен: ${fbReason}`);
      throw fbErr;
    }
  }
}
