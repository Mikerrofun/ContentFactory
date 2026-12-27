// Eval-клиент: паттерн chatJSONWithFallback (primary DeepSeek 1214 → fallback GLM),
// читает ОТДЕЛЬНЫЙ ключ OPENROUTER_API_KEY_EVALKIT.
// onCost гарантирует учёт сгоревших попыток primary (пустой ответ, finish_reason=length, битый JSON)
// при переходе на следующего провайдера или fallback — строго без двойного сложения.
import { RETRY_DEFAULTS } from "../../../shared/lib/net/with-retry";
import { runProviderFallback, singleProviderRoute } from "../../../shared/lib/net/provider-fallback";
import { chatText } from "../../../shared/lib/llm/openrouter";
import { getFallback, getPrimary } from "../../../config/model-registry";
import type { ChatJSONOptions, ChatMessage } from "../../../scripts/chunking/lib/llm/types";
import { JUDGE_FALLBACK_MODEL, JUDGE_MAX_TOKENS, JUDGE_MODEL } from "./config";

function stripFences(text: string): string {
  const t = text.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
}

export interface EvalChatResult<T> {
  data: T;
  cost: number;
}

export interface EvalChatJSONOptions extends ChatJSONOptions {
  onCost?: (cost: number) => void;
}

// Один запрос к OpenRouter через общий SSE-транспорт (TTFT/Idle), строгий JSON, ключ EVALKIT.
export async function evalChatJSON<T = unknown>(
  messages: ChatMessage[],
  opts: EvalChatJSONOptions = {},
): Promise<EvalChatResult<T>> {
  const apiKey = process.env.OPENROUTER_API_KEY_EVALKIT;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY_EVALKIT не задан");

  const maxTokens = opts.maxTokens ?? JUDGE_MAX_TOKENS;
  const res = await chatText(messages, {
    model: opts.model,
    temperature: opts.temperature ?? 0,
    maxTokens,
    responseFormat: { type: "json_object" },
    provider: opts.provider,
    signal: opts.signal,
    apiKey,
    onCost: opts.onCost,
  });

  // chatText вызывает onCost только при throw (пустой ответ/обрезка); для вернувшегося ответа
  // фиксируем cost здесь до JSON.parse, чтобы битый JSON тоже попал в расходы ровно 1 раз.
  const cost = res.cost ?? 0;
  if (cost > 0) opts.onCost?.(cost);

  try {
    return { data: JSON.parse(stripFences(res.text)) as T, cost };
  } catch {
    throw new Error(`OpenRouter(eval): ответ не JSON: ${res.text.slice(0, 200)}`);
  }
}

export type EvalChatJSONFn = (messages: ChatMessage[], opts?: EvalChatJSONOptions) => Promise<EvalChatResult<unknown>>;

const PRIMARY_PROVIDER = getPrimary("retrieve").provider;
const FALLBACK_PROVIDER = getFallback("retrieve").provider;

async function runEvalModel<T>(
  model: string,
  route: ReturnType<typeof getPrimary>["provider"],
  chatFn: EvalChatJSONFn | undefined,
  messages: ChatMessage[],
  opts: EvalChatJSONOptions,
): Promise<EvalChatResult<T>> {
  if (chatFn) {
    const r = (await chatFn(messages, opts)) as EvalChatResult<T>;
    if (r.cost > 0) opts.onCost?.(r.cost);
    return r;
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

export interface EvalChatOutcome<T> {
  data: T;
  model: string;
  fallback: boolean;
  cost: number;
  goodCost: number;
  wastedCost: number;
}

// Primary (все провайдеры по одному) → fallback-модель (тоже по одному) → throw наверх.
// Суммирует все реально потраченные деньги primary + fallback через локальный onCost без двойного сложения.
export async function evalChatJSONWithFallback<T = unknown>(
  messages: ChatMessage[],
  opts: EvalChatJSONOptions = {},
  deps: EvalFallbackDeps = {},
): Promise<EvalChatOutcome<T>> {
  let totalCost = 0;
  const trackCost = (c: number) => {
    if (Number.isFinite(c) && c > 0) {
      totalCost += c;
      opts.onCost?.(c);
    }
  };
  const trackedOpts: EvalChatJSONOptions = { ...opts, onCost: trackCost };

  let primaryError: Error;
  try {
    const r = await runEvalModel<T>(JUDGE_MODEL, PRIMARY_PROVIDER, deps.primary, messages, trackedOpts);
    const finalTotal = totalCost > 0 ? totalCost : r.cost;
    const goodCost = Math.min(finalTotal, Math.max(0, r.cost));
    const wastedCost = Math.max(0, finalTotal - goodCost);
    return { data: r.data, model: JUDGE_MODEL, fallback: false, cost: finalTotal, goodCost, wastedCost };
  } catch (err) {
    primaryError = err instanceof Error ? err : new Error(String(err));
    // Если DI primary-мок бросил ошибку с полем cost, учитываем сгоревшую цену primary.
    const errCost = typeof (err as { cost?: unknown }).cost === "number" ? (err as { cost: number }).cost : 0;
    if (errCost > 0 && deps.primary) trackCost(errCost);
  }

  const reason = primaryError.message.slice(0, 300);
  console.error(`[eval] основная модель ${JUDGE_MODEL} недоступна: ${reason}`);
  const fallbackMessages: ChatMessage[] = [
    ...messages,
    {
      role: "user",
      content: deps.primary
        ? `Основная модель ${JUDGE_MODEL} не ответила: ${reason}. Выполни задачу и верни строго JSON.`
        : `Основная модель ${JUDGE_MODEL} не ответила после перебора провайдеров: ${reason}. Выполни задачу и верни строго JSON.`,
    },
  ];
  try {
    const r = await runEvalModel<T>(JUDGE_FALLBACK_MODEL, FALLBACK_PROVIDER, deps.fallback, fallbackMessages, trackedOpts);
    const finalTotal = totalCost > 0 ? totalCost : r.cost;
    const goodCost = Math.min(finalTotal, Math.max(0, r.cost));
    const wastedCost = Math.max(0, finalTotal - goodCost);
    return { data: r.data, model: JUDGE_FALLBACK_MODEL, fallback: true, cost: finalTotal, goodCost, wastedCost };
  } catch (fbErr) {
    const fbErrCost = typeof (fbErr as { cost?: unknown }).cost === "number" ? (fbErr as { cost: number }).cost : 0;
    if (fbErrCost > 0 && deps.fallback) trackCost(fbErrCost);
    const wrapped = fbErr instanceof Error ? fbErr : new Error(String(fbErr));
    (wrapped as Error & { cost?: number }).cost = totalCost;
    throw wrapped;
  }
}
