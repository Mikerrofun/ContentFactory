// Rerank-клиент: cohere/rerank-5-fast через OpenRouter (OpenAI-совместимый транспорт /rerank).
// Один запрос; ретраи/деградация — на вызывающем шаге.
import { RERANK } from "../config/models.config";
import { RetryableError, isRetryableStatus } from "./retry";

export interface RerankHit {
  index: number;
  relevanceScore: number;
}

export interface RerankRequest {
  query: string;
  documents: string[];
  topN?: number;
  model?: string;
}

interface OpenRouterRerankResponse {
  results?: Array<{ index: number; relevance_score: number }>;
  error?: { message?: string };
}

export async function rerank(req: RerankRequest): Promise<RerankHit[]> {
  const apiKey = process.env[RERANK.apiKeyEnv];
  if (!apiKey) throw new Error(`${RERANK.apiKeyEnv} не задан`);

  const res = await fetch(`${RERANK.baseUrl}/rerank`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: req.model ?? RERANK.model,
      query: req.query,
      documents: req.documents,
      top_n: req.topN ?? req.documents.length,
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const status = res.status;
    if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter rerank ${status}`, status);
    const body = await res.text().catch(() => "");
    throw new Error(`OpenRouter rerank ${status}: ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as OpenRouterRerankResponse;
  if (json.error) throw new Error(`OpenRouter rerank error: ${json.error.message ?? "unknown"}`);
  if (!json.results || json.results.length === 0) {
    throw new Error("OpenRouter rerank: пустой results");
  }
  return json.results.map((r) => ({ index: r.index, relevanceScore: r.relevance_score }));
}