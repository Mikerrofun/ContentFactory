// Контракты генерации тела. Чистые структуры — без БД/сети.
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "../lib/chat-types";

// 4 типа постов (по пилларам, из PostType enum в schema.prisma).
export type PostType = "human" | "proof" | "method" | "trust";

// Пиллар поста (из PILLARS.md, uppercase): PROOF / METHOD / TRUST / HUMAN.
export type Pillar = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

// Вход генерации: пиллар + описание + бандл (из retrieval).
export interface GenerationInput {
  pillar: Pillar;
  format?: string | null;
  description: string;
  bundle: BundleResult;
  trace?: boolean;
}

// Секция промпта (XML-блок с source-id).
export interface PromptSection {
  id: string;
  header: string;
  source: string;
  body: string;
}

export interface AssembledPrompt {
  sections: PromptSection[];
  text: string;
}

// Результат генерации тела (без заголовка).
export interface BodyResult {
  body: string;
  model: string;
  fallback: boolean;
  prompt: AssembledPrompt;
  promptVersion: string;
}

// Ссылка на использованный промпт-файл (имя + версия), без текста.
export interface PromptFileRef {
  name: string;
  version: string;
}

// Результат генерации (тело + заголовок + мета).
export interface GenerationResult {
  title: string;
  body: string;
  pillar: Pillar;
  format: string | null;
  model: string;
  fallback: boolean;
  promptVersion: string;
  prompt?: AssembledPrompt;
  // Какие промпт-файлы (имя + версия) использовались при генерации (body + title).
  promptFiles: PromptFileRef[];
}

// DI-зависимости генерации тела.
export interface GenerateBodyDeps {
  loadSections?: (input: GenerationInput) => Promise<PromptSection[]>;
  assemble?: (sections: PromptSection[]) => AssembledPrompt;
  chat?: ChatFn;
}

// Мета записи GeneratedPost (уровень БД, lowercase PostType).
export interface GeneratedPostMeta {
  type: PostType;
  anchorId: string;
  topic: string | null;
  format: string | null;
  // FK на PipelineRun (корень прогона). null для retrieve-only/ручных прогонов.
  pipelineRunId?: string | null;
}