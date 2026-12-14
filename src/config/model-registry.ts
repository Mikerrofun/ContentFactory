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
export type ModelCase = "chunking" | "retrieve" | "generation" | "cleaner" | "title" | "analyst" | "groundedness" | "compliance";

// Рабочие модели (только прибитые провайдеры, allow_fallbacks:false).
// DeepSeek V4.1 Flash 1214 — основная модель кейсов generation/title/cleaner/analyst/
// retrieve/groundedness/compliance: у неё ОДИН провайдер (Relace), маршрут — relace/prime
// (priority tier того же Relace: вход $0.02/1M против $0.10 у обычного relace/fp4;
// выход $0.50, cache read $0.015). Подробнее — docs/models.md.
const DEEPSEEK_1214: ModelSpec = {
  model: "deepseek/deepseek-v4.1-flash-1214",
  provider: { order: ["relace/prime"], allow_fallbacks: false },
};
const DEEPSEEK: ModelSpec = {
  model: "deepseek/deepseek-v4.1-flash-1017",
  provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
};
const GLM: ModelSpec = {
  model: "z-ai/glm-5.3-flash",
  provider: { order: ["wafer/us", "relace/fp4"], allow_fallbacks: false },
};
// Inkling 2 Small: fallback аналитика (primary там DeepSeek 1214). Дешёвый маршрут primeintellect/flex
// ($0.075/$0.25 за 1M; контекст 1M, response_format поддержан у flex/fp4/cloudflare).
// Запасной маршрут primeintellect/fp4 — тот же провайдер, другая очередь.
const INKLING: ModelSpec = {
  model: "thinkingmachines/inkling-2-small",
  provider: { order: ["primeintellect/flex", "primeintellect/fp4"], allow_fallbacks: false },
};

// Реестр по кейсам: primary — рабочая модель кейса, fallback — запасная модель.
export const MODEL_REGISTRY: Record<ModelCase, CaseSpec> = {
  // LLM-заполнение чанков (вход большой, выход JSON) — массовая экстракция полей:
  // primary остаётся прежний DeepSeek 1017 (дёшево на входе), запасной GLM.
  chunking: { primary: DEEPSEEK, fallback: GLM },
  // Retrieval-eval judge (вход ~50k, выход крошечный) — DeepSeek 1214, запасной GLM.
  retrieve: { primary: DEEPSEEK_1214, fallback: GLM },
  // Генерация тела: DeepSeek 1214 (Relace) → DeepSeek 1017 → GLM 5.3 Flash.
  generation: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
  // Cleaner (diff-агент) — DeepSeek 1214 основной, GLM запасной.
  cleaner: { primary: DEEPSEEK_1214, fallback: GLM },
  // Заголовки — та же цепочка, что и генерация.
  title: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
  // Главный аналитик валидации — DeepSeek 1214 primary; Inkling 2 Small остаётся
  // запасным уровнем, второй запасной — прежний DeepSeek 1017. Отдельный кейс нужен,
  // чтобы смену модели аналитика делать без задевания генерации.
  analyst: { primary: DEEPSEEK_1214, fallback: INKLING, fallback2: DEEPSEEK },
  // Чекер groundedness: primary DeepSeek 1214, запасной — GLM 5.3 Flash.
  groundedness: { primary: DEEPSEEK_1214, fallback: GLM },
  // Чекер compliance валидации — отдельный кейс (решение владельца): primary —
  // новый DeepSeek 1214 (relace/prime), fallback — прежний DeepSeek 1017
  // (sail-research, cohere). Меняется независимо от groundedness.
  compliance: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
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
