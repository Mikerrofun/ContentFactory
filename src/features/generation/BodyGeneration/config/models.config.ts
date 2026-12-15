// Модели/параметры генерации. Значения — из config/env + реестр моделей.
import { config } from "@/config/env";
import { getCase } from "@/config/model-registry";

// Генерация: primary — DeepSeek 1214 (relace/fp4, deepinfra/fp8); fallback — DeepSeek 1017 (sail-research); fallback2 — GLM 5.3 Flash (wafer/us).
const genCase = getCase("generation");

export const GEN = {
  model: genCase.primary.model,
  fallbackModel: genCase.fallback.model,
  temperature: config.LLM_TEMPERATURE,
} as const;

// Версия промпта — пишется в Post.promptVersion (для чистоты сравнений).
export const PROMPT_VERSION = "generation-v4";
