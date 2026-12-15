// Контракты шага ai_tells. Чистые структуры — без БД/сети.
import type { TextPassport } from "../../analyst/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { CheckerDeps } from "../types";

// Вход шага: проверяемый текст + паспорт аналитика + метаданные прогона.
// Бандла сознательно НЕТ: достоверность фактов и чисел — территория groundedness;
// ai_tells судит только форму изложения (признаки машинного письма). Третьей части
// system у него нет: две части, как у groundedness/voice_tone (base + специфичный).
export interface AiTellsInput {
  text: string;
  passport: TextPassport;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// DI шага: специфичный промт и base грузит раннер (дефолты — ValidationFiles),
// здесь подменяются только в тестах. Доп. loader'ов нет: loadExtraSystem не используется.
export type AiTellsDeps = CheckerDeps;
