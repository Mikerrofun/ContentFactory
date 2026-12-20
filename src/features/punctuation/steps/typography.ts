// Шаг 1: бесплатный идемпотентный микро-проход пробелов и пустых строк.
// Реализация вынесена в shared, чтобы её без дублирования переиспользовал /compare.
import { applyTypographyRules as applySharedTypographyRules } from "@/shared/lib/punctuation/apply-edits";
import type { PunctuationEdit } from "../types/punctuation.types";

export interface TypographyStepResult {
  textAfterRules: string;
  ruleEdits: PunctuationEdit[];
}

export function applyTypographyRules(text: string): TypographyStepResult {
  const result = applySharedTypographyRules(text);
  return {
    textAfterRules: result.textAfterRules,
    ruleEdits: result.ruleEdits as PunctuationEdit[],
  };
}
