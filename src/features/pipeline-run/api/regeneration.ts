// Загрузка полной записи RegenerationRun из БД: GET /api/regeneration?pipelineRunId=.
import { REGEN_FETCH_ATTEMPTS, REGEN_FETCH_RETRY_MS } from "../config";
import { setRegenerationData } from "../model/store";
import type {
  PromptFileRef,
  RegenerationData,
  RegenerationDiffView,
  RegenerationMode,
  RegenerationParagraphDiffView,
  RegenerationStatus,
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

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function normalizeStatus(v: unknown): RegenerationStatus {
  return v === "done" || v === "skipped" || v === "failed" ? v : "failed";
}

function normalizeMode(v: unknown): RegenerationMode | null {
  return v === "surgical" || v === "deep" ? v : null;
}

function normalizeUsedFiles(raw: unknown): PromptFileRef[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isRecord(item) || typeof item.name !== "string") return [];
    return [{ name: item.name, version: typeof item.version === "string" ? item.version : "" }];
  });
}

function normalizeParagraphs(raw: unknown): RegenerationParagraphDiffView[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item, idx) => {
    if (!isRecord(item)) return [];
    const st = item.status;
    if (st !== "unchanged" && st !== "modified" && st !== "added" && st !== "removed") return [];
    return [
      {
        index: typeof item.index === "number" && Number.isFinite(item.index) ? item.index : idx + 1,
        status: st,
        before: typeof item.before === "string" ? item.before : null,
        after: typeof item.after === "string" ? item.after : null,
      },
    ];
  });
}

export function normalizeRegenerationDiff(raw: unknown): RegenerationDiffView | null {
  if (!isRecord(raw)) return null;
  const wordEditRatio = asNullableNumber(raw.wordEditRatio);
  return {
    paragraphs: normalizeParagraphs(raw.paragraphs),
    changedParagraphs: asNumber(raw.changedParagraphs),
    totalParagraphs: asNumber(raw.totalParagraphs),
    editRatio: asNumber(raw.editRatio),
    ...(wordEditRatio !== null ? { wordEditRatio } : {}),
    lenBefore: asNumber(raw.lenBefore),
    lenAfter: asNumber(raw.lenAfter),
    antiCountBefore: asNumber(raw.antiCountBefore),
    antiCountAfter: asNumber(raw.antiCountAfter),
    usedFiles: normalizeUsedFiles(raw.usedFiles),
  };
}

export function normalizeRegeneration(raw: unknown): RegenerationData | null {
  if (!isRecord(raw)) return null;
  const regeneratedText = typeof raw.regeneratedText === "string" ? raw.regeneratedText : null;
  return {
    status: normalizeStatus(raw.status),
    mode: normalizeMode(raw.mode),
    usedFullBundle: raw.usedFullBundle === true,
    oldText: typeof raw.oldText === "string" ? raw.oldText : null,
    regeneratedText,
    diff: normalizeRegenerationDiff(raw.diff),
    bestExampleIds: asStringArray(raw.bestExampleIds),
    model: typeof raw.model === "string" ? raw.model : null,
    promptVersion: typeof raw.promptVersion === "string" ? raw.promptVersion : null,
    cost: asNullableNumber(raw.cost),
    hasText: Boolean(regeneratedText?.trim()),
    error: null,
    fetchState: "loaded",
    fetchError: null,
  };
}

export async function fetchRegeneration(runId: string): Promise<void> {
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= REGEN_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(`/api/regeneration?pipelineRunId=${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { regeneration?: unknown };
      const data = normalizeRegeneration(body?.regeneration);
      if (data) {
        setRegenerationData(runId, data, "loaded", null);
        return;
      }
      lastError = "запись RegenerationRun ещё не появилась";
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < REGEN_FETCH_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, REGEN_FETCH_RETRY_MS * attempt));
    }
  }
  setRegenerationData(runId, null, "error", lastError);
}
