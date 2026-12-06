// Модели/параметры генерации. Значения — из config/env.
import { config } from "@/config/env";

// Генерация: сильная модель; фоллбэк — лёгкая (OpenRouter).
export const GEN = {
  model: config.LLM_MODEL,
  fallbackModel: config.LLM_FALLBACK_MODEL,
  temperature: config.LLM_TEMPERATURE,
} as const;

// Cleaner (G2): отдельная (дешёвая) модель; fallback — общий LLM_FALLBACK_MODEL.
export const CLEANER = {
  model: config.LLM_CLEANER_MODEL,
  fallbackModel: config.LLM_FALLBACK_MODEL,
} as const;

// Версия промпта — пишется в Post.promptVersion (для чистоты сравнений).
export const PROMPT_VERSION = "generation-v4";