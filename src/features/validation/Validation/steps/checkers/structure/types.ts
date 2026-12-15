// Контракты шага structure. Чистые структуры — без БД/сети.
import type { TextPassport } from "../../analyst/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { CheckerDeps } from "../types";

// Вход шага: проверяемый текст + паспорт аналитика ЦЕЛИКОМ + метаданные прогона.
// Бандла сознательно НЕТ: достоверность фактов и чисел — территория groundedness;
// structure судит только внутреннюю связность самого текста. Третьей части
// system у него нет: ровно две части (base + специфичный), как у ai_tells.
export interface StructureInput {
  text: string;
  passport: TextPassport;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// DI шага: специфичный промт и base грузит раннер (дефолты — ValidationFiles),
// здесь подменяются только в тестах. Доп. loader'ов нет: loadExtraSystem не используется.
export type StructureDeps = CheckerDeps;
