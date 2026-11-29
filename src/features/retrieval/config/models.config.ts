// Модели/ключи для retrieval. Значения — из config/env, дубли не хардкодим.
import { config } from "@/config/env";

// Эмбеддинг якоря/кандидатов уже посчитан при индексации — здесь только модель
// для сверки (recall читает chunkEmbedding из БД, не пересчитывает).
export const EMBED = {
  model: config.EMBEDDING_MODEL,
  inputType: config.EMBEDDING_INPUT_TYPE,
  dims: config.EMBEDDING_DIM,
} as const;

// Rerank: cohere/rerank-5-fast через OpenRouter (транспорт — /rerank).
export const RERANK = {
  model: "cohere/rerank-5-fast",
  baseUrl: config.OPENROUTER_BASE_URL,
  apiKeyEnv: "OPENROUTER_API_KEY",
} as const;