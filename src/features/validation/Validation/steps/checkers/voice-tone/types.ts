// Контракты шага voice_tone. Чистые структуры — без БД/сети.
import type { TextPassport } from "../../analyst/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { CheckerDeps } from "../types";

// Вход шага: проверяемый текст + паспорт аналитика + метаданные прогона.
// Бандла сознательно НЕТ: достоверность фактов и чисел — территория groundedness;
// voice_tone судит только тон формулировок. Третьей части system у него нет:
// две части, как у groundedness (base + специфичный промт).
export interface VoiceToneInput {
  text: string;
  passport: TextPassport;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// DI шага: специфичный промт и base грузит раннер (дефолты — ValidationFiles),
// здесь подменяются только в тестах. Доп. loader'ов нет: loadExtraSystem не используется.
export type VoiceToneDeps = CheckerDeps;
