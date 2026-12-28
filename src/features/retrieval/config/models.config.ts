// Модели/ключи для retrieval. Не-чат спецификации — из src/config/model-profiles.ts и config/env.
import { config } from "@/config/env";
import { getNonChatModelSpec } from "@/config/model-profiles";

const rerankSpec = getNonChatModelSpec("rerank");

// Эмбеддинг якоря/кандидатов уже посчитан при индексации — здесь только модель
// для сверки (recall читает chunkEmbedding из БД, не пересчитывает).
export const EMBED = {
  model: config.EMBEDDING_MODEL,
  inputType: config.EMBEDDING_INPUT_TYPE,
  dims: config.EMBEDDING_DIM,
} as const;

// Rerank: тонкий адаптер над единым конфигом не-чат моделей (без хардкода ID/тарифов/таймаутов).
export const RERANK = {
  model: rerankSpec.models[0],
  models: rerankSpec.models,
  modelsMeta: rerankSpec.modelsMeta,
  baseUrl: (config.OPENROUTER_BASE_URL || rerankSpec.defaultBaseUrl).replace(/\/+$/, ""),
  apiKeyEnv: rerankSpec.apiKeyEnv,
  endpoint: rerankSpec.endpoint,
  timeoutMs: rerankSpec.timeoutMs,
  maxAttemptsPerModel: rerankSpec.maxAttemptsPerModel,
} as const;
