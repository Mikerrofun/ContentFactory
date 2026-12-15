// Eval-клиент: паттерн chatJSONWithFallback (primary DeepSeek 1214 relace/fp4+deepinfra/fp8 → fallback GLM),
// но читает ОТДЕЛЬНЫЙ ключ OPENROUTER_API_KEY_EVALKIT (деньги judge — отдельно).
// Внутри каждой модели провайдеры перебираются по одному: пустой/не-JSON ответ
// провайдера ведёт к следующему провайдеру ТОЙ ЖЕ модели, и только потом — к fallback-модели.
import { RETRY_DEFAULTS, RetryableError, isRetryableStatus } from "../../../shared/lib/net/with-retry";
import { runProviderFallback, singleProviderRoute } from "../../../shared/lib/net/provider-fallback";
import { getFallback, getPrimary } from "../../../config/model-registry";
import type { ChatJSONOptions, ChatMessage } from "../../../scripts/chunking/lib/llm/types";
import { JUDGE_FALLBACK_MODEL, JUDGE_MAX_TOKENS, JUDGE_MODEL } from "./config";

interface OpenRouterChatResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  error?: { message?: string };
  usage?: { cost?: number };
}

// Снимаем markdown-обёртку, если модель вернула ```json … ```.
function stripFences(text: string): string {
  const t = text.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
}

// Ответ eval-клиента: данные + стоимость (USD; free-модель → 0).
export interface EvalChatResult<T> {
  data: T;
  cost: number;
}

// Один запрос к OpenRouter (OpenAI-совместимый), строгий JSON, ключ EVALKIT.
export async function evalChatJSON<T = unknown>(messages: ChatMessage[], opts: ChatJSONOptions = {}): Promise<EvalChatResult<T>> {
  const apiKey = process.env.OPENROUTER_API_KEY_EVALKIT;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY_EVALKIT не задан");

  const baseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const maxTokens = opts.maxTokens ?? JUDGE_MAX_TOKENS;
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages,
      temperature: opts.temperature ?? 0,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      ...(opts.provider ? { provider: opts.provider } : {}),
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    const status = res.status;
    if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter(eval) ${status}`, status);
    const body = await res.text().catch(() => "");
    throw new Error(`OpenRouter(eval) ${status}: ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as OpenRouterChatResponse;
  if (json.error) throw new Error(`OpenRouter(eval) error: ${json.error.message ?? "unknown"}`);

  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenRouter(eval): пустой ответ модели (проверь max_tokens/лимиты модели)");

  // Стоимость: usage.cost если есть (платные), иначе 0 (free-модели).
  const cost = typeof json.usage?.cost === "number" ? json.usage.cost : 0;

  try {
    return { data: JSON.parse(stripFences(content)) as T, cost };
  } catch {
    throw new Error(`OpenRouter(eval): ответ не JSON: ${content.slice(0, 200)}`);
  }
}

export type EvalChatJSONFn = (messages: ChatMessage[], opts?: ChatJSONOptions) => Promise<EvalChatResult<unknown>>;

// Провайдеры — из реестра (кейс retrieve), пин дешёвых провайдеров.
const PRIMARY_PROVIDER = getPrimary("retrieve").provider;
const FALLBACK_PROVIDER = getFallback("retrieve").provider;

async function runEvalModel<T>(
  model: string,
  route: ReturnType<typeof getPrimary>["provider"],
  chatFn: EvalChatJSONFn | undefined,
  messages: ChatMessage[],
  opts: ChatJSONOptions,
): Promise<EvalChatResult<T>> {
  if (chatFn) {
    return (await chatFn(messages, opts)) as EvalChatResult<T>;
  }
  const { value } = await runProviderFallback(
    (provider) =>
      evalChatJSON<T>(messages, { ...opts, model, provider: singleProviderRoute(route, provider) }),
    {
      model,
      provider: route,
      signal: opts.signal,
      retryAttempts: RETRY_DEFAULTS.attempts,
    },
  );
  return value;
}

export interface EvalFallbackDeps {
  primary?: EvalChatJSONFn;
  fallback?: EvalChatJSONFn;
}

// Ответ fallback-обёртки: данные + модель + стоимость (сумма по попыткам).
export interface EvalChatOutcome<T> {
  data: T;
  model: string;
  fallback: boolean;
  cost: number;
}

// Primary (все провайдеры по одному) → fallback-модель (тоже по одному) → throw наверх.
export async function evalChatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: ChatJSONOptions = {},
  deps: EvalFallbackDeps = {},
): Promise<EvalChatOutcome<T>> {
  let primaryError: Error;
  try {
    // DI primary (тесты) — одна попытка без провайдеров; реальный транспорт — лесенка провайдеров.
    const r = await runEvalModel<T>(JUDGE_MODEL, PRIMARY_PROVIDER, deps.primary, messages, opts);
    return { data: r.data, model: JUDGE_MODEL, fallback: false, cost: r.cost };
  } catch (err) {
    primaryError = err instanceof Error ? err : new Error(String(err));
  }

  const reason = primaryError.message.slice(0, 300);
  console.error(`[eval] основная модель ${JUDGE_MODEL} недоступна: ${reason}`);
  // Fallback получает копию сообщений + контекст ошибки (обычный user-message, JSON-контракт не ломает).
  const fallbackMessages: ChatMessage[] = [
    ...messages,
    {
      role: "user",
      content: deps.primary
        ? `Основная модель ${JUDGE_MODEL} не ответила: ${reason}. Выполни задачу и верни строго JSON.`
        : `Основная модель ${JUDGE_MODEL} не ответила после перебора провайдеров: ${reason}. Выполни задачу и верни строго JSON.`,
    },
  ];
  const r = await runEvalModel<T>(JUDGE_FALLBACK_MODEL, FALLBACK_PROVIDER, deps.fallback, fallbackMessages, opts);
  return { data: r.data, model: JUDGE_FALLBACK_MODEL, fallback: true, cost: r.cost };
}
