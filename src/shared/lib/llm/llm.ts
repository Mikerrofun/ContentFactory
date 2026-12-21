// Общий оркестратор вызовов OpenRouter: primary → fallback → fallback2;
// внутри каждой модели — round-robin перебор провайдеров (без повтора подряд) + withRetry
// только для retryable HTTP/сетевых ошибок. Ошибки SSE-таймаута (TTFT/Idle) и пустого/не-JSON
// ответа сразу переводят запрос на следующего провайдера той же модели.
import { RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { getCase, type ModelCase, type ProviderRoute } from "@/config/model-registry";
import { CLAUDEHUB_MODELS, getClaudeHubChain, type ClaudeHubModel } from "@/config/claudehub-registry";
import { DEFAULT_MAX_TOKENS, MODEL_PROVIDER_MAX_ATTEMPTS, PROVIDER_MAX_TOKENS_CAP } from "./config";
import { getModelProfile } from "./model-profile-context";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./types";
import { chatText } from "./openrouter";
import { ReasoningLoopError } from "./reasoning-loop";

// Этапы, которые переключаются на Google AI Studio при профиле прогона "gemini".
// Все остальные этапы (и любые запуски без фронта) всегда работают на штатном OpenRouter.
const GEMINI_PROFILE_CASES = new Set<ModelCase>(["drafts", "analyst", "synthesizer", "regenerator", "punctuation", "title"]);
const GEMINI_PROFILE_MODELS = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"] as const;
// Для Google thinking-моделей: thinking-токены делят общий лимит max_tokens с текстом ответа
// и не стримятся в delta.reasoning, поэтому держим минимум 64k и увеличенный TTFT (только ветка gemini).
const GEMINI_MIN_MAX_TOKENS = 64_000;
const GEMINI_STREAM_TTFT_MS = 120_000;

// Профиль "claudehub" с фронта (тестовый): retrieve (EvalKit) остаётся на OpenRouter,
// остальные кейсы идут в ClaudeHub по per-case цепочке (см. claudehub-registry) без отката на OpenRouter.
const CLAUDEHUB_STREAM_TTFT_MS = 120_000;

// Если прокси не вернул usage.cost — оцениваем цену по per-model тарифу (вход/выход за 1M);
// нет usage → undefined (цена не считается).
function claudehubCostFromUsage(model: ClaudeHubModel, usage: ChatResult["usage"]): number | undefined {
  if (!usage) return undefined;
  const total = usage.promptTokens + usage.completionTokens;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const price = CLAUDEHUB_MODELS[model];
  const cost =
    (usage.promptTokens / 1_000_000) * price.inputPricePerMTok +
    (usage.completionTokens / 1_000_000) * price.outputPricePerMTok;
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}

function defaultTemperature(): number {
  const n = Number(process.env.LLM_TEMPERATURE);
  return Number.isFinite(n) ? n : 0;
}

function buildChat(
  model: string,
  temperature: number,
  maxTokens?: number,
  provider?: ProviderRoute,
  signal?: AbortSignal,
  responseFormat?: { type: "json_object" },
  ttftTimeoutMs?: number,
  idleTimeoutMs?: number,
  apiKey?: string,
  baseUrl?: string,
  reasoningEffort?: "minimal" | "low" | "medium" | "high",
  providerLabel?: string,
  onCost?: (cost: number) => void,
): ChatFn {
  return (messages) =>
    chatText(messages, {
      model,
      temperature,
      maxTokens,
      provider,
      signal,
      responseFormat,
      ttftTimeoutMs,
      idleTimeoutMs,
      apiKey,
      baseUrl,
      reasoningEffort,
      providerLabel,
      onCost,
    });
}

function isUsableChatResult(value: unknown, responseFormat?: { type: "json_object" }): boolean {
  if (!value || typeof value !== "object") return false;
  const text = (value as { text?: unknown }).text;
  if (typeof text !== "string" || !text.trim()) return false;
  if (!responseFormat) return true;
  const jsonText = extractJsonObject(text);
  if (!jsonText) return false;
  try {
    JSON.parse(jsonText);
    return true;
  } catch {
    return false;
  }
}

export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? defaultTemperature();
  const maxTokens = deps.maxTokens;
  const signal = deps.signal;
  const responseFormat = deps.responseFormat;
  const ttftTimeoutMs = deps.ttftTimeoutMs;
  const idleTimeoutMs = deps.idleTimeoutMs;
  const apiKey = deps.apiKey;
  const attempts = deps.retryAttempts ?? RETRY_DEFAULTS.attempts;
  const modelCase = deps.case ?? "generation";

  // Профиль "gemini" с фронта: drafts/analyst/synthesizer/regenerator/punctuation/title идут в Google-цепочку
  // с дефолтными ретраями withRetry и без отката на OpenRouter.
  if (getModelProfile() === "gemini" && GEMINI_PROFILE_CASES.has(modelCase) && !deps.primary) {
    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    if (!geminiApiKey) {
      throw new Error(`GEMINI_API_KEY не задан (профиль gemini, кейс ${modelCase})`);
    }
    const geminiBaseUrl = process.env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai";
    const geminiMaxTokens = Math.max(maxTokens ?? 0, GEMINI_MIN_MAX_TOKENS);
    const geminiTtftMs = ttftTimeoutMs ?? GEMINI_STREAM_TTFT_MS;
    const geminiReasoningEffort = modelCase === "drafts" ? "medium" : "high";
    let lastError: Error | null = null;
    for (let i = 0; i < GEMINI_PROFILE_MODELS.length; i += 1) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const targetModel = GEMINI_PROFILE_MODELS[i];
      const isFallback = i > 0;
      try {
        const r = await withRetry(
          () =>
            buildChat(
              targetModel,
              temperature,
              geminiMaxTokens,
              undefined,
              signal,
              responseFormat,
              geminiTtftMs,
              idleTimeoutMs,
              geminiApiKey,
              geminiBaseUrl,
              geminiReasoningEffort,
              undefined,
              deps.onCost,
            )(messages),
          { attempts, signal },
        );
        if (typeof r.cost === "number" && r.cost > 0) deps.onCost?.(r.cost);
        if (!isUsableChatResult(r, responseFormat)) {
          throw new Error(`ответ модели ${targetModel} пуст или не является валидным JSON`);
        }
        console.log(`[llm/gemini] ${targetModel} ответил (кейс ${modelCase}, fallback=${isFallback})`);
        return { text: r.text, model: targetModel, fallback: isFallback, cost: r.cost };
      } catch (err) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(
          `[llm/gemini] ${targetModel} недоступна (кейс ${modelCase}): ${lastError.message.slice(0, 200)}`,
        );
      }
    }
    throw lastError ?? new Error(`профиль gemini (кейс ${modelCase}): все модели Google недоступны`);
  }

  // Профиль "claudehub" с фронта: retrieve (EvalKit) остаётся на OpenRouter, остальные кейсы
  // идут в ClaudeHub по per-case цепочке без отката на OpenRouter.
  if (getModelProfile() === "claudehub" && !deps.primary) {
    const claudehubChain = getClaudeHubChain(modelCase, deps.slotLabel);
    if (claudehubChain) {
      const claudehubApiKey = process.env.CLAUDEHUB_API_KEY?.trim();
      if (!claudehubApiKey) {
        throw new Error(`CLAUDEHUB_API_KEY не задан (профиль claudehub, кейс ${modelCase})`);
      }
      const claudehubBaseUrl = process.env.CLAUDEHUB_BASE_URL?.trim() || "https://api.claudehub.fun/v1";
      const claudehubTtftMs = ttftTimeoutMs ?? CLAUDEHUB_STREAM_TTFT_MS;
      let lastError: Error | null = null;
      for (let i = 0; i < claudehubChain.length; i += 1) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const targetModel = claudehubChain[i];
        const isFallback = i > 0;
        const claudehubMaxTokens = Math.min(maxTokens ?? DEFAULT_MAX_TOKENS, CLAUDEHUB_MODELS[targetModel].maxOutputTokens);
        try {
          const r = await withRetry(
            () =>
              buildChat(
                targetModel,
                temperature,
                claudehubMaxTokens,
                undefined,
                signal,
                responseFormat,
                claudehubTtftMs,
                idleTimeoutMs,
                claudehubApiKey,
                claudehubBaseUrl,
                undefined,
                "claudehub",
                deps.onCost,
              )(messages),
            { attempts, signal },
          );
          const cost = typeof r.cost === "number" && r.cost > 0 ? r.cost : claudehubCostFromUsage(targetModel, r.usage);
          if (typeof cost === "number" && cost > 0) deps.onCost?.(cost);
          if (!isUsableChatResult(r, responseFormat)) {
            throw new Error(`ответ модели ${targetModel} пуст или не является валидным JSON`);
          }
          console.log(
            `[llm/claudehub] ${targetModel} ответил (кейс ${modelCase}, fallback=${isFallback}, cost=${cost ?? 0})`,
          );
          return { text: r.text, model: targetModel, fallback: isFallback, cost };
        } catch (err) {
          if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
          lastError = err instanceof Error ? err : new Error(String(err));
          console.warn(
            `[llm/claudehub] ${targetModel} недоступна (кейс ${modelCase}): ${lastError.message.slice(0, 200)}`,
          );
        }
      }
      throw lastError ?? new Error(`профиль claudehub (кейс ${modelCase}): все модели ClaudeHub недоступны`);
    }
  }

  const spec = getCase(modelCase);
  const model = deps.model ?? spec.primary.model;
  const fallbackModel = deps.fallbackModel ?? spec.fallback.model;

  const runModel = async (
    specModel: string,
    route: ProviderRoute | undefined,
    chatFn: ChatFn | undefined,
    msgs: ChatMessage[],
  ): Promise<ChatResult> => {
    if (chatFn) {
      const r = await withRetry(() => chatFn(msgs), { attempts, signal });
      if (typeof r.cost === "number" && r.cost > 0) deps.onCost?.(r.cost);
      if (!isUsableChatResult(r, responseFormat)) throw new Error(`ответ модели ${specModel} пуст или не является валидным JSON`);
      return r;
    }

    const providers = route?.order.filter(Boolean) ?? [];
    const queue = providers.length > 0 ? providers : [""];
    // При нескольких провайдерах обходим их по кругу (round-robin) до MODEL_PROVIDER_MAX_ATTEMPTS,
    // не повторяя одного и того же провайдера подряд (напр. A → B → A).
    const attemptQueue =
      queue.length > 1
        ? Array.from({ length: MODEL_PROVIDER_MAX_ATTEMPTS }, (_, i) => queue[i % queue.length])
        : queue;
    let lastError: Error | null = null;
    const loopedProviders = new Set<string>();

    for (const provider of attemptQueue) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (provider && loopedProviders.has(provider)) continue;
      const singleRoute: ProviderRoute | undefined = provider && route
        ? { order: [provider], allow_fallbacks: route.allow_fallbacks }
        : route;
      const providerCap = provider ? PROVIDER_MAX_TOKENS_CAP[provider] : undefined;
      const effectiveMaxTokens =
        maxTokens !== undefined && providerCap !== undefined
          ? Math.min(maxTokens, providerCap)
          : maxTokens;
      try {
        const r = await withRetry(
          () =>
            buildChat(
              specModel,
              temperature,
              effectiveMaxTokens,
              singleRoute,
              signal,
              responseFormat,
              ttftTimeoutMs,
              idleTimeoutMs,
              apiKey,
              undefined,
              undefined,
              undefined,
              deps.onCost,
            )(msgs),
          { attempts, signal },
        );
        // Упавшая попытка (пустой ответ/обрезка) уже отдала cost через onCost внутри chatText — здесь
        // учитываем только вернувшийся результат, чтобы не сложить цену одной попытки дважды.
        if (typeof r.cost === "number" && r.cost > 0) deps.onCost?.(r.cost);
        if (!isUsableChatResult(r, responseFormat)) {
          throw new Error(`ответ модели ${specModel} у провайдера ${provider || "—"} пуст или не является валидным JSON`);
        }
        return r;
      } catch (err) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (err instanceof ReasoningLoopError && provider) {
          loopedProviders.add(provider);
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(
          `[llm] ${specModel} провайдер ${provider || "—"} не дал валидного ответа: ${lastError.message.slice(0, 200)}`,
        );
      }
    }

    throw lastError ?? new Error(`модель ${specModel}: нет доступных провайдеров`);
  };

  try {
    const r = await runModel(model, spec.primary.provider, deps.primary, messages);
    console.log(`[llm] ${model} ответил (cost=${r.cost ?? 0})`);
    return { text: r.text, model, fallback: false, cost: r.cost };
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const reason = (err as Error).message.slice(0, 300);
    console.error(`[llm] основная модель ${model} недоступна: ${reason}`);
    console.warn(`[llm] пробуем fallback ${fallbackModel} (кейс ${modelCase})`);
    try {
      const r = await runModel(fallbackModel, spec.fallback.provider, deps.fallback, messages);
      console.warn(`[llm] fallback ${fallbackModel} ответил (cost=${r.cost ?? 0})`);
      return { text: r.text, model: fallbackModel, fallback: true, cost: r.cost };
    } catch (fbErr) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const fbReason = (fbErr as Error).message.slice(0, 300);
      console.error(`[llm] fallback ${fallbackModel} тоже недоступен: ${fbReason}`);
      const second = spec.fallback2;
      if (!second) throw fbErr;
      const secondModel = second.model;
      console.warn(`[llm] пробуем второй fallback ${secondModel} (кейс ${modelCase})`);
      try {
        const r = await runModel(secondModel, second.provider, undefined, messages);
        console.warn(`[llm] второй fallback ${secondModel} ответил (cost=${r.cost ?? 0})`);
        return { text: r.text, model: secondModel, fallback: true, cost: r.cost };
      } catch (secondErr) {
        const secondReason = (secondErr as Error).message.slice(0, 300);
        console.error(`[llm] второй fallback ${secondModel} тоже недоступен: ${secondReason}`);
        throw secondErr;
      }
    }
  }
}
