import { withRetry } from "../../../../shared/lib/net/with-retry";
import { getFallback, getPrimary } from "../../../../config/model-registry";
import { LLM_ATTEMPTS, LLM_BACKOFF_MS, LLM_FALLBACK_MODEL, LLM_MODEL } from "./config";
import { chatJSON } from "./openrouter";
import type { ChatJSONOptions, ChatJSONResult, ChatMessage } from "./types";

export type ChatJSONFn = (messages: ChatMessage[], opts?: ChatJSONOptions) => Promise<unknown>;

// Провайдеры — из реестра (кейс chunking), пин дешёвых провайдеров.
const PRIMARY_PROVIDER = getPrimary("chunking").provider;
const FALLBACK_PROVIDER = getFallback("chunking").provider;

const defaultPrimary: ChatJSONFn = (messages, opts) =>
  chatJSON(messages, { ...opts, model: LLM_MODEL, provider: PRIMARY_PROVIDER });
const defaultFallback: ChatJSONFn = (messages, opts) =>
  chatJSON(messages, { ...opts, model: LLM_FALLBACK_MODEL, provider: FALLBACK_PROVIDER });

export interface FallbackDeps {
  primary?: ChatJSONFn;
  fallback?: ChatJSONFn;
}

// Основная модель через withRetry(3) → фоллбэк через withRetry(3) + контекст ошибок → throw наверх.
// Ретраи и фоллбэк — только на ошибках транспорта/JSON; невалидный ответ
// (валидация схемы) обрабатывает вызывающий run.ts.
export async function chatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: ChatJSONOptions = {},
  deps: FallbackDeps = {},
): Promise<ChatJSONResult<T>> {
  const primary = deps.primary ?? defaultPrimary;
  const fallback = deps.fallback ?? defaultFallback;

  try {
    const data = (await withRetry(() => primary(messages, opts), {
      attempts: LLM_ATTEMPTS,
      backoffMs: LLM_BACKOFF_MS,
    })) as T;
    return { data, model: LLM_MODEL, fallback: false };
  } catch (err) {
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[llm] основная модель ${LLM_MODEL} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${LLM_MODEL} не ответила после ${LLM_ATTEMPTS} попыток: ${reason}. Выполни задачу и верни строго JSON.` },
    ];
    const data = (await withRetry(() => fallback(fallbackMessages, opts), {
      attempts: LLM_ATTEMPTS,
      backoffMs: LLM_BACKOFF_MS,
    })) as T;
    return { data, model: LLM_FALLBACK_MODEL, fallback: true };
  }
}
