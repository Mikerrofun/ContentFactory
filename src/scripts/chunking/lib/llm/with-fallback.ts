import { RETRY_DEFAULTS, withRetry } from "../../../../shared/lib/net/with-retry";
import { runProviderFallback, singleProviderRoute } from "../../../../shared/lib/net/provider-fallback";
import { getFallback, getPrimary } from "../../../../config/model-registry";
import { LLM_FALLBACK_MODEL, LLM_MODEL } from "./config";
import { chatJSON } from "./openrouter";
import type { ChatJSONOptions, ChatJSONResult, ChatMessage } from "./types";

export type ChatJSONFn = (messages: ChatMessage[], opts?: ChatJSONOptions) => Promise<unknown>;

// Провайдеры — из реестра (кейс chunking), пин дешёвых провайдеров.
const PRIMARY_PROVIDER = getPrimary("chunking").provider;
const FALLBACK_PROVIDER = getFallback("chunking").provider;

async function runChunkModel<T>(
  model: string,
  route: ReturnType<typeof getPrimary>["provider"],
  chatFn: ChatJSONFn | undefined,
  messages: ChatMessage[],
  opts: ChatJSONOptions,
): Promise<T> {
  if (chatFn) {
    return (await withRetry(() => chatFn(messages, opts), { signal: opts.signal })) as T;
  }
  const { value } = await runProviderFallback(
    (provider) => chatJSON<T>(messages, { ...opts, model, provider: singleProviderRoute(route, provider) }),
    {
      model,
      provider: route,
      signal: opts.signal,
      retryAttempts: RETRY_DEFAULTS.attempts,
    },
  );
  return value;
}

export interface FallbackDeps {
  primary?: ChatJSONFn;
  fallback?: ChatJSONFn;
}

// Основная (все провайдеры по одному) → фоллбэк-модель (тоже по одному) → throw наверх.
// Провайдерная лесенка и фоллбэк — только на ошибках транспорта/JSON (пустой ответ,
// не-JSON); невалидный ответ схемы обрабатывает вызывающий run.ts своим validate-retry.
export async function chatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: ChatJSONOptions = {},
  deps: FallbackDeps = {},
): Promise<ChatJSONResult<T>> {
  let primaryError: Error;
  try {
    const data = await runChunkModel<T>(LLM_MODEL, PRIMARY_PROVIDER, deps.primary, messages, opts);
    return { data, model: LLM_MODEL, fallback: false };
  } catch (err) {
    primaryError = err instanceof Error ? err : new Error(String(err));
  }

  const reason = primaryError.message.slice(0, 300);
  console.error(`[llm] основная модель ${LLM_MODEL} недоступна: ${reason}`);
  // Fallback получает копию сообщений + контекст ошибки (не мутируем вход).
  const fallbackMessages: ChatMessage[] = [
    ...messages,
    {
      role: "user",
      content: deps.primary
        ? `Основная модель ${LLM_MODEL} не ответила: ${reason}. Выполни задачу и верни строго JSON.`
        : `Основная модель ${LLM_MODEL} не ответила после перебора провайдеров: ${reason}. Выполни задачу и верни строго JSON.`,
    },
  ];
  const data = await runChunkModel<T>(LLM_FALLBACK_MODEL, FALLBACK_PROVIDER, deps.fallback, fallbackMessages, opts);
  return { data, model: LLM_FALLBACK_MODEL, fallback: true };
}
