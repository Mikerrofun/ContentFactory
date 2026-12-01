// Eval-клиент: паттерн chatJSONWithFallback (primary ernie → fallback glm),
// но читает ОТДЕЛЬНЫЙ ключ OPENROUTER_API_KEY_EVALKIT (деньги judge — отдельно).
import { RetryableError, isRetryableStatus, withRetry } from "../../../shared/lib/net/with-retry";
import type { ChatJSONOptions, ChatJSONResult, ChatMessage } from "../../../scripts/chunking/lib/llm/types";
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
}

// Снимаем markdown-обёртку, если модель вернула ```json … ```.
function stripFences(text: string): string {
  const t = text.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
}

// Один запрос к OpenRouter (OpenAI-совместимый), строгий JSON, ключ EVALKIT.
export async function evalChatJSON<T = unknown>(messages: ChatMessage[], opts: ChatJSONOptions = {}): Promise<T> {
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

  try {
    return JSON.parse(stripFences(content)) as T;
  } catch {
    throw new Error(`OpenRouter(eval): ответ не JSON: ${content.slice(0, 200)}`);
  }
}

export type EvalChatJSONFn = (messages: ChatMessage[], opts?: ChatJSONOptions) => Promise<unknown>;

const defaultPrimary: EvalChatJSONFn = (messages, opts) => evalChatJSON(messages, { ...opts, model: JUDGE_MODEL });
const defaultFallback: EvalChatJSONFn = (messages, opts) => evalChatJSON(messages, { ...opts, model: JUDGE_FALLBACK_MODEL });

export interface EvalFallbackDeps {
  primary?: EvalChatJSONFn;
  fallback?: EvalChatJSONFn;
}

// Primary через withRetry(3) → fallback без ретраев → throw наверх (ловиOrchestrator).
export async function evalChatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: ChatJSONOptions = {},
  deps: EvalFallbackDeps = {},
): Promise<ChatJSONResult<T>> {
  const primary = deps.primary ?? defaultPrimary;
  const fallback = deps.fallback ?? defaultFallback;

  try {
    const data = (await withRetry(() => primary(messages, opts), {
      attempts: JUDGE_ATTEMPTS,
      backoffMs: JUDGE_BACKOFF_MS,
    })) as T;
    return { data, model: JUDGE_MODEL, fallback: false };
  } catch (err) {
    console.error(`[eval] основная модель ${JUDGE_MODEL} недоступна: ${(err as Error).message}`);
    const data = (await fallback(messages, opts)) as T;
    return { data, model: JUDGE_FALLBACK_MODEL, fallback: true };
  }
}