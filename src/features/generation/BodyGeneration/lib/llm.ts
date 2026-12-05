// LLM-клиент генерации: текстовое завершение. Основная модель → фоллбэк.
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
  const p = deps.primary ?? buildChat(GEN.model, temperature, maxTokens);
  const f = deps.fallback ?? buildChat(GEN.fallbackModel, temperature, maxTokens);

  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500 });
    return { text: r.text, model: GEN.model, fallback: false };
  } catch (err) {
    console.error(`[generation] основная модель ${GEN.model} недоступна: ${(err as Error).message}`);
    const r = await f(messages);
    return { text: r.text, model: GEN.fallbackModel, fallback: true };
  }
}