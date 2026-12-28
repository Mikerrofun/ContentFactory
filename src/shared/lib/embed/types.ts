// Типы транспорта эмбеддингов (shared, без привязки к БД/скриптам чанкинга).
import type { ModelPricing, ProviderRoute } from "@/config/model-profiles";

export interface EmbedRequest {
  model: string;
  inputType: string;
  dims: number;
}

export interface EmbedUsage {
  cost?: number;
  prompt_tokens?: number;
  total_tokens?: number;
}

export interface EmbedBatchOptions {
  signal?: AbortSignal;
  // Per-attempt таймаут ожидания JSON-ответа (аналог TTFT для не-SSE /embeddings).
  timeoutMs?: number;
  // Вызывается на каждую попытку до проверок тела ответа (учёт сгоревшей стоимости).
  onCost?: (cost: number) => void;
  apiKey?: string;
  baseUrl?: string;
  // Только провайдерский fallback; подмена модели эмбеддингов запрещена (dim/векторное пространство).
  provider?: ProviderRoute;
  pricing?: ModelPricing;
  retryAttempts?: number;
  retryBackoffMs?: number;
  fetchFn?: typeof fetch;
}

export interface EmbedBatchResult {
  vectors: number[][];
  model: string;
  cost: number;
  promptTokens: number;
  attempts: number;
}
