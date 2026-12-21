// Реестр моделей OpenRouter: для каждого «случая» — primary + fallback,
// у каждой модели перечислены провайдеры в порядке попытки.
// provider.order + allow_fallbacks:false → запрос уходит только перечисленным
// (дёшево) провайдерам, на дорогих не уводит. Наш код (runProviderFallback)
// дополнительно перебирает этих провайдеров по одному: плохой (пустой/не-JSON)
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
export type ModelCase = "chunking" | "retrieve" | "generation" | "drafts" | "cleaner" | "title" | "analyst" | "groundedness" | "groundedness_ensemble_b" | "compliance" | "compliance_ensemble_b" | "voice_tone" | "voice_tone_ensemble_b" | "ai_tells" | "ai_tells_ensemble_b" | "structure" | "structure_ensemble_b" | "synthesizer" | "regenerator" | "punctuation";

// Рабочие модели (только прибитые провайдеры, allow_fallbacks:false).
// DeepSeek V4.1 Flash 1214 — основная модель большинства кейсов:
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
// GLM остаётся в реестре только запасным у cleaner.
const GLM: ModelSpec = {
  model: "z-ai/glm-5.3-flash",
  provider: { order: ["wafer/us", "pareto-inference/nvfp4"], allow_fallbacks: false },
};
// Mistral 5 (ctx 1M, max_out 262k, response_format): contributor дешевле, zdr — резерв.
const MISTRAL_5_FLASH: ModelSpec = {
  model: "mistralai/mistral-5-flash",
  provider: { order: ["mistral/contributor", "mistral/zdr"], allow_fallbacks: false },
};
const MISTRAL_5_NANO: ModelSpec = {
  model: "mistralai/mistral-5-nano",
  provider: { order: ["mistral/contributor", "mistral/zdr"], allow_fallbacks: false },
};

// Реестр по кейсам: primary — рабочая модель кейса, fallback — запасная модель.
export const MODEL_REGISTRY: Record<ModelCase, CaseSpec> = {
  // LLM-заполнение чанков (вход большой, выход JSON) — массовая экстракция полей.
  chunking: { primary: DEEPSEEK, fallback: MISTRAL_5_NANO },
  // Retrieval-eval judge (вход ~50k, выход крошечный).
  retrieve: { primary: DEEPSEEK_1214, fallback: MISTRAL_5_NANO },
  // Судья драфтов (G4/G5).
  generation: { primary: MISTRAL_5_NANO, fallback: DEEPSEEK_1214, fallback2: DEEPSEEK },
  // Мультигенерация (G3, 3 драфта): отдельный кейс для изолированного переключения профиля.
  drafts: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Cleaner (diff-агент): DeepSeek 1017 основной, GLM запасной, DeepSeek 1214 — второй запасной.
  cleaner: { primary: DEEPSEEK, fallback: GLM, fallback2: DEEPSEEK_1214 },
  // Заголовки.
  title: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Главный аналитик валидации.
  analyst: { primary: DEEPSEEK_1214, fallback: MISTRAL_5_FLASH, fallback2: DEEPSEEK },
  // Чекер groundedness (слот A).
  groundedness: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Слоты B (Прогон 2) — пять независимых кейсов вместо одного общего: модель слота B любого
  // чекера меняется отдельно от остальных. primary = DeepSeek 1214 у compliance/voice_tone/
  // structure — намеренное решение владельца (не заменять).
  groundedness_ensemble_b: { primary: MISTRAL_5_FLASH, fallback: DEEPSEEK_1214, fallback2: MISTRAL_5_NANO },
  compliance: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  compliance_ensemble_b: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  voice_tone: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  voice_tone_ensemble_b: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  ai_tells: { primary: MISTRAL_5_FLASH, fallback: DEEPSEEK_1214, fallback2: MISTRAL_5_NANO },
  ai_tells_ensemble_b: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  structure: { primary: DEEPSEEK_1214, fallback: DEEPSEEK },
  structure_ensemble_b: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Агент-синтезатор валидации: сводит замечания всех 5 чекеров без потерь в ValidationRun.summary.
  synthesizer: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Перегенератор поста после валидации (1 проход редактуры).
  regenerator: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
  // Агент орфографии и пунктуации (Span-Edit JSON, temperature=0).
  punctuation: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: MISTRAL_5_NANO },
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
