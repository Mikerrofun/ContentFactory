// Паспорт аналитика из БД: GET /api/validation?pipelineRunId= → setValidationPassport.
// Событие validated несёт только факт/модель/ошибку — паспорт живёт в ValidationRun.analysis.
import { setValidationPassport } from "../model/store";
import type { PassportView, ValidationEntryView } from "../model/types";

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

export function normalizeEntry(raw: unknown): ValidationEntryView | null {
  if (!isRecord(raw)) return null;
  return {
    round: asNumber(raw.round),
    model: typeof raw.model === "string" ? raw.model : null,
    cost: typeof raw.cost === "number" && Number.isFinite(raw.cost) ? raw.cost : null,
    promptVersion: typeof raw.promptVersion === "string" ? raw.promptVersion : null,
    passport: normalizePassport(raw.passport),
  };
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
      const body = (await res.json()) as { entry?: unknown };
      const entry = normalizeEntry(body?.entry);
      if (entry && entry.passport) {
        setValidationPassport(runId, entry, "loaded");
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
