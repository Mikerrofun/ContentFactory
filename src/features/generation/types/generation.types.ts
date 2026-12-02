// Контракты generation. Чистые структуры — без БД/сети.
// Вход — то, что возвращает retrieveBundle (BundleResult из retrieval).
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "../lib/chat-types";
import type { GenerateTitleFn } from "../lib/title";

// 4 типа постов (по пилларам, из PostType enum в schema.prisma).
export type PostType = "human" | "proof" | "method" | "trust";

// Пиллар поста (из PILLARS.md, uppercase): PROOF / METHOD / TRUST / HUMAN.
export type Pillar = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

// Вход генерации: тип поста (пиллар + формат) + описание + бандл (из retrieval).
export interface GenerationInput {
  // Тип поста (определяет Рамку/Доказательство такта).
  type: PostType;
  // Пиллар (главный, опционально второй).
  pillar: Pillar;
  // Формат A–M (из PILLARS); если не задан — модель выбирает сама.
  format?: string | null;
  // Описание/тема поста (из PILLARS или от пользователя).
  description: string;
  // Бандл из retrieval — ровно то, что возвращает retrieveBundle.
  bundle: BundleResult;
  // Опциональный trace-флаг (для отладки промпта).
  trace?: boolean;
}

// Секция промпта (XML-блок с source-id).
export interface PromptSection {
  id: string; // source-id (00..09)
  header: string; // XML-тег-заголовок
  source: string; // имя файла-источника (для логов/трассировки)
  body: string; // содержимое секции
}

// Собранный промпт (секции в порядке §3).
export interface AssembledPrompt {
  sections: PromptSection[];
  text: string; // склеенный промпт (для отправки в LLM)
}

// Результат генерации (сырой пост + мета).
export interface GenerationResult {
  title: string; // заголовок из ответа модели (проверка ≤60 — в validation)
  body: string; // сырой текст поста
  type: PostType;
  pillar: Pillar;
  format: string | null;
  model: string; // фактически использованная модель
  fallback: boolean; // был ли фоллбэк
  promptVersion: string; // версия промпта (для чистоты сравнений)
  prompt?: AssembledPrompt; // отладка (при trace)
}

// DI-зависимости генерации (мок для тестов без БД/сети).
export interface GenerateDeps {
  loadSections?: (input: GenerationInput) => Promise<PromptSection[]>;
  assemble?: (sections: PromptSection[]) => AssembledPrompt;
  chat?: ChatFn;
  generateTitle?: GenerateTitleFn;
}