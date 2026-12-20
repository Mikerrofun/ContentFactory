// Контекст профиля моделей на один прогон (AsyncLocalStorage):
// - "base" (дефолт для CLI/бэкенда без фронта): штатный MODEL_REGISTRY (OpenRouter).
// - "gemini" (переключатель на фронте): drafts/analyst/synthesizer/regenerator/title идут в Google AI Studio
//   с fallback строго по Google-моделям (без отката на OpenRouter).
// - "claudehub" (переключатель на фронте, тестовый): все кейсы, кроме cleaner (Cleaned) и retrieve (EvalKit),
//   идут в ClaudeHub по цепочке claude-opus-5 → gpt-6-astra → claude-sonnet-5-5 (без отката на OpenRouter).
import { AsyncLocalStorage } from "node:async_hooks";

export type ModelProfile = "base" | "gemini" | "claudehub";

const storage = new AsyncLocalStorage<ModelProfile>();

export function runWithModelProfile<T>(profile: ModelProfile, fn: () => T): T {
  return storage.run(profile, fn);
}

export function getModelProfile(): ModelProfile {
  return storage.getStore() ?? "base";
}
