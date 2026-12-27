// Подэтапы Validation: пустые статусы, нормализация из localStorage и слияние с БД.
import { VALIDATION_STEP_ORDER } from "../config";
import type {
  CheckerConclusionView,
  PassportView,
  ValidationData,
  ValidationEntryView,
  ValidationStepId,
  ValidationStepStatus,
  ValidationSubStepView,
  ValidationSummaryView,
} from "./types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function emptySubStep(step: ValidationStepId): ValidationSubStepView {
  return {
    step,
    status: "pending",
    model: null,
    cost: null,
    promptVersion: null,
    passport: null,
    check: null,
    summary: null,
    error: null,
  };
}

export function emptySubSteps(): Record<ValidationStepId, ValidationSubStepView> {
  const out = {} as Record<ValidationStepId, ValidationSubStepView>;
  for (const step of VALIDATION_STEP_ORDER) out[step] = emptySubStep(step);
  return out;
}

export function emptyValidationData(): ValidationData {
  return {
    model: null,
    cost: null,
    hasPassport: false,
    error: null,
    passport: null,
    checks: [],
    summary: null,
    verdict: null,
    promptVersion: null,
    round: null,
    fetchState: "idle",
    fetchError: null,
    subSteps: emptySubSteps(),
  };
}

const STEP_STATUSES: ValidationStepStatus[] = ["pending", "active", "done", "error"];

// Нормализация subSteps при гидрации из localStorage: отсутствующие подэтапы добираем pending.
export function normalizeSubSteps(raw: unknown): Record<ValidationStepId, ValidationSubStepView> {
  const out = emptySubSteps();
  if (!isRecord(raw)) return out;
  for (const step of VALIDATION_STEP_ORDER) {
    const item = raw[step];
    if (!isRecord(item)) continue;
    const status =
      typeof item.status === "string" && STEP_STATUSES.includes(item.status as ValidationStepStatus)
        ? (item.status as ValidationStepStatus)
        : "pending";
    out[step] = {
      step,
      status,
      model: asString(item.model),
      cost: asNumber(item.cost),
      promptVersion: asString(item.promptVersion),
      passport: isRecord(item.passport) ? (item.passport as unknown as PassportView) : null,
      check: isRecord(item.check) ? (item.check as unknown as CheckerConclusionView) : null,
      summary: isRecord(item.summary) ? (item.summary as unknown as ValidationSummaryView) : null,
      error: asString(item.error),
    };
  }
  return out;
}

export function hasLiveSubSteps(data: ValidationData): boolean {
  return VALIDATION_STEP_ORDER.some((step) => data.subSteps[step]?.status !== "pending");
}

// Справочное среднее арифметическое score по чекерам (строго для UI-витрины,
// на серверный вердикт ValidationRun.verdict не влияет).
// У CheckerConclusionView нет поля error (невалидные/упавшие чеки отсекаются в normalizeChecks),
// а для живых subSteps дополнительно проверяем sub.error == null.
export function computeAverageCheckerScore(data: ValidationData): number | null {
  const checks = data.checks ?? [];
  const scores: number[] = [];

  if (checks.length > 0) {
    for (const check of checks) {
      if (typeof check.score === "number" && Number.isFinite(check.score)) {
        scores.push(check.score);
      }
    }
  } else {
    for (const step of VALIDATION_STEP_ORDER) {
      if (step === "analyst" || step === "synthesizer") continue;
      const sub = data.subSteps[step];
      if (
        sub?.status === "done" &&
        sub.error == null &&
        typeof sub.check?.score === "number" &&
        Number.isFinite(sub.check.score)
      ) {
        scores.push(sub.check.score);
      }
    }
  }

  if (scores.length === 0) return null;
  return scores.reduce((sum, s) => sum + s, 0) / scores.length;
}

// После validated (и на validation_step=done) паспорт и checks приходят из БД: добираем ими подэтапы.
export function mergeEntryIntoSubSteps(
  subSteps: Record<ValidationStepId, ValidationSubStepView>,
  entry: ValidationEntryView,
): Record<ValidationStepId, ValidationSubStepView> {
  const next = { ...subSteps };
  if (entry.passport) {
    const prev = next.analyst;
    next.analyst = {
      ...prev,
      status: prev.status === "error" ? "error" : "done",
      passport: prev.passport ?? entry.passport,
      model: prev.model ?? entry.model,
      cost: prev.cost ?? entry.cost,
      promptVersion: prev.promptVersion ?? entry.promptVersion,
    };
  }
  for (const check of entry.checks) {
    const step = check.checkerId as ValidationStepId;
    if (!(step in next)) continue;
    const prev = next[step];
    const nextCheck =
      prev.check && (prev.check.cost != null || check.cost == null) ? prev.check : check;
    next[step] = {
      ...prev,
      status: prev.status === "error" ? "error" : "done",
      check: nextCheck,
      model: prev.model ?? check.model,
      cost: prev.cost ?? check.cost,
      promptVersion: prev.promptVersion ?? check.promptVersion,
    };
  }
  if (entry.summary) {
    const prev = next.synthesizer;
    const nextSummary =
      prev.summary && (prev.summary.cost != null || entry.summary.cost == null)
        ? prev.summary
        : entry.summary;
    next.synthesizer = {
      ...prev,
      status: prev.status === "error" ? "error" : "done",
      summary: nextSummary,
      model: prev.model ?? entry.summary.model,
      cost: prev.cost ?? entry.summary.cost,
      promptVersion: prev.promptVersion ?? entry.summary.promptVersion,
      error: prev.error ?? entry.summary.error,
    };
  }
  return next;
}
