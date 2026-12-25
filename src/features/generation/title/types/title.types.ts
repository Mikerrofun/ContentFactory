// Контракты title-шага. Чистые структуры — без БД/сети.
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type { PromptFileRef } from "../../BodyGeneration/types/generation.types";
import type { Pillar } from "../../BodyGeneration/types/generation.types";

export interface TitleInput {
  topic: string | null;
  pillar: Pillar;
  format: string | null;
  // Тело поста — заголовок генерируется только по нему.
  body: string;
  // Промпт-файлы title-шага: 6 статики + title-examples + title-skill.
  files: Map<string, string>;
  // Ссылки на файлы (имя + версия) — для вывода (не в БД). Опционально.
  fileRefs?: PromptFileRef[];
}

export interface TitleOutput {
  title: string;
  // Модель, которая реально сгенерировала заголовок (primary/fallback).
  model: string;
  fallback: boolean;
  // Использованные промпт-файлы (имя + версия).
  files: PromptFileRef[];
  // Стоимость вызова (USD; free → 0).
  cost: number;
  attempts?: number;
}

export type GenerateTitleFn = (input: TitleInput, chat: ChatFn) => Promise<TitleOutput>;