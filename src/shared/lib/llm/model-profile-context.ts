// Контекст профиля моделей на один прогон (AsyncLocalStorage):
// - "base" (дефолт для CLI/бэкенда без фронта): штатный OpenRouter (модели/маршруты base из src/config/model-profiles.ts).
// - "gemini": кейсы из профиля gemini идут в Google AI Studio своей цепочкой без отката на OpenRouter.
// - "claudehub": кейсы из профиля claudehub идут в ClaudeHub своей per-case цепочкой без отката на OpenRouter.
import { AsyncLocalStorage } from "node:async_hooks";
import type { ModelProfileId } from "@/config/model-profiles";

export type ModelProfile = ModelProfileId;

const storage = new AsyncLocalStorage<ModelProfile>();

export function runWithModelProfile<T>(profile: ModelProfile, fn: () => T): T {
  return storage.run(profile, fn);
}

export function getModelProfile(): ModelProfile {
  return storage.getStore() ?? "base";
}
