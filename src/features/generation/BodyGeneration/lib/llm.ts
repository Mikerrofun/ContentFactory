// LLM-клиент генерации: текстовое завершение. Основная модель → фоллбэк.
// Primary: withRetry(3). Fallback: тоже withRetry(3) + контекст ошибок основной модели.
import { withRetry } from "@/shared/lib/net/with-retry";
import { GEN } from "../config/models.config";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./chat-types";
import { chatText } from "./openrouter";

function buildChat(model: string, temperature: number, maxTokens?: number): ChatFn {
  return (messages) => chatText(messages, { model, temperature, maxTokens });
}

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? GEN.temperature;
  const maxTokens = deps.maxTokens;
  const model = deps.model ?? GEN.model;
  const fallbackModel = deps.fallbackModel ?? GEN.fallbackModel;
  const p = deps.primary ?? buildChat(model, temperature, maxTokens);
  const f = deps.fallback ?? buildChat(fallbackModel, temperature, maxTokens);

  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500 });
    return { text: r.text, model, fallback: false };
  } catch (err) {
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[generation] основная модель ${model} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${model} не ответила после 3 попыток: ${reason}. Выполни задачу.` },
    ];
    const r = await withRetry(() => f(fallbackMessages), { attempts: 3, backoffMs: 1500 });
    return { text: r.text, model: fallbackModel, fallback: true };
  }
}