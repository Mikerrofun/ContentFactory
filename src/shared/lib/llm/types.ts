// Общие типы чат-сообщений и параметров OpenRouter для всего проекта.
import type { ModelCase, ProviderRoute } from "@/config/model-registry";

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatTextOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  // Маршрут к провайдеру OpenRouter (пин дешёвого провайдера).
  provider?: ProviderRoute;
  // JSON-режим OpenRouter: модель обязана вернуть валидный JSON-объект.
  responseFormat?: { type: "json_object" };
  // Таймауты SSE-стрима: ожидание первого реального токена (TTFT) и тишины между токенами (Idle).
  ttftTimeoutMs?: number;
  idleTimeoutMs?: number;
  // Override API-ключа (например, OPENROUTER_API_KEY_EVALKIT или GEMINI_API_KEY).
  apiKey?: string;
  // Override базового URL OpenAI-compatible API (например, Google AI Studio).
  baseUrl?: string;
  // Уровень рассуждений (передаётся только там, где явно задан, напр. профиль Gemini).
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  // Метка endpoint в логах (напр. "claudehub"); без неё — "gemini" для кастомного baseUrl.
  providerLabel?: string;
  // Цена попытки, которая не дошла до результата (пустой ответ / обрезка по max_tokens):
  // вызывается до throw, чтобы шаг учитывал потраченные на неудачу токены.
  onCost?: (cost: number) => void;
}

// Результат LLM-вызова + фактически использованная модель.
export interface ChatResult {
  text: string;
  model: string;
  fallback: boolean;
  // Стоимость вызова (USD; free-модель → 0/undefined).
  cost?: number;
  // Токены из usage ответа (если endpoint их вернул) — для оценки цены по токенам.
  usage?: { promptTokens: number; completionTokens: number };
}

// DI-функция chat (мок для тестов).
export type ChatFn = (messages: ChatMessage[]) => Promise<ChatResult>;

export interface ChatDeps {
  primary?: ChatFn;
  fallback?: ChatFn;
  temperature?: number;
  maxTokens?: number;
  model?: string;
  fallbackModel?: string;
  // Общий дедлайн/отмена прогона: пробрасывается в fetch (AbortSignal).
  signal?: AbortSignal;
  // Кейс из реестра (fallback-модель + провайдер). По умолчанию "generation".
  case?: ModelCase;
  // Override попыток withRetry (тесты); без него — RETRY_DEFAULTS.attempts.
  retryAttempts?: number;
  // JSON-режим OpenRouter (пробрасывается во все модели кейса).
  responseFormat?: { type: "json_object" };
  // Таймауты SSE-стрима OpenRouter (пробрасываются во все модели кейса).
  ttftTimeoutMs?: number;
  idleTimeoutMs?: number;
  // Override API-ключа (пробрасывается в chatText).
  apiKey?: string;
  // Слот multi-gen (G3: "1" | "2" | "3") — нужен только профилю claudehub для выбора цепочки drafts.
  slotLabel?: "1" | "2" | "3";
  // Учёт цены каждой попытки (и успешной, и отбракованной/упавшей) — вызывается ровно один раз на попытку.
  onCost?: (cost: number) => void;
}
