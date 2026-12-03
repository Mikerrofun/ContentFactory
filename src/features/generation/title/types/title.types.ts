// Контракты title-шага. Чистые структуры — без БД/сети.
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type { Pillar, PostType } from "../../BodyGeneration/types/generation.types";

export interface TitleInput {
  topic: string | null;
  pillar: Pillar;
  type: PostType;
  format: string | null;
  // Тело поста — заголовок генерируется только по нему.
  body: string;
  // Промпт-файлы title-шага: 6 статики + title-examples + title-skill.
  files: Map<string, string>;
}

export interface TitleOutput {
  title: string;
}

export type GenerateTitleFn = (input: TitleInput, chat: ChatFn) => Promise<TitleOutput>;