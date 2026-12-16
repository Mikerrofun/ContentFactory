// Подэтапы Validation: пустые статусы, нормализация легаси-снапшотов и слияние с БД.
import { VALIDATION_STEP_ORDER } from "../config";
import type {
  CheckerConclusionView,
  CheckerIssueSeverity,
  PassportView,
  ValidationData,
  ValidationEntryView,
  ValidationStepId,
  ValidationStepStatus,
  ValidationSubStepView,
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
    verdict: null,
    promptVersion: null,
    round: null,
    fetchState: "idle",
    fetchError: null,
    subSteps: emptySubSteps(),
  };
}

const STEP_STATUSES: ValidationStepStatus[] = ["pending", "active", "done", "error"];

// Легаси-снапшоты: subSteps появились позже — отсутствующие подэтапы добираем pending.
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
      error: asString(item.error),
    };
  }
  return out;
}

export function hasLiveSubSteps(data: ValidationData): boolean {
  return VALIDATION_STEP_ORDER.some((step) => data.subSteps[step]?.status !== "pending");
}

// Снимок прогресса из ValidationRun.progress (БД): статусы, мета и результаты подэтапов.
// Паспорт/чек берём из progress, если они там есть; иначе сохраняем уже загруженные.
export function applyProgress(
  subSteps: Record<ValidationStepId, ValidationSubStepView>,
  raw: unknown,
): Record<ValidationStepId, ValidationSubStepView> {
  if (!isRecord(raw)) return subSteps;
  const next = { ...subSteps };
  for (const step of VALIDATION_STEP_ORDER) {
    const item = raw[step];
    if (!isRecord(item)) continue;
    const prev = next[step] ?? emptySubStep(step);
    const status =
      typeof item.status === "string" && STEP_STATUSES.includes(item.status as ValidationStepStatus)
        ? (item.status as ValidationStepStatus)
        : prev.status;
    next[step] = {
      ...prev,
      status,
      model: asString(item.model) ?? prev.model,
      cost: asNumber(item.cost) ?? prev.cost,
      promptVersion: asString(item.promptVersion) ?? prev.promptVersion,
      passport: normalizeLivePassport(item.passport) ?? prev.passport,
      check: normalizeLiveCheck(item.check) ?? prev.check,
      error: asString(item.error) ?? (status === "error" ? prev.error : null),
    };
  }
  return next;
}

// Живое заключение чекера из SSE: та же форма, что CheckerConclusionView, но с защитой
// от null-score/битых issues (в CheckerEntry score nullable по типу).
export function normalizeLiveCheck(raw: unknown): CheckerConclusionView | null {
  if (!isRecord(raw) || typeof raw.checkerId !== "string") return null;
  const score = asNumber(raw.score);
  if (score === null) return null;
  const issues = Array.isArray(raw.issues)
    ? raw.issues.flatMap((issue) => {
        if (!isRecord(issue)) return [];
        const severity = issue.severity;
        if (typeof issue.quote !== "string" || typeof issue.reason !== "string") return [];
        if (severity !== "high" && severity !== "medium" && severity !== "low") return [];
        return [
          {
            quote: issue.quote,
            ...(typeof issue.claimId === "string" ? { claimId: issue.claimId } : {}),
            reason: issue.reason,
            severity: severity as CheckerIssueSeverity,
          },
        ];
      })
    : [];
  return {
    checkerId: raw.checkerId,
    round: asNumber(raw.round) ?? 0,
    score,
    issues,
    model: asString(raw.model),
    cost: asNumber(raw.cost),
    attempts: asNumber(raw.attempts),
    droppedQuotes: asNumber(raw.droppedQuotes),
    promptVersion: asString(raw.promptVersion),
  };
}

export function normalizeLivePassport(raw: unknown): PassportView | null {
  if (!isRecord(raw) || !isRecord(raw.metrics)) return null;
  return raw as unknown as PassportView;
}

// После validated паспорт и checks приходят из БД: добираем ими подэтапы, если
// событий validation_step не было (старый бэк) или часть событий потерялась.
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
    next[step] = {
      ...prev,
      status: prev.status === "error" ? "error" : "done",
      check: prev.check ?? check,
      model: prev.model ?? check.model,
      cost: prev.cost ?? check.cost,
      promptVersion: prev.promptVersion ?? check.promptVersion,
    };
  }
  return next;
}
