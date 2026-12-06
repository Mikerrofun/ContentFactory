// Реестр моделей OpenRouter: primary — ernie 5.5 free (бесплатная, качество ок),
// fallback — per-task (по «случаям») с ЖЁСТКО прибитым провайдером.
// provider.order + allow_fallbacks:false → OpenRouter НЕ уводит запрос на дорогих
// провайдеров, а пробует только перечисленные (дёшево) и падает, если все недоступны.
// Подробности/цены/провайдеры — docs/models.md. Менять модели/провайдеров — здесь.
import { config } from "./env";

// Маршрут к провайдеру OpenRouter (provider-объект запроса).
export interface ProviderRoute {
  // Список слагов провайдеров в порядке попытки (напр. ["wafer/us", "relace/fp4"]).
  order: string[];
  // false → только из order, без ухода на других (дорогих) провайдеров.
  allow_fallbacks: boolean;
}

// Fallback-спека кейса: модель + прибитый провайдер.
export interface FallbackSpec {
  model: string;
  provider: ProviderRoute;
}

// «Случаи» использования моделей в проекте.
export type ModelCase = "chunking" | "retrieve" | "generation" | "cleaner" | "title";

// Primary одинаковая для всех кейсов — ernie 5.5 free.
export const PRIMARY_MODEL = config.LLM_MODEL;

// Fallback по кейсам. Только дешёвые провайдеры, allow_fallbacks:false.
export const FALLBACK_REGISTRY: Record<ModelCase, FallbackSpec> = {
  // LLM-заполнение чанков (вход большой, выход JSON) — самый дешёвый вход.
  chunking: {
    model: "deepseek/deepseek-v4.1-flash-1017",
    provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
  },
  // Retrieval-eval judge (вход ~50k, выход крошечный) — дешёвый вход.
  retrieve: {
    model: "deepseek/deepseek-v4.1-flash-1017",
    provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
  },
  // Генерация тела/заголовков (качество русского + скорость) — GLM на Wafer.
  generation: {
    model: "z-ai/glm-5.3-flash",
    provider: { order: ["wafer/us", "relace/fp4"], allow_fallbacks: false },
  },
  // Cleaner (diff-агент, статик. промпт → кэш) — Qwen4 Flex (cache read $0.0015).
  cleaner: {
    model: "qwen/qwen4-35b-a3b",
    provider: { order: ["primeintellect/flex", "primeintellect/fp8"], allow_fallbacks: false },
  },
  // Заголовки — тот же GLM/Wafer, что и генерация.
  title: {
    model: "z-ai/glm-5.3-flash",
    provider: { order: ["wafer/us", "relace/fp4"], allow_fallbacks: false },
  },
};

// Fallback-спека по кейсу.
export function getFallback(modelCase: ModelCase): FallbackSpec {
  return FALLBACK_REGISTRY[modelCase];
}