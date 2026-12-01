// Типы парсинга чанкера `audience` (в файле типов, не в логике).
import type { AudienceEmotion } from "../lib/types";

// Сырая фраза из AUDIENCE.md до сборки в AudienceChunk.
export interface RawPhrase {
  text: string;
  emotion: AudienceEmotion;
}

// Группа подряд идущих фраз одной секции (1 группа → 1 AudienceChunk).
export interface PhraseGroup {
  phrases: string[];
  emotion: AudienceEmotion;
}