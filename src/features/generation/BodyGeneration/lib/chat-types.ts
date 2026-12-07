// Общие типы чат-сообщений для генерации.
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
}

// Результат LLM-вызова + фактически использованная модель.
export interface ChatResult {
  text: string;
  model: string;
  fallback: boolean;
  // Стоимость вызова (USD; free-модель → 0/undefined).
  cost?: number;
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
  // Попытки withRetry на каждую модель (primary/fallback/fallback2). По умолчанию 3.
  retryAttempts?: number;
  // JSON-режим OpenRouter (пробрасывается во все модели кейса).
  responseFormat?: { type: "json_object" };
}
