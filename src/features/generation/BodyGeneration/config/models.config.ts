// Модели/параметры генерации. Значения — из config/env + реестр моделей.
import { config } from "@/config/env";
import { getFallback } from "@/config/model-registry";

// Генерация: primary — ernie 5.5 free; fallback — из реестра (кейс generation, GLM/Wafer).
export const GEN = {
  model: config.LLM_MODEL,
  fallbackModel: getFallback("generation").model,
  temperature: config.LLM_TEMPERATURE,
} as const;

// Версия промпта — пишется в Post.promptVersion (для чистоты сравнений).
export const PROMPT_VERSION = "generation-v4";