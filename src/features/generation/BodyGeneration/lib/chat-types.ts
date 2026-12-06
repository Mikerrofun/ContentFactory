// Общие типы чат-сообщений для генерации.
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
}

// Результат LLM-вызова + фактически использованная модель.
export interface ChatResult {
  text: string;
  model: string;
  fallback: boolean;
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
}