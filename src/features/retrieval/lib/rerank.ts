// Rerank-клиент OpenRouter (/rerank) с per-attempt timeoutMs, внешним AbortSignal,
// провайдерским маршрутом и честным onCost до проверок тела ответа.
// Один запрос; цикл по цепочке моделей, ретраи и деградация — в steps/rerank/rerank.ts.
import type { ModelPricing, ProviderRoute } from "@/config/model-profiles";
import { RERANK } from "../config/models.config";
import { RetryableError, isRetryableStatus } from "./retry";

export interface RerankHit {
  index: number;
  relevanceScore: number;
}

export interface RerankUsage {
  cost?: number;
  prompt_tokens?: number;
  total_tokens?: number;
}

export interface RerankRequest {
  query: string;
  documents: string[];
  topN?: number;
  model?: string;
  provider?: ProviderRoute;
  pricing?: ModelPricing;
  signal?: AbortSignal;
  timeoutMs?: number;
  onCost?: (cost: number) => void;
  apiKey?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export interface RerankResponse {
  hits: RerankHit[];
  model: string;
  cost: number;
  promptTokens: number;
}

interface OpenRouterRerankResponse {
  results?: Array<{ index: number; relevance_score: number }>;
  usage?: RerankUsage;
  error?: { message?: string; code?: number };
}

export function resolveRerankUsageCost(
  usage: RerankUsage | undefined,
  pricing: ModelPricing | undefined,
): { cost: number; promptTokens: number } {
  // OpenRouter /rerank (Cohere) возвращает usage.total_tokens без prompt_tokens.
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

export async function rerank(req: RerankRequest): Promise<RerankResponse> {
  const apiKey = req.apiKey ?? process.env[RERANK.apiKeyEnv];
  if (!apiKey) throw new Error(`${RERANK.apiKeyEnv} не задан`);
  if (req.signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const model = req.model ?? RERANK.model;
  const meta = RERANK.modelsMeta[model];
  const provider = req.provider ?? meta?.provider;
  const pricing = req.pricing ?? meta?.pricing;
  const baseUrl = (req.baseUrl ?? RERANK.baseUrl).replace(/\/+$/, "");
  const timeoutMs = req.timeoutMs ?? RERANK.timeoutMs;
  const fetchFn = req.fetchFn ?? fetch;

  const localCtrl = new AbortController();
  const timer = setTimeout(() => localCtrl.abort(), timeoutMs);
  const signal = req.signal ? AbortSignal.any([req.signal, localCtrl.signal]) : localCtrl.signal;

  try {
    const body: Record<string, unknown> = {
      model,
      query: req.query,
      documents: req.documents,
      top_n: req.topN ?? req.documents.length,
    };
    if (provider) body.provider = provider;

    const res = await fetchFn(`${baseUrl}${RERANK.endpoint}`, {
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
      if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter rerank ${status}`, status);
      const errBody = await res.text().catch(() => "");
      throw new Error(`OpenRouter rerank ${status}: ${errBody.slice(0, 200)}`);
    }

    const json = (await res.json()) as OpenRouterRerankResponse;
    // onCost вызывается ДО проверок тела ответа, чтобы сгоревшие попытки попали в wastedCost.
    const { cost, promptTokens } = resolveRerankUsageCost(json.usage, pricing);
    if (cost > 0) req.onCost?.(cost);

    if (json.error) {
      const msg = `OpenRouter rerank error: ${json.error.message ?? "unknown"}`;
      if (typeof json.error.code === "number" && isRetryableStatus(json.error.code)) {
        throw new RetryableError(msg, json.error.code);
      }
      throw new Error(msg);
    }
    if (!json.results || json.results.length === 0) {
      throw new RetryableError("OpenRouter rerank: пустой results");
    }

    // Возвращаем канонический ID модели из запроса (напр. "cohere/rerank-5-fast"), игнорируя
    // внутренний алиас ответа OpenRouter ("rerank-v5.0-fast"), чтобы не дробить Радар моделей.
    return {
      hits: json.results.map((r) => ({ index: r.index, relevanceScore: r.relevance_score })),
      model,
      cost,
      promptTokens,
    };
  } catch (err) {
    if (req.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (localCtrl.signal.aborted) {
      throw new RetryableError(`OpenRouter rerank timeout (${timeoutMs}ms)`, 408);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
