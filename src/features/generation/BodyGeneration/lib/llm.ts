// LLM-клиент генерации: текстовое завершение. Основная модель → фоллбэк.
import { withRetry } from "@/shared/lib/net/with-retry";
import { GEN } from "../config/models.config";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./chat-types";
import { chatText } from "./openrouter";

const primary: ChatFn = (messages) => chatText(messages, { model: GEN.model, temperature: GEN.temperature });
const fallback: ChatFn = (messages) => chatText(messages, { model: GEN.fallbackModel, temperature: GEN.temperature });

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const p = deps.primary ?? primary;
  const f = deps.fallback ?? fallback;

  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500 });
    return { text: r.text, model: GEN.model, fallback: false };
  } catch (err) {
    console.error(`[generation] основная модель ${GEN.model} недоступна: ${(err as Error).message}`);
    const r = await f(messages);
    return { text: r.text, model: GEN.fallbackModel, fallback: true };
  }
}