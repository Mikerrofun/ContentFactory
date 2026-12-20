// Реестр моделей OpenRouter: для каждого «случая» — primary + fallback,
// у каждой модели перечислены провайдеры в порядке попытки.
// provider.order + allow_fallbacks:false → запрос уходит только перечисленным
// (дёшево) провайдерам, на дорогих не уводит. Наш код (runProviderFallback)
// дополнительно перебирает эти провайдеры по одному: плохой (пустой/не-JSON)
// ответ ведёт к следующему провайдеру ТОЙ ЖЕ модели, и только потом — к fallback-модели.
// Подробности/цены/провайдеры — docs/models.md. Менять модели/провайдеров — здесь.

// Маршрут к провайдеру OpenRouter (provider-объект запроса).
export interface ProviderRoute {
  // Список слагов провайдеров в порядке попытки (напр. ["wafer/us", "pareto-inference/nvfp4"]).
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
export type ModelCase = "chunking" | "retrieve" | "generation" | "drafts" | "cleaner" | "title" | "analyst" | "groundedness" | "groundedness_ensemble_b" | "compliance" | "voice_tone" | "ai_tells" | "structure" | "validation_ensemble_b" | "synthesizer" | "regenerator" | "punctuation";

// Рабочие модели (только прибитые провайдеры, allow_fallbacks:false).
// DeepSeek V4.1 Flash 1214 — основная модель кейсов generation/drafts/title/cleaner/analyst/
// retrieve/groundedness/compliance/voice_tone/ai_tells/structure/synthesizer:
// маршруты обновлены 18.12.2026 (relace/fp4 снят у OpenRouter -> 404, deepinfra/fp8 медленный):
// первым Anyscale (`anyscale`; $0.054/$0.216/1M, 70% off, cache $0.00108, uptime ~99.3%),
// фолбэком ModelRun by Modular (`modelrun/fp4`; $0.035/$0.22/1M, cache $0.001, uptime 100%).
// Подробнее — docs/models.md.
const DEEPSEEK_1214: ModelSpec = {
  model: "deepseek/deepseek-v4.1-flash-1214",
  provider: { order: ["anyscale", "modelrun/fp4"], allow_fallbacks: false },
};
const DEEPSEEK: ModelSpec = {
  model: "deepseek/deepseek-v4.1-flash-1017",
  provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
};
const GLM: ModelSpec = {
  model: "z-ai/glm-5.3-flash",
  provider: { order: ["wafer/us", "pareto-inference/nvfp4"], allow_fallbacks: false },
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
  // Генерация тела: DeepSeek 1214 (Anyscale → ModelRun) → DeepSeek 1017 → GLM 5.3 Flash.
  generation: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
  // Мультигенерация (G3, 3 драфта): те же модели, что и generation; отдельный кейс нужен
  // для изолированного переключения профиля "Gemini" на фронте без влияния на judge/title.
  drafts: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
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
  // Слот B (Прогон 2) только для groundedness: Inkling 2 Small вместо GLM на тяжёлом входе с бандлом.
  groundedness_ensemble_b: { primary: INKLING, fallback: GLM, fallback2: DEEPSEEK },
  // Чекер compliance валидации — отдельный кейс (решение владельца): primary —
  // DeepSeek 1214 (anyscale, modelrun/fp4), fallback — прежний DeepSeek 1017
  // (sail-research, cohere). Меняется независимо от groundedness.
  compliance: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  // Чекер voice_tone валидации — отдельный кейс (решение владельца): primary —
  // DeepSeek 1214 (anyscale, modelrun/fp4), fallback — прежний DeepSeek 1017
  // (sail-research, cohere). Меняется независимо от compliance.
  voice_tone: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  // Чекер ai_tells валидации — отдельный кейс (решение владельца при реализации):
  // primary — DeepSeek 1214 (anyscale, modelrun/fp4), fallback — прежний
  // DeepSeek 1017 (sail-research, cohere). Меняется независимо от voice_tone.
  ai_tells: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  // Чекер structure валидации — отдельный кейс (решение владельца при реализации):
  // primary — DeepSeek 1214 (anyscale, modelrun/fp4), fallback — прежний
  // DeepSeek 1017 (sail-research, cohere). Меняется независимо от ai_tells.
  structure: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  // Слот B (Прогон 2) для x2-ансамбля всех 5 чекеров: другое семейство моделей (GLM → Inkling → DeepSeek 1017).
  validation_ensemble_b: { primary: GLM, fallback: INKLING, fallback2: DEEPSEEK },
  // Агент-синтезатор валидации: сводит замечания всех 5 чекеров без потерь в ValidationRun.summary.
  synthesizer: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
  // Перегенератор поста после валидации (1 проход редактуры).
  regenerator: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
  // Агент орфографии и пунктуации (Span-Edit JSON, temperature=0).
  punctuation: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM },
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
