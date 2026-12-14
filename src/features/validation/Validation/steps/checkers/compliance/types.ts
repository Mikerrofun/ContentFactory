// Контракты шага compliance. Чистые структуры — без БД/сети.
import type { TextPassport } from "../../analyst/types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { CheckerDeps } from "../types";

// Вход шага: проверяемый текст + паспорт аналитика + метаданные прогона.
// Бандла сознательно НЕТ: достоверность фактов и чисел — территория groundedness;
// compliance судит только формулировки (обещания, давление, штампы) по полному GUARDRAILS.
export interface ComplianceInput {
  text: string;
  passport: TextPassport;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
}

// DI шага: специфичный промт и base грузит раннер (дефолты — ValidationFiles),
// полный GUARDRAILS для третьей части system — из PromptGenerationsFiles;
// здесь подменяются только в тестах.
export interface ComplianceDeps extends CheckerDeps {
  loadGuardrails?: () => Promise<{ text: string; version: string }>;
}
