// Паспорт и заключения чекеров из БД: GET /api/validation?pipelineRunId=.
// События validated/validation_step — только сигналы; данные живут в ValidationRun
// (analysis, checks, verdict).
import { setValidationPassport, setValidationSnapshot } from "../model/store";
import type {
  CheckerConclusionView,
  CheckerIssueSeverity,
  PassportView,
  ValidationEntryView,
  ValidationSummaryView,
  ValidationVerdict,
} from "../model/types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function asRecordArray(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

function normalizeVerdict(raw: unknown): ValidationVerdict | null {
  return raw === "pass" || raw === "warn" || raw === "fail" ? raw : null;
}

function normalizeChecks(raw: unknown): CheckerConclusionView[] {
  return asRecordArray(raw).flatMap((check) => {
    // Заключение чекера не выбрасываем из-за score: даже без оценки (score=null)
    // это валидатор с моделью/ценой/находками, и он должен попасть в дамп.
    if (typeof check.checkerId !== "string") return [];

    const score =
      typeof check.score === "number" &&
      Number.isFinite(check.score) &&
      check.score >= 0 &&
      check.score <= 1
        ? check.score
        : null;

    const issues = asRecordArray(check.issues).flatMap((issue) => {
      const severity = issue.severity;
      if (
        typeof issue.quote !== "string" ||
        typeof issue.reason !== "string" ||
        (severity !== "high" && severity !== "medium" && severity !== "low")
      ) {
        return [];
      }
      return [{
        quote: issue.quote,
        ...(typeof issue.paragraph === "string" ? { paragraph: issue.paragraph } : {}),
        ...(typeof issue.claimId === "string" ? { claimId: issue.claimId } : {}),
        reason: issue.reason,
        severity: severity as CheckerIssueSeverity,
        ...(typeof issue.agreedByBoth === "boolean" ? { agreedByBoth: issue.agreedByBoth } : {}),
      }];
    });

    const metrics: Record<string, number> = {};
    if (isRecord(check.metrics)) {
      for (const [key, value] of Object.entries(check.metrics)) {
        if (typeof value === "number" && Number.isFinite(value)) metrics[key] = value;
      }
    }

    return [{
      checkerId: check.checkerId,
      round: asNumber(check.round),
      score,
      issues,
      model: typeof check.model === "string" ? check.model : null,
      cost: typeof check.cost === "number" && Number.isFinite(check.cost) ? check.cost : null,
      attempts: typeof check.attempts === "number" && Number.isFinite(check.attempts) ? check.attempts : null,
      droppedQuotes:
        typeof check.droppedQuotes === "number" && Number.isFinite(check.droppedQuotes)
          ? check.droppedQuotes
          : null,
      promptVersion: typeof check.promptVersion === "string" ? check.promptVersion : null,
      basePromptVersion: typeof check.basePromptVersion === "string" ? check.basePromptVersion : null,
      metrics: Object.keys(metrics).length > 0 ? metrics : null,
      error: typeof check.error === "string" ? check.error : null,
    }];
  });
}

// Нормализация сырого JSON из БД в шейп PassportView: отсутствующие/битые поля →
// пустые массивы/нули (паспорт в БД всегда нормализован валидатором, это страховка).
export function normalizePassport(raw: unknown): PassportView | null {
  if (!isRecord(raw)) return null;
  const transitions = isRecord(raw.transitions) ? raw.transitions : {};
  const metrics = isRecord(raw.metrics) ? raw.metrics : {};
  const title = isRecord(raw.title)
    ? { quote: asString(raw.title.quote), observations: asStringArray(raw.title.observations) }
    : undefined;
  return {
    summary: asString(raw.summary),
    paragraphs: asRecordArray(raw.paragraphs).map((p) => ({
      index: asNumber(p.index),
      function: asString(p.function),
      linkToNeighbor: typeof p.linkToNeighbor === "string" ? p.linkToNeighbor : null,
      chars: asNumber(p.chars),
    })),
    claims: asRecordArray(raw.claims).map((c) => ({
      id: asString(c.id),
      type: asString(c.type),
      text: asString(c.text),
      quote: asString(c.quote),
      paragraphIndex: asNumber(c.paragraphIndex),
    })),
    numbers: asRecordArray(raw.numbers).map((n) => ({
      kind: asString(n.kind),
      value: asString(n.value),
      quote: asString(n.quote),
      paragraphIndex: asNumber(n.paragraphIndex),
    })),
    timeline: asRecordArray(raw.timeline).map((t) => ({
      kind: asString(t.kind),
      quotes: asStringArray(t.quotes),
      paragraphIndex: asNumber(t.paragraphIndex),
    })),
    repetitions: asRecordArray(raw.repetitions).map((r) => ({
      kind: asString(r.kind),
      quotes: asStringArray(r.quotes),
      paragraphIndexes: Array.isArray(r.paragraphIndexes)
        ? r.paragraphIndexes.filter((x): x is number => typeof x === "number" && Number.isFinite(x))
        : [],
    })),
    transitions: {
      openings: asStringArray(transitions.openings),
      finale: asStringArray(transitions.finale),
    },
    voiceObservations: asRecordArray(raw.voiceObservations).map((v) => ({
      tag: asString(v.tag),
      quote: asString(v.quote),
      paragraphIndex: asNumber(v.paragraphIndex),
    })),
    suspicious: asRecordArray(raw.suspicious).map((s) => ({
      quote: asString(s.quote),
      paragraphIndex: asNumber(s.paragraphIndex),
      reason: asString(s.reason),
    })),
    ...(title ? { title } : {}),
    metrics: {
      textLen: asNumber(metrics.textLen),
      paragraphCount: asNumber(metrics.paragraphCount),
      paragraphs: asRecordArray(metrics.paragraphs).map((p) => ({ chars: asNumber(p.chars) })),
      avgSentenceWords: asNumber(metrics.avgSentenceWords),
      longSentenceShare: asNumber(metrics.longSentenceShare),
      antiCount: asNumber(metrics.antiCount),
      bioCount: asNumber(metrics.bioCount),
      emotionalCount: asNumber(metrics.emotionalCount),
      fearClosedCount: asNumber(metrics.fearClosedCount),
      fearClosed: asStringArray(metrics.fearClosed),
      dashDensity: asNumber(metrics.dashDensity),
    },
  };
}

export function normalizeSummary(raw: unknown): ValidationSummaryView | null {
  if (!isRecord(raw)) return null;
  const issues = asRecordArray(raw.issues).flatMap((issue) => {
    const severity = issue.severity;
    if (
      typeof issue.quote !== "string" ||
      typeof issue.reason !== "string" ||
      (severity !== "high" && severity !== "medium" && severity !== "low")
    ) {
      return [];
    }
    return [{
      paragraph: asString(issue.paragraph),
      quote: issue.quote,
      ...(typeof issue.claimId === "string" ? { claimId: issue.claimId } : {}),
      checkers: asStringArray(issue.checkers),
      severity: severity as CheckerIssueSeverity,
      sourceIds: asStringArray(issue.sourceIds),
      reason: issue.reason,
    }];
  });
  const dropped = asRecordArray(raw.dropped).flatMap((item) => {
    if (typeof item.sourceId !== "string" || typeof item.reason !== "string") return [];
    return [{
      sourceId: item.sourceId,
      checkerId: asString(item.checkerId),
      quote: asString(item.quote),
      reason: item.reason,
    }];
  });
  return {
    round: asNumber(raw.round),
    inputCount: asNumber(raw.inputCount),
    issues,
    dropped,
    degraded: raw.degraded === true,
    error: typeof raw.error === "string" ? raw.error : null,
    model: typeof raw.model === "string" ? raw.model : null,
    cost: asNumber(raw.cost),
    promptVersion: typeof raw.promptVersion === "string" ? raw.promptVersion : null,
    attempts: asNumber(raw.attempts),
  };
}

export function normalizeEntry(
  raw: unknown,
  checksRaw?: unknown,
  verdictRaw?: unknown,
  summaryRaw?: unknown,
): ValidationEntryView | null {
  const entry = isRecord(raw) ? raw : null;
  const checks = normalizeChecks(checksRaw ?? entry?.checks);
  const summary = normalizeSummary(summaryRaw ?? entry?.summary);
  if (!entry && checks.length === 0 && !summary) return null;
  return {
    round: entry ? asNumber(entry.round) : null,
    model: entry && typeof entry.model === "string" ? entry.model : null,
    cost: entry && typeof entry.cost === "number" && Number.isFinite(entry.cost) ? entry.cost : null,
    promptVersion: entry && typeof entry.promptVersion === "string" ? entry.promptVersion : null,
    passport: normalizePassport(entry?.passport),
    checks,
    summary,
    verdict: normalizeVerdict(verdictRaw ?? entry?.verdict),
  };
}

// Инкрементальный снимок из ValidationRun (analysis, checks, summary, verdict): GET /api/validation → setValidationSnapshot.
// Вызывается по SSE-сигналу validation_step (status=done) — данные всегда из БД.
export async function fetchValidationSnapshot(runId: string): Promise<void> {
  try {
    const res = await fetch(`/api/validation?pipelineRunId=${encodeURIComponent(runId)}`);
    if (!res.ok) return;
    const body = (await res.json()) as {
      entry?: unknown;
      checks?: unknown;
      summary?: unknown;
      verdict?: unknown;
    };
    const entry = normalizeEntry(body?.entry, body?.checks, body?.verdict, body?.summary);
    if (entry) setValidationSnapshot(runId, entry);
  } catch {
    /* снимок подэтапа — наблюдаемость: ошибка чтения не должна ломать ленту */
  }
}

const PASSPORT_ATTEMPTS = 3;
const PASSPORT_RETRY_MS = 600;

// Паспорт может чуть отставать от события (persist в том же прогоне, но GET идёт
// сразу за validated) — при пустом ответе повторяем пару раз, затем loaded с null.
export async function fetchValidationPassport(runId: string): Promise<void> {
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= PASSPORT_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(`/api/validation?pipelineRunId=${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as {
        entry?: unknown;
        checks?: unknown;
        summary?: unknown;
        verdict?: unknown;
      };
      const entry = normalizeEntry(body?.entry, body?.checks, body?.verdict, body?.summary);
      if (entry && (entry.passport || entry.checks.length > 0 || entry.summary)) {
        setValidationPassport(runId, entry, "loaded", null);
        return;
      }
      lastError = "паспорт ещё не записан";
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < PASSPORT_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, PASSPORT_RETRY_MS * attempt));
    }
  }
  setValidationPassport(runId, null, "error", lastError);
}
