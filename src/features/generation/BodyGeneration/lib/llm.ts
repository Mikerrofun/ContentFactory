// LLM-клиент генерации: текстовое завершение. Основная модель → фоллбэк.
// Primary: withRetry(3). Fallback: тоже withRetry(3) + контекст ошибок основной модели.
// signal (опц.) — общий дедлайн/отмена прогона: при abort все вызовы падают быстро (AbortError,
// не ретраится) → шаг/generation завершается ошибкой, а не висит.
import { withRetry } from "@/shared/lib/net/with-retry";
import { getFallback, type ProviderRoute } from "@/config/model-registry";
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
  const model = deps.model ?? GEN.model;
  const signal = deps.signal;
  // Fallback-модель + прибитый провайдер — из реестра по кейсу (по умолчанию generation).
  const spec = getFallback(deps.case ?? "generation");
  const fallbackModel = deps.fallbackModel ?? spec.model;
  const p = deps.primary ?? buildChat(model, temperature, maxTokens, undefined, signal);
  const f = deps.fallback ?? buildChat(fallbackModel, temperature, maxTokens, spec.provider, signal);

  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500, signal });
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
    const r = await withRetry(() => f(fallbackMessages), { attempts: 3, backoffMs: 1500, signal });
    return { text: r.text, model: fallbackModel, fallback: true, cost: r.cost };
  }
}