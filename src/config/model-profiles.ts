// Единый источник правды по моделям, провайдерам, per-case (и per-slot для drafts)
// цепочкам, потолкам max_tokens и тарифам для ВСЕХ профилей прогона: base, gemini, claudehub.
// llm.ts только читает этот файл (без своих констант/веток профилей), а фронт получает
// данные для карточек из производного model-profiles-manifest.ts.

export type ModelCase =
  | "chunking"
  | "retrieve"
  | "generation"
  | "judge_summary"
  | "drafts"
  | "cleaner"
  | "title"
  | "analyst"
  | "groundedness"
  | "groundedness_ensemble_b"
  | "compliance"
  | "compliance_ensemble_b"
  | "voice_tone"
  | "voice_tone_ensemble_b"
  | "ai_tells"
  | "ai_tells_ensemble_b"
  | "structure"
  | "structure_ensemble_b"
  | "synthesizer"
  | "regenerator"
  | "punctuation"
  | "depletion_facts";

export const MODEL_CASES: readonly ModelCase[] = [
  "chunking",
  "retrieve",
  "generation",
  "judge_summary",
  "drafts",
  "cleaner",
  "title",
  "analyst",
  "groundedness",
  "groundedness_ensemble_b",
  "compliance",
  "compliance_ensemble_b",
  "voice_tone",
  "voice_tone_ensemble_b",
  "ai_tells",
  "ai_tells_ensemble_b",
  "structure",
  "structure_ensemble_b",
  "synthesizer",
  "regenerator",
  "punctuation",
  "depletion_facts",
];

export type ModelProfileId = "base" | "gemini" | "claudehub";
export const MODEL_PROFILE_IDS: readonly ModelProfileId[] = ["base", "gemini", "claudehub"];

export function isModelProfile(value: unknown): value is ModelProfileId {
  return typeof value === "string" && (MODEL_PROFILE_IDS as readonly string[]).includes(value);
}

export type DraftSlot = "1" | "2" | "3";
export const DRAFT_SLOTS: readonly DraftSlot[] = ["1", "2", "3"];

// Маршрут к провайдеру OpenRouter (provider-объект запроса).
export interface ProviderRoute {
  // Слаги провайдеров в порядке попытки (напр. ["anyscale", "modelrun/fp4"]).
  order: string[];
  // false → только из order, без ухода на других (дорогих) провайдеров.
  allow_fallbacks: boolean;
}

// Тариф модели (USD за 1M токенов: вход / выход).
export interface ModelPricing {
  inputPricePerMTok: number;
  outputPricePerMTok: number;
}

export type ReasoningEffort = "minimal" | "low" | "medium" | "high";

export interface ModelDefinition {
  // Только у base (OpenRouter): прибитый маршрут провайдеров.
  provider?: ProviderRoute;
  // Потолок вывода модели (max_tokens клампится до него).
  maxOutputTokens?: number;
  // Резервный расчёт цены по токенам usage, если endpoint не вернул usage.cost.
  pricing?: ModelPricing;
}

// Как профиль ходит в свой endpoint (ключ/URL/таймаут/потолки/рассуждения).
export interface ProfileTransport {
  // Человеческое имя провайдера для сообщений об ошибке ("Google", "ClaudeHub").
  providerName: string;
  // Метка endpoint в логах транспорта.
  logLabel: string;
  apiKeyEnv: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  streamTtftMs?: number;
  // Нижний порог max_tokens (Gemini thinking-модели делят лимит с reasoning).
  minMaxTokens?: number;
  reasoningEffort?: {
    default: ReasoningEffort;
    byCase?: Partial<Record<ModelCase, ReasoningEffort>>;
  };
}

// Цепочка моделей кейса: models — общий порядок primary → fallback;
// slots — отдельные цепочки для слотов drafts (гетерогенная мультигенерация).
export interface ProfileCaseChain {
  models: readonly string[];
  slots?: Partial<Record<DraftSlot, readonly string[]>>;
}

export interface ProfileCardCopy {
  show: boolean;
  destination: string;
  restStages: string;
  fallbackNote?: string;
  priceNote?: string;
}

export interface ModelProfileDefinition {
  id: ModelProfileId;
  label: string;
  hint: string;
  // У base transport нет: base исполняется OpenRouter-веткой с provider-роутами моделей.
  transport?: ProfileTransport;
  models: Record<string, ModelDefinition>;
  cases: Partial<Record<ModelCase, ProfileCaseChain>>;
  card: ProfileCardCopy;
}

// Потолки max_completion_tokens отдельных провайдеров OpenRouter:
// клампим maxTokens перед отправкой, чтобы запасной провайдер не отдавал HTTP 400.
export const PROVIDER_MAX_TOKENS_CAP: Record<string, number> = {
  "modelrun/fp4": 131_072,
  "pareto-inference/nvfp4": 131_072,
};

// --- base (OpenRouter) ---

const DS_1214 = "deepseek/deepseek-v4.1-flash-1214";
const DS_1017 = "deepseek/deepseek-v4.1-flash-1017";
const GLM = "z-ai/glm-5.3-flash";
const MISTRAL_FLASH = "mistralai/mistral-5-flash";
const MISTRAL_NANO = "mistralai/mistral-5-nano";

const BASE_MODELS: Record<string, ModelDefinition> = {
  [DS_1214]: {
    provider: { order: ["anyscale", "modelrun/fp4"], allow_fallbacks: false },
  },
  [DS_1017]: {
    provider: { order: ["sail-research", "cohere"], allow_fallbacks: false },
  },
  [GLM]: {
    provider: { order: ["wafer/us", "pareto-inference/nvfp4"], allow_fallbacks: false },
  },
  [MISTRAL_FLASH]: {
    provider: { order: ["mistral/contributor", "mistral/zdr"], allow_fallbacks: false },
  },
  [MISTRAL_NANO]: {
    provider: { order: ["mistral/contributor", "mistral/zdr"], allow_fallbacks: false },
  },
};

const BASE_CASES: Record<ModelCase, ProfileCaseChain> = {
  chunking: { models: [DS_1017, MISTRAL_NANO] },
  retrieve: { models: [DS_1214, MISTRAL_NANO] },
  generation: { models: [MISTRAL_NANO, DS_1214, DS_1017] },
  judge_summary: { models: [DS_1017, MISTRAL_NANO, DS_1214] },
  drafts: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  cleaner: { models: [DS_1017, GLM, DS_1214] },
  title: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  analyst: { models: [DS_1214, MISTRAL_FLASH, DS_1017] },
  groundedness: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  groundedness_ensemble_b: { models: [MISTRAL_FLASH, DS_1214, MISTRAL_NANO] },
  compliance: { models: [DS_1214, DS_1017] },
  compliance_ensemble_b: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  voice_tone: { models: [DS_1214, DS_1017] },
  voice_tone_ensemble_b: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  ai_tells: { models: [MISTRAL_FLASH, DS_1214, MISTRAL_NANO] },
  ai_tells_ensemble_b: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  structure: { models: [DS_1214, DS_1017] },
  structure_ensemble_b: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  synthesizer: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  regenerator: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  punctuation: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
  depletion_facts: { models: [DS_1214, DS_1017, MISTRAL_NANO] },
};

// --- gemini (Google AI Studio) ---

const GEMINI_MODEL_IDS = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"] as const;
const GEMINI_CHAIN: readonly string[] = GEMINI_MODEL_IDS;

const GEMINI_MODELS: Record<string, ModelDefinition> = {
  "gemini-helium": {},
  "gemini-4-hydrogen": {},
  "gemini-3.8-flash": {},
};

// Профиль уводит только эти кейсы; остальные (retrieve, cleaner, judge, чекеры и т.д.) — Base.
const GEMINI_CASES: Partial<Record<ModelCase, ProfileCaseChain>> = {
  drafts: { models: GEMINI_CHAIN },
  judge_summary: { models: ["gemini-helium", "gemini-3.8-flash"] },
  analyst: { models: GEMINI_CHAIN },
  synthesizer: { models: GEMINI_CHAIN },
  regenerator: { models: GEMINI_CHAIN },
  punctuation: { models: GEMINI_CHAIN },
  title: { models: GEMINI_CHAIN },
  depletion_facts: { models: GEMINI_CHAIN },
};

// --- claudehub ---

export const CLAUDEHUB_MODEL_IDS = [
  "claude-opus-5",
  "gpt-6-astra",
  "claude-sonnet-5-5",
  "kimi-k3.1-pro",
  "qwen-3.8-max",
  "qwen3-8-flash",
  "deepseek-v4.1-flash-1017",
] as const;

export type ClaudeHubModel = (typeof CLAUDEHUB_MODEL_IDS)[number];
export type ClaudeHubDraftSlot = DraftSlot;

const OPUS = "claude-opus-5";
const ASTRA = "gpt-6-astra";
const SONNET_55 = "claude-sonnet-5-5";
const KIMI = "kimi-k3.1-pro";
const QWEN_MAX = "qwen-3.8-max";
const DS_FLASH_1017 = "deepseek-v4.1-flash-1017";

const CLAUDEHUB_MODELS_DEF: Record<string, ModelDefinition> = {
  [OPUS]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [ASTRA]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [SONNET_55]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [KIMI]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.3, outputPricePerMTok: 0.3 } },
  [QWEN_MAX]: { maxOutputTokens: 64_000, pricing: { inputPricePerMTok: 0.06, outputPricePerMTok: 0.09 } },
  ["qwen3-8-flash"]: { maxOutputTokens: 131_072, pricing: { inputPricePerMTok: 0.04, outputPricePerMTok: 0.1 } },
  [DS_FLASH_1017]: { maxOutputTokens: 393_216, pricing: { inputPricePerMTok: 0.03, outputPricePerMTok: 0.06 } },
};

// В профиле claudehub исключён только retrieve (EvalKit) — он остаётся на OpenRouter.
const CLAUDEHUB_CASES: Partial<Record<ModelCase, ProfileCaseChain>> = {
  // chunking через профиль не запускается; цепочка как у основных этапов — для полноты карты.
  chunking: { models: [OPUS, ASTRA, KIMI] },
  cleaner: { models: [DS_FLASH_1017, QWEN_MAX, ASTRA] },
  // Гетерогенный drafts: 3 разные модели в слотах, fallback — две оставшиеся из тройки.
  drafts: {
    models: [OPUS, ASTRA, SONNET_55],
    slots: {
      "1": [OPUS, ASTRA, SONNET_55],
      "2": [ASTRA, SONNET_55, OPUS],
      "3": [SONNET_55, OPUS, ASTRA],
    },
  },
  generation: { models: [KIMI, ASTRA, OPUS] },
  judge_summary: { models: [DS_FLASH_1017, QWEN_MAX, ASTRA] },
  title: { models: [ASTRA, DS_FLASH_1017, OPUS] },
  analyst: { models: [ASTRA, OPUS, KIMI] },
  groundedness: { models: [ASTRA, OPUS, KIMI] },
  groundedness_ensemble_b: { models: [KIMI, OPUS, ASTRA] },
  compliance: { models: [ASTRA, OPUS, KIMI] },
  compliance_ensemble_b: { models: [OPUS, ASTRA, KIMI] },
  voice_tone: { models: [ASTRA, OPUS, KIMI] },
  voice_tone_ensemble_b: { models: [OPUS, ASTRA, KIMI] },
  ai_tells: { models: [KIMI, OPUS, ASTRA] },
  ai_tells_ensemble_b: { models: [ASTRA, OPUS, KIMI] },
  structure: { models: [KIMI, OPUS, ASTRA] },
  structure_ensemble_b: { models: [ASTRA, OPUS, KIMI] },
  synthesizer: { models: [QWEN_MAX, DS_FLASH_1017, ASTRA] },
  regenerator: { models: [OPUS, ASTRA, KIMI] },
  punctuation: { models: [DS_FLASH_1017, QWEN_MAX, ASTRA] },
  depletion_facts: { models: [OPUS, ASTRA, KIMI] },
};

export const MODEL_PROFILES: Record<ModelProfileId, ModelProfileDefinition> = {
  base: {
    id: "base",
    label: "Base",
    hint: "штатный OpenRouter (Base) — все этапы",
    models: BASE_MODELS,
    cases: BASE_CASES,
    card: {
      show: false,
      destination: "",
      restStages: "",
    },
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    hint:
      "Drafts · Validation (аналитик, синтезатор) · Regeneration · Punctuation · Title · Depletion → Google AI Studio",
    transport: {
      providerName: "Google",
      logLabel: "gemini",
      apiKeyEnv: "GEMINI_API_KEY",
      baseUrlEnv: "GEMINI_BASE_URL",
      defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      // Thinking-токены делят max_tokens с текстом ответа и не стримятся в reasoning,
      // поэтому держим минимум 64k и увеличенный TTFT.
      streamTtftMs: 120_000,
      minMaxTokens: 64_000,
      reasoningEffort: {
        default: "high",
        byCase: { drafts: "medium" },
      },
    },
    models: GEMINI_MODELS,
    cases: GEMINI_CASES,
    card: {
      show: true,
      destination: "в Google AI Studio уходят этапы",
      restStages:
        "Остальные этапы (Bundle, Eval, Assembled, Cleaned, Judge, Validation-чекеры, Final) — Base · OpenRouter.",
      fallbackNote: "без отката на OpenRouter",
    },
  },
  claudehub: {
    id: "claudehub",
    label: "ClaudeHub",
    hint:
      "Drafts · Judge · Validation · Cleaner · Regeneration · Punctuation · Title · Depletion → ClaudeHub (per-case цепочки)",
    transport: {
      providerName: "ClaudeHub",
      logLabel: "claudehub",
      apiKeyEnv: "CLAUDEHUB_API_KEY",
      baseUrlEnv: "CLAUDEHUB_BASE_URL",
      defaultBaseUrl: "https://api.claudehub.fun/v1",
      streamTtftMs: 120_000,
    },
    models: CLAUDEHUB_MODELS_DEF,
    cases: CLAUDEHUB_CASES,
    card: {
      show: true,
      destination: "в ClaudeHub уходят этапы",
      restStages: "Остальные этапы (Bundle, Eval · EvalKit, Assembled, Final) — Base · OpenRouter.",
      fallbackNote: "без отката на OpenRouter",
      priceNote:
        "Цена этапа считается по usage.cost ответа; если прокси не вернул cost — по тарифу модели и токенам usage.",
    },
  },
};

// --- Резолверы для llm.ts ---

export function getProfileCaseChain(
  profile: ModelProfileDefinition,
  modelCase: ModelCase,
  slotLabel?: DraftSlot,
): readonly string[] | null {
  const entry = profile.cases[modelCase];
  if (!entry) return null;
  if (slotLabel && entry.slots?.[slotLabel]) return entry.slots[slotLabel];
  return entry.models;
}

export interface ResolvedProfileRoute {
  profileId: ModelProfileId;
  profile: ModelProfileDefinition;
  transport: ProfileTransport;
  chain: readonly string[];
}

// Профиль-маршрутизатор (gemini/claudehub): null → llm.ts идёт в базовую ветку OpenRouter.
export function resolveProfileRoute(
  profileId: ModelProfileId,
  modelCase: ModelCase,
  slotLabel?: DraftSlot,
): ResolvedProfileRoute | null {
  const profile = MODEL_PROFILES[profileId];
  if (!profile.transport) return null;
  const chain = getProfileCaseChain(profile, modelCase, slotLabel);
  if (!chain || chain.length === 0) return null;
  return { profileId, profile, transport: profile.transport, chain };
}

export function getProfileModel(profile: ModelProfileDefinition, modelId: string): ModelDefinition | undefined {
  return profile.models[modelId];
}

// --- Совместимость: legacy-формат реестра base (primary/fallback/fallback2) ---

export interface ModelSpec {
  model: string;
  provider: ProviderRoute;
}

export interface CaseSpec {
  primary: ModelSpec;
  fallback: ModelSpec;
  fallback2?: ModelSpec;
}

function baseModelSpec(modelId: string): ModelSpec {
  const def = BASE_MODELS[modelId];
  if (!def?.provider) throw new Error(`base-модель ${modelId} без provider-маршрута`);
  return { model: modelId, provider: def.provider };
}

function buildBaseRegistry(): Record<ModelCase, CaseSpec> {
  const registry = {} as Record<ModelCase, CaseSpec>;
  for (const modelCase of MODEL_CASES) {
    const [primary, fallback, fallback2] = BASE_CASES[modelCase].models;
    registry[modelCase] = {
      primary: baseModelSpec(primary),
      fallback: baseModelSpec(fallback),
      ...(fallback2 ? { fallback2: baseModelSpec(fallback2) } : {}),
    };
  }
  return registry;
}

export const MODEL_REGISTRY: Record<ModelCase, CaseSpec> = buildBaseRegistry();

export function getCase(modelCase: ModelCase): CaseSpec {
  return MODEL_REGISTRY[modelCase];
}

export function getPrimary(modelCase: ModelCase): ModelSpec {
  return MODEL_REGISTRY[modelCase].primary;
}

export function getFallback(modelCase: ModelCase): ModelSpec {
  return MODEL_REGISTRY[modelCase].fallback;
}

// --- Не-чат модели (OpenRouter /embeddings и /rerank) ---
// Отдельная секция вне MODEL_CASES / профилей gemini и claudehub:
// - чат-кейс "retrieve" остаётся за Eval · EvalKit;
// - у embedding запрещён fallback на другую модель (иначе векторы несовместимы
//   с уже проиндексированными Chunk.chunkEmbedding / factEmbeddings, dim=4096);
// - у rerank безопасен fallback и по провайдерам, и по цепочке моделей.

export type NonChatModelKind = "embedding" | "rerank";

export const NON_CHAT_MODEL_KINDS: readonly NonChatModelKind[] = ["embedding", "rerank"];

export interface NonChatModelSpec {
  id: NonChatModelKind;
  endpoint: "/embeddings" | "/rerank";
  apiKeyEnv: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  // Упорядоченная цепочка: для embedding строго 1 модель, для rerank — primary → fallback(s).
  models: readonly string[];
  modelsMeta: Record<string, ModelDefinition>;
  // Per-attempt таймаут ожидания JSON-ответа (аналог TTFT для не-SSE эндпоинтов).
  timeoutMs: number;
  maxAttemptsPerModel: number;
  allowModelFallback: boolean;
}

const EMBEDDING_MODEL_ID = "qwen/qwen3-embedding-8b";
const RERANK_MODEL_ID = "cohere/rerank-5-fast";
const RERANK_FALLBACK_MODEL_ID = "cohere/rerank-5-pro";

// Тарифы и провайдеры сверены smoke-запросом и GET /models/.../endpoints OpenRouter (28.12.2026):
// - qwen/qwen3-embedding-8b: primeintellect/bf16 и deepinfra/us — $0.01/1M prompt tok;
//   siliconflow/fp8 ($0.04/1M) намеренно исключён через allow_fallbacks: false.
// - cohere/rerank-5-fast: cohere — $0.02/1M total tok (единственный endpoint в OpenRouter).
// - cohere/rerank-5-pro: cohere — $0.05/1M total tok (единственный endpoint в OpenRouter, fallback).
export const NON_CHAT_MODELS: Record<NonChatModelKind, NonChatModelSpec> = {
  embedding: {
    id: "embedding",
    endpoint: "/embeddings",
    apiKeyEnv: "OPENROUTER_API_KEY_EMBEDING",
    baseUrlEnv: "OPENROUTER_BASE_URL",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    models: [EMBEDDING_MODEL_ID],
    modelsMeta: {
      [EMBEDDING_MODEL_ID]: {
        provider: { order: ["primeintellect/bf16", "deepinfra/us"], allow_fallbacks: false },
        pricing: { inputPricePerMTok: 0.01, outputPricePerMTok: 0 },
      },
    },
    timeoutMs: 45_000,
    maxAttemptsPerModel: 3,
    allowModelFallback: false,
  },
  rerank: {
    id: "rerank",
    endpoint: "/rerank",
    apiKeyEnv: "OPENROUTER_API_KEY",
    baseUrlEnv: "OPENROUTER_BASE_URL",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    models: [RERANK_MODEL_ID, RERANK_FALLBACK_MODEL_ID],
    modelsMeta: {
      [RERANK_MODEL_ID]: {
        provider: { order: ["cohere"], allow_fallbacks: false },
        pricing: { inputPricePerMTok: 0.02, outputPricePerMTok: 0 },
      },
      [RERANK_FALLBACK_MODEL_ID]: {
        provider: { order: ["cohere"], allow_fallbacks: false },
        pricing: { inputPricePerMTok: 0.05, outputPricePerMTok: 0 },
      },
    },
    timeoutMs: 30_000,
    maxAttemptsPerModel: 2,
    allowModelFallback: true,
  },
};

export function getNonChatModelSpec(kind: NonChatModelKind): NonChatModelSpec {
  return NON_CHAT_MODELS[kind];
}
