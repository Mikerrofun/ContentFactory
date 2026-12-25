// Единые контракты логов ошибок шагов без дублирования между PipelineRun и ValidationRun.
// - PipelineStepError хранится ТОЛЬКО в PipelineRun.stepErrors (без подэтапов валидации).
// - ValidationStepError хранится ТОЛЬКО в ValidationRun.stepErrors (автономно для PipelineRun, Post и калибровок).

export type PipelineErrorStep =
  | "bundle"
  | "eval"
  | "assembled"
  | "cleaned"
  | "drafts"
  | "judge"
  | "regeneration"
  | "punctuation"
  | "title"
  | "timeout";

export interface PipelineStepError {
  step: PipelineErrorStep;
  message: string;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at: string;
}

export interface ValidationStepError {
  subStep: string;
  slot?: "A" | "B";
  attempt?: number;
  message: string;
  fatal: boolean;
  model?: string | null;
  at: string;
}

export function normalizePipelineStepErrors(raw: unknown): PipelineStepError[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is PipelineStepError =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as Record<string, unknown>).step === "string" &&
      typeof (item as Record<string, unknown>).message === "string",
  );
}

export function normalizeValidationStepErrors(raw: unknown): ValidationStepError[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is ValidationStepError =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as Record<string, unknown>).subStep === "string" &&
      typeof (item as Record<string, unknown>).message === "string",
  );
}
