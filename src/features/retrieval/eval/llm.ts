// Eval-клиент: паттерн chatJSONWithFallback (primary deepseek → fallback glm),
// но читает ОТДЕЛЬНЫЙ ключ OPENROUTER_API_KEY_EVALKIT (деньги judge — отдельно).
import { RetryableError, isRetryableStatus, withRetry } from "../../../shared/lib/net/with-retry";
import { getFallback, getPrimary } from "../../../config/model-registry";
import type { ChatJSONOptions, ChatMessage } from "../../../scripts/chunking/lib/llm/types";
import {
  JUDGE_ATTEMPTS,
  JUDGE_BACKOFF_MS,
  JUDGE_FALLBACK_MODEL,
  JUDGE_MAX_TOKENS,
  JUDGE_MODEL,
} from "./config";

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
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages,
      temperature: opts.temperature ?? 0,
      max_tokens: opts.maxTokens ?? JUDGE_MAX_TOKENS,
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
const defaultPrimary: EvalChatJSONFn = (messages, opts) =>
  evalChatJSON(messages, { ...opts, model: JUDGE_MODEL, provider: PRIMARY_PROVIDER });
const defaultFallback: EvalChatJSONFn = (messages, opts) =>
  evalChatJSON(messages, { ...opts, model: JUDGE_FALLBACK_MODEL, provider: FALLBACK_PROVIDER });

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

// Primary через withRetry(3) → fallback через withRetry(3) + контекст ошибок → throw наверх (ловиOrchestrator).
export async function evalChatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: ChatJSONOptions = {},
  deps: EvalFallbackDeps = {},
): Promise<EvalChatOutcome<T>> {
  const primary = deps.primary ?? defaultPrimary;
  const fallback = deps.fallback ?? defaultFallback;

  try {
    const r = (await withRetry(() => primary(messages, opts), {
      attempts: JUDGE_ATTEMPTS,
      backoffMs: JUDGE_BACKOFF_MS,
    })) as EvalChatResult<T>;
    return { data: r.data, model: JUDGE_MODEL, fallback: false, cost: r.cost };
  } catch (err) {
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[eval] основная модель ${JUDGE_MODEL} недоступна: ${reason}`);
    // Fallback получает копию сообщений + контекст ошибки (обычный user-message, JSON-контракт не ломает).
    const fallbackMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: `Основная модель ${JUDGE_MODEL} не ответила после ${JUDGE_ATTEMPTS} попыток: ${reason}. Выполни задачу и верни строго JSON.` },
    ];
    const r = (await withRetry(() => fallback(fallbackMessages, opts), {
      attempts: JUDGE_ATTEMPTS,
      backoffMs: JUDGE_BACKOFF_MS,
    })) as EvalChatResult<T>;
    return { data: r.data, model: JUDGE_FALLBACK_MODEL, fallback: true, cost: r.cost };
  }
}
