// Единый параметризованный контракт логов ошибок шагов без дублирования между PipelineRun и ValidationRun.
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

export type ValidationErrorStep =
  | "analyst"
  | "groundedness"
  | "compliance"
  | "voice_tone"
  | "ai_tells"
  | "structure"
  | "synthesizer";

export interface StepErrorEntry<S extends string = string> {
  step: S;
  message: string;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at: string;
}

export type PipelineStepError = StepErrorEntry<PipelineErrorStep>;
export type ValidationStepError = StepErrorEntry<ValidationErrorStep>;

function asPositiveInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

// Единый нормализатор для PipelineRun.stepErrors и ValidationRun.stepErrors.
// Fallback на legacy-поля subStep / attempt сохранён для обратной совместимости
// с историческими строками ValidationRun.stepErrors, записанными до унификации контракта.
export function normalizeStepErrors<S extends string = string>(raw: unknown): StepErrorEntry<S>[] {
  if (!Array.isArray(raw)) return [];
  const out: StepErrorEntry<S>[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const step =
      typeof rec.step === "string"
        ? rec.step
        : typeof rec.subStep === "string"
          ? rec.subStep
          : null;
    const message = typeof rec.message === "string" ? rec.message : null;
    if (!step || !message) continue;

    const entry: StepErrorEntry<S> = {
      step: step as S,
      message,
      fatal: Boolean(rec.fatal),
      at: typeof rec.at === "string" ? rec.at : "",
    };
    const attempts = asPositiveInt(rec.attempts) ?? asPositiveInt(rec.attempt);
    if (attempts !== undefined) entry.attempts = attempts;
    if (typeof rec.model === "string" || rec.model === null) entry.model = rec.model;
    out.push(entry);
  }
  return out;
}
