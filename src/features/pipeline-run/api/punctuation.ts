// Загрузка полной записи PunctuationRun из БД: GET /api/punctuation?pipelineRunId=.
import { PUNCT_FETCH_ATTEMPTS, PUNCT_FETCH_RETRY_MS } from "../config";
import { setPunctuationData } from "../model/store";
import type {
  PunctuationCategoryView,
  PunctuationData,
  PunctuationDiffView,
  PunctuationEditStatusView,
  PunctuationEditView,
  PunctuationSourceView,
  PunctuationStatus,
} from "../model/types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function normalizeStatus(v: unknown): PunctuationStatus {
  return v === "done" || v === "clean" || v === "failed" ? v : "failed";
}

function normalizeCategory(v: unknown): PunctuationCategoryView | null {
  return v === "punctuation" || v === "orthography" || v === "typography" ? v : null;
}

function normalizeSource(v: unknown): PunctuationSourceView | null {
  return v === "rule" || v === "llm" ? v : null;
}

function normalizeEditStatus(v: unknown): PunctuationEditStatusView | null {
  return v === "applied" || v === "rejected" ? v : null;
}

function normalizeEdits(raw: unknown): PunctuationEditView[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isRecord(item)) return [];
    const category = normalizeCategory(item.category);
    const source = normalizeSource(item.source);
    const status = normalizeEditStatus(item.status);
    if (!category || !source || !status) return [];
    return [
      {
        paragraph: typeof item.paragraph === "string" ? item.paragraph : "P1",
        source,
        category,
        status,
        find: typeof item.find === "string" ? item.find : "",
        replace: typeof item.replace === "string" ? item.replace : "",
        reason: typeof item.reason === "string" ? item.reason : "",
        ...(typeof item.start === "number" && Number.isFinite(item.start) ? { start: item.start } : {}),
        ...(typeof item.end === "number" && Number.isFinite(item.end) ? { end: item.end } : {}),
        ...(typeof item.round === "number" && Number.isFinite(item.round) ? { round: item.round } : {}),
        ...(typeof item.rejectReason === "string" ? { rejectReason: item.rejectReason } : {}),
      },
    ];
  });
}

export function normalizePunctuationDiff(raw: unknown): PunctuationDiffView | null {
  if (!isRecord(raw)) return null;
  const edits = normalizeEdits(raw.edits);
  const summaryRec = isRecord(raw.summary) ? raw.summary : {};
  const byCat = isRecord(summaryRec.byCategory) ? summaryRec.byCategory : {};
  const bySrc = isRecord(summaryRec.bySource) ? summaryRec.bySource : {};
  return {
    edits,
    summary: {
      applied: asNumber(summaryRec.applied),
      rejected: asNumber(summaryRec.rejected),
      byCategory: {
        punctuation: asNumber(byCat.punctuation),
        orthography: asNumber(byCat.orthography),
        typography: asNumber(byCat.typography),
      },
      bySource: {
        rule: asNumber(bySrc.rule),
        llm: asNumber(bySrc.llm),
      },
    },
  };
}

export function normalizePunctuation(raw: unknown): PunctuationData | null {
  if (!isRecord(raw)) return null;
  return {
    status: normalizeStatus(raw.status),
    score: asNullableNumber(raw.score),
    errorCount: asNumber(raw.errorCount),
    durationMs: asNullableNumber(raw.durationMs),
    model: typeof raw.model === "string" ? raw.model : null,
    promptVersion: typeof raw.promptVersion === "string" ? raw.promptVersion : null,
    diff: normalizePunctuationDiff(raw.diff),
    error: null,
    cost: asNullableNumber(raw.cost),
    fetchState: "loaded",
    fetchError: null,
  };
}

export async function fetchPunctuation(runId: string): Promise<void> {
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= PUNCT_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(`/api/punctuation?pipelineRunId=${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { punctuation?: unknown };
      const data = normalizePunctuation(body?.punctuation);
      if (data) {
        setPunctuationData(runId, data, "loaded", null);
        return;
      }
      lastError = "запись PunctuationRun ещё не появилась";
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < PUNCT_FETCH_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, PUNCT_FETCH_RETRY_MS * attempt));
    }
  }
  setPunctuationData(runId, null, "error", lastError);
}
