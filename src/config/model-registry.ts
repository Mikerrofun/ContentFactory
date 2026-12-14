// Реестр моделей OpenRouter: для каждого «случая» — primary + fallback,
// у обеих моделей ЖЁСТКО прибит провайдер.
// provider.order + allow_fallbacks:false → OpenRouter НЕ уводит запрос на дорогих
// провайдеров, а пробует только перечисленные (дёшево) и падает, если все недоступны.
// Подробности/цены/провайдеры — docs/models.md. Менять модели/провайдеров — здесь.

// Маршрут к провайдеру OpenRouter (provider-объект запроса).
export interface ProviderRoute {
  // Список слагов провайдеров в порядке попытки (напр. ["wafer/us", "relace/fp4"]).
  order: string[];
  // false → только из order, без ухода на других (дорогих) провайдеров.
  allow_fallbacks: boolean;
}

// Спека модели: модель + прибитый провайдер.
export interface ModelSpec {
  model: string;
  provider: ProviderRoute;
}

// Спека кейса: основная модель + запасные (в порядке попытки).
export interface CaseSpec {
  primary: ModelSpec;
  fallback: ModelSpec;
  // Третий уровень: другая модель на ДРУГОМ провайдере. Нужен, когда primary и fallback
  // сидят на одном провайдере и одновременно упёрлись в лимит — тогда спасает только
  // отдельный провайдер с отдельной квотой.
  fallback2?: ModelSpec;
}

// «Случаи» использования моделей в проекте.
export type ModelCase = "chunking" | "retrieve" | "generation" | "cleaner" | "title" | "analyst" | "groundedness";

// Три рабочие модели (только дешёвые провайдеры, allow_fallbacks:false).
const DEEPSEEK: ModelSpec = {
  model: "deepseek/deepseek-v4.1-flash-1017",
  provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
};
const GLM: ModelSpec = {
  model: "z-ai/glm-5.3-flash",
  provider: { order: ["wafer/us", "relace/fp4"], allow_fallbacks: false },
};
const QWEN: ModelSpec = {
  model: "qwen/qwen4-35b-a3b",
  provider: { order: ["primeintellect/flex", "primeintellect/fp8"], allow_fallbacks: false },
};

// Inkling 2 Small: прайм для аналитика. Дешёвый маршрут primeintellect/flex
// ($0.075/$0.25 за 1M; контекст 1M, response_format поддержан у flex/fp4/cloudflare).
// Запасной маршрут primeintellect/fp4 — тот же провайдер, другая очередь.
const INKLING: ModelSpec = {
  model: "thinkingmachines/inkling-2-small",
  provider: { order: ["primeintellect/flex", "primeintellect/fp4"], allow_fallbacks: false },
};

// Реестр по кейсам: primary — рабочая модель кейса, fallback — другая из трёх.
export const MODEL_REGISTRY: Record<ModelCase, CaseSpec> = {
  // LLM-заполнение чанков (вход большой, выход JSON) — самый дешёвый вход.
  chunking: { primary: DEEPSEEK, fallback: GLM },
  // Retrieval-eval judge (вход ~50k, выход крошечный) — дешёвый вход.
  retrieve: { primary: DEEPSEEK, fallback: GLM },
  // Генерация тела/заголовков (качество русского + скорость) — GLM на Wafer.
  // Третий уровень — Qwen4 на PrimeIntellect: отдельный провайдер, отдельная квота.
  generation: { primary: GLM, fallback: DEEPSEEK, fallback2: QWEN },
  // Cleaner (diff-агент, статик. промпт → кэш) — GLM основной, Qwen4 Flex запасной.
  cleaner: { primary: GLM, fallback: QWEN },
  // Заголовки — тот же GLM/Wafer, что и генерация.
  title: { primary: GLM, fallback: DEEPSEEK, fallback2: QWEN },
  // Главный аналитик валидации — Inkling 2 Small primary (дешёвый PrimeIntellect flex);
  // fallback-цепочка прежняя на случай недоступности primary. Отдельный кейс нужен,
  // чтобы смену модели аналитика делать без задевания генерации.
  analyst: { primary: INKLING, fallback: DEEPSEEK, fallback2: QWEN },
  // Чекер groundedness: primary DeepSeek 1017 (стоит по умолчанию в реестре), запасной — GLM 5.3 Flash.
  groundedness: { primary: DEEPSEEK, fallback: GLM },
};

// Спека кейса (primary + fallback).
export function getCase(modelCase: ModelCase): CaseSpec {
  return MODEL_REGISTRY[modelCase];
}

// Основная модель кейса.
export function getPrimary(modelCase: ModelCase): ModelSpec {
  return MODEL_REGISTRY[modelCase].primary;
}

// Запасная модель кейса.
export function getFallback(modelCase: ModelCase): ModelSpec {
  return MODEL_REGISTRY[modelCase].fallback;
}
