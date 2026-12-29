// Строгий параметризованный контракт логов ошибок шагов без legacy-адаптеров.
// - PipelineStepError хранится ТОЛЬКО в PipelineRun.stepErrors (без подэтапов валидации).
// - ValidationStepError хранится ТОЛЬКО в ValidationRun.stepErrors (автономно для PipelineRun, Post и калибровок).
import {
  classifyStepError,
  formatErrorMessage,
  isValidErrorCode,
  type ErrorCode,
} from "./error-codes";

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

export type DepletionErrorStep =
  | "post_facts"
  | "embeddings"
  | "fact_judge";

export interface StepErrorEntry<S extends string = string> {
  step: S;
  code: ErrorCode;
  message: string;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at: string;
}

export type PipelineStepError = StepErrorEntry<PipelineErrorStep>;
export type ValidationStepError = StepErrorEntry<ValidationErrorStep>;
export type DepletionStepError = StepErrorEntry<DepletionErrorStep>;

export interface CreateStepErrorInput<S extends string = string> {
  step: S;
  error?: unknown;
  message?: string;
  code?: ErrorCode;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at?: string;
}

function asNonNegInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

export function createStepError<S extends string = string>(
  input: CreateStepErrorInput<S>,
): StepErrorEntry<S> {
  const code = input.code ?? classifyStepError(input.error ?? input.message ?? "");
  const message = formatErrorMessage(input.message ?? input.error ?? code);
  const entry: StepErrorEntry<S> = {
    step: input.step,
    code,
    message,
    fatal: input.fatal,
    at: input.at ?? new Date().toISOString(),
  };
  const attempts = asNonNegInt(input.attempts);
  if (attempts !== undefined) entry.attempts = attempts;
  if (typeof input.model === "string" || input.model === null) entry.model = input.model;
  return entry;
}

// Строгий нормализатор для PipelineRun.stepErrors и ValidationRun.stepErrors.
// Записи без валидного step, валидного code (из ERROR_CATALOG) или непустого message отбрасываются.
export function normalizeStepErrors<S extends string = string>(raw: unknown): StepErrorEntry<S>[] {
  if (!Array.isArray(raw)) return [];
  const out: StepErrorEntry<S>[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const step = typeof rec.step === "string" && rec.step.trim().length > 0 ? rec.step : null;
    const code = isValidErrorCode(rec.code) ? rec.code : null;
    const message = typeof rec.message === "string" && rec.message.trim().length > 0 ? rec.message : null;
    if (!step || !code || !message) continue;

    const entry: StepErrorEntry<S> = {
      step: step as S,
      code,
      message,
      fatal: Boolean(rec.fatal),
      at: typeof rec.at === "string" ? rec.at : "",
    };
    const attempts = asNonNegInt(rec.attempts);
    if (attempts !== undefined) entry.attempts = attempts;
    if (typeof rec.model === "string" || rec.model === null) entry.model = rec.model;
    out.push(entry);
  }
  return out;
}
