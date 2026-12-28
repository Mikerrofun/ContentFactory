// Общий клиент эмбеддингов OpenRouter (/embeddings) с per-attempt timeoutMs,
// внешним AbortSignal, провайдерским маршрутом и честным onCost до проверок тела.
// Модель фиксирована на req.model: fallback на другую модель запрещён из-за несовместимости векторов.
import { getNonChatModelSpec, type ModelPricing } from "@/config/model-profiles";
import { RetryableError, isRetryableStatus, withRetry } from "@/shared/lib/net/with-retry";
import type { EmbedBatchOptions, EmbedBatchResult, EmbedRequest, EmbedUsage } from "./types";

interface OpenRouterEmbeddingResponse {
  data?: Array<{ embedding?: number[] }>;
  error?: { message?: string; code?: number };
  usage?: EmbedUsage;
}

export function resolveEmbedUsageCost(
  usage: EmbedUsage | undefined,
  pricing: ModelPricing | undefined,
): { cost: number; promptTokens: number } {
  const promptTokens =
    typeof usage?.prompt_tokens === "number" && Number.isFinite(usage.prompt_tokens) && usage.prompt_tokens >= 0
      ? usage.prompt_tokens
      : typeof usage?.total_tokens === "number" && Number.isFinite(usage.total_tokens) && usage.total_tokens >= 0
        ? usage.total_tokens
        : 0;
  if (typeof usage?.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0) {
    return { cost: usage.cost, promptTokens };
  }
  if (pricing && promptTokens > 0) {
    const computed = (promptTokens / 1_000_000) * pricing.inputPricePerMTok;
    return { cost: Number.isFinite(computed) && computed > 0 ? computed : 0, promptTokens };
  }
  return { cost: 0, promptTokens };
}

export async function embedBatch(
  texts: string[],
  req: EmbedRequest,
  opts: EmbedBatchOptions = {},
): Promise<EmbedBatchResult> {
  const spec = getNonChatModelSpec("embedding");
  const apiKey = opts.apiKey ?? process.env[spec.apiKeyEnv];
  if (!apiKey) throw new Error(`${spec.apiKeyEnv} не задан`);
  if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const baseUrl = (opts.baseUrl ?? process.env[spec.baseUrlEnv] ?? spec.defaultBaseUrl).replace(/\/+$/, "");
  const modelMeta = spec.modelsMeta[req.model];
  const provider = opts.provider ?? modelMeta?.provider;
  const pricing = opts.pricing ?? modelMeta?.pricing;
  const timeoutMs = opts.timeoutMs ?? spec.timeoutMs;
  const fetchFn = opts.fetchFn ?? fetch;
  const maxAttempts = opts.retryAttempts ?? spec.maxAttemptsPerModel;

  let attempts = 0;

  return withRetry(
    async () => {
      attempts += 1;
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");

      const localCtrl = new AbortController();
      const timer = setTimeout(() => localCtrl.abort(), timeoutMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, localCtrl.signal]) : localCtrl.signal;

      try {
        const body: Record<string, unknown> = {
          model: req.model,
          input: texts,
          input_type: req.inputType,
          encoding_format: "float",
        };
        if (provider) body.provider = provider;

        const res = await fetchFn(`${baseUrl}${spec.endpoint}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        });

        if (!res.ok) {
          const status = res.status;
          if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter ${status}`, status);
          const errBody = await res.text().catch(() => "");
          throw new Error(`OpenRouter ${status}: ${errBody.slice(0, 200)}`);
        }

        const json = (await res.json()) as OpenRouterEmbeddingResponse;
        // onCost вызывается ДО проверок тела ответа, чтобы сгоревшие попытки попали в расход/wastedCost.
        const { cost, promptTokens } = resolveEmbedUsageCost(json.usage, pricing);
        if (cost > 0) opts.onCost?.(cost);

        if (json.error) {
          const msg = `OpenRouter error: ${json.error.message ?? "unknown"}`;
          if (typeof json.error.code === "number" && isRetryableStatus(json.error.code)) {
            throw new RetryableError(msg, json.error.code);
          }
          throw new Error(msg);
        }

        const data = json.data;
        if (!data || data.length !== texts.length) {
          throw new RetryableError(
            `OpenRouter: ожидалось ${texts.length} векторов, получено ${data?.length ?? 0}`,
          );
        }

        const vectors = data.map((d) => {
          if (!d.embedding || d.embedding.length === 0) {
            throw new RetryableError("OpenRouter: пустой embedding");
          }
          return d.embedding;
        });

        return { vectors, model: req.model, cost, promptTokens, attempts };
      } catch (err) {
        if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (localCtrl.signal.aborted) {
          throw new RetryableError(`OpenRouter embeddings timeout (${timeoutMs}ms)`, 408);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
    { attempts: maxAttempts, backoffMs: opts.retryBackoffMs, signal: opts.signal },
  );
}
