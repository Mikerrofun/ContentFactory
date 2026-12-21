// Общий оркестратор вызовов OpenRouter: primary → fallback → fallback2;
// внутри каждой модели — round-robin перебор провайдеров (без повтора подряд) + withRetry
// только для retryable HTTP/сетевых ошибок. Ошибки SSE-таймаута (TTFT/Idle) и пустого/не-JSON
// ответа сразу переводят запрос на следующего провайдера той же модели.
import { RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import {
  getCase,
  getProfileModel,
  resolveProfileRoute,
  PROVIDER_MAX_TOKENS_CAP,
  type ModelCase,
  type ModelDefinition,
  type ProfileTransport,
  type ProviderRoute,
  type ReasoningEffort,
} from "@/config/model-profiles";
import { DEFAULT_MAX_TOKENS, MODEL_PROVIDER_MAX_ATTEMPTS } from "./config";
import { getModelProfile } from "./model-profile-context";
import type { ChatDeps, ChatFn, ChatMessage, ChatResult } from "./types";
import { chatText } from "./openrouter";
import { ReasoningLoopError } from "./reasoning-loop";

// Цена вызова: usage.cost endpoint'а приоритетнее; если его нет — считаем по тарифу модели
// и токенам usage (нет usage/тарифа → цена не считается).
function resolveProfileCost(
  spec: ModelDefinition | undefined,
  rawCost: number | undefined,
  usage: ChatResult["usage"],
): number | undefined {
  if (typeof rawCost === "number" && rawCost > 0) return rawCost;
  if (!spec?.pricing) return rawCost;
  if (!usage) return undefined;
  const total = usage.promptTokens + usage.completionTokens;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const cost =
    (usage.promptTokens / 1_000_000) * spec.pricing.inputPricePerMTok +
    (usage.completionTokens / 1_000_000) * spec.pricing.outputPricePerMTok;
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}

// max_tokens для модели профиля: нижний порог транспорта (Gemini), затем потолок модели.
function clampProfileMaxTokens(
  transport: ProfileTransport,
  spec: ModelDefinition | undefined,
  requested: number | undefined,
): number {
  let limit = Math.max(requested ?? DEFAULT_MAX_TOKENS, transport.minMaxTokens ?? 0);
  if (spec?.maxOutputTokens !== undefined) limit = Math.min(limit, spec.maxOutputTokens);
  return limit;
}

function resolveReasoningEffort(transport: ProfileTransport, modelCase: ModelCase): ReasoningEffort | undefined {
  return transport.reasoningEffort?.byCase?.[modelCase] ?? transport.reasoningEffort?.default;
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

  // Профиль-маршрутизатор из src/config/model-profiles.ts (gemini/claudehub): per-case (и per-slot
  // для drafts) цепочка без отката на OpenRouter. Кейсы, которых нет в профиле, идут в base.
  const profileRoute = deps.primary ? null : resolveProfileRoute(getModelProfile(), modelCase, deps.slotLabel);
  if (profileRoute) {
    const { profileId, profile, transport, chain } = profileRoute;
    const apiKey = process.env[transport.apiKeyEnv]?.trim();
    if (!apiKey) {
      throw new Error(`${transport.apiKeyEnv} не задан (профиль ${profileId}, кейс ${modelCase})`);
    }
    const baseUrl = process.env[transport.baseUrlEnv]?.trim() || transport.defaultBaseUrl;
    const profileTtftMs = ttftTimeoutMs ?? transport.streamTtftMs;
    const reasoningEffort = resolveReasoningEffort(transport, modelCase);
    let lastError: Error | null = null;
    for (let i = 0; i < chain.length; i += 1) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const targetModel = chain[i];
      const modelSpec = getProfileModel(profile, targetModel);
      const targetMaxTokens = clampProfileMaxTokens(transport, modelSpec, maxTokens);
      const isFallback = i > 0;
      try {
        const r = await withRetry(
          () =>
            buildChat(
              targetModel,
              temperature,
              targetMaxTokens,
              modelSpec?.provider,
              signal,
              responseFormat,
              profileTtftMs,
              idleTimeoutMs,
              apiKey,
              baseUrl,
              reasoningEffort,
              transport.logLabel,
              deps.onCost,
            )(messages),
          { attempts, signal },
        );
        const cost = resolveProfileCost(modelSpec, r.cost, r.usage);
        if (typeof cost === "number" && cost > 0) deps.onCost?.(cost);
        if (!isUsableChatResult(r, responseFormat)) {
          throw new Error(`ответ модели ${targetModel} пуст или не является валидным JSON`);
        }
        console.log(
          `[llm/${profileId}] ${targetModel} ответил (кейс ${modelCase}, fallback=${isFallback}, cost=${cost ?? 0})`,
        );
        return { text: r.text, model: targetModel, fallback: isFallback, cost };
      } catch (err) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(
          `[llm/${profileId}] ${targetModel} недоступна (кейс ${modelCase}): ${lastError.message.slice(0, 200)}`,
        );
      }
    }
    throw lastError ?? new Error(`профиль ${profileId} (кейс ${modelCase}): все модели ${transport.providerName} недоступны`);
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
