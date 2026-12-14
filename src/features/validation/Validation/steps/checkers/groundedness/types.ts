// Контракты шага groundedness. Чистые структуры — без БД/сети.
import type { TextPassport } from "../../analyst/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { CheckerDeps } from "../types";

// Вход шага: проверяемый текст + паспорт аналитика + бандл (единственный источник сверки).
// Без бандла шаг не зовётся в LLM: оркестратор пишет error-entry (см. steps/checkers в оркестраторе).
export interface GroundednessInput {
  text: string;
  passport: TextPassport;
  bundleContext: string;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// DI шага: специфичный промт и base грузит раннер (дефолты — ValidationFiles),
// здесь подменяются только в тестах.
export type GroundednessDeps = CheckerDeps;
