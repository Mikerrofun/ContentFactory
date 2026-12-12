// Загрузка якорей (case/knowledge) для лаунчера: GET /api/anchors.
// Ошибку НЕ глотаем: раньше при 500 (БД недоступна) возвращался EMPTY, и UI
// показывал «Нет якорей (загрузка или БД пуста)», хотя чанки в БД есть.
// Теперь: ретраи (shared withRetry) + throw с понятным сообщением —
// RunLauncher показывает loading/error/retry, а не ложное «пусто».
import { RetryableError, RETRY_DEFAULTS, withRetry } from "@/shared/lib/net/with-retry";
import type { AnchorMeta, AnchorsByPillar, Pillar } from "../model/types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

// Таймаут одной попытки: при недоступной БД сервер отвечает 500 примерно через
// 49 с (connect timeout пулера Supabase) — 60 с, чтобы успеть получить настоящий
// ответ/ошибку сервера, а не оборвать запрос раньше времени.
const ATTEMPT_TIMEOUT_MS = 60_000;

export interface FetchAnchorsOptions {
  signal?: AbortSignal;
  attempts?: number;
}

function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

function normalizeAnchor(raw: unknown): AnchorMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.id !== "string" || !a.id.trim()) return null;
  return {
    id: a.id,
    type: typeof a.type === "string" ? a.type : "",
    topic: typeof a.topic === "string" && a.topic.trim() ? a.topic : null,
    pillars: Array.isArray(a.pillars)
      ? a.pillars.filter((v): v is string => typeof v === "string" && (PILLARS as string[]).includes(v))
      : [],
    depletion: typeof a.depletion === "number" && Number.isFinite(a.depletion) ? a.depletion : 0,
  };
}

// Чистый парсер ответа сервера (только валидные якоря с непустым id) — вынесен для тестов.
export function normalizeAnchors(json: unknown): AnchorsByPillar {
  const out: AnchorsByPillar = { PROOF: [], METHOD: [], TRUST: [], HUMAN: [] };
  if (!json || typeof json !== "object") return out;
  const p = (json as { pillars?: unknown }).pillars;
  if (!p || typeof p !== "object" || Array.isArray(p)) return out;
  const rec = p as Record<string, unknown>;
  for (const pillar of PILLARS) {
    const arr = rec[pillar];
    if (!Array.isArray(arr)) continue;
    out[pillar] = arr.map(normalizeAnchor).filter((a): a is AnchorMeta => a !== null);
  }
  return out;
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error;
  } catch {
    /* тело не JSON — ниже общий текст */
  }
  return `HTTP ${res.status}`;
}

async function fetchOnce(signal?: AbortSignal): Promise<AnchorsByPillar> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    let res: Response;
    try {
      res = await fetch("/api/anchors", { cache: "no-store", signal: ctrl.signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (ctrl.signal.aborted) {
        throw new RetryableError(`GET /api/anchors: нет ответа за ${ATTEMPT_TIMEOUT_MS / 1000} c`, 408);
      }
      throw e; // TypeError (fetch failed) — ретраится shared-логикой
    }
    if (!res.ok) {
      const msg = `GET /api/anchors ${res.status}: ${await readErrorDetail(res)}`;
      // 408/429/5xx — ретраим; прочие 4xx — сразу в UI.
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new RetryableError(msg, res.status);
      throw new Error(msg);
    }
    try {
      return normalizeAnchors(await res.json());
    } catch {
      throw new RetryableError("GET /api/anchors: невалидный JSON в ответе", 502);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

// Бросает при ошибке загрузки (после ретраев) — вызывающий код показывает error/retry.
// AbortError пробрасывается как есть (размонтирование/сброс), его не считаем ошибкой загрузки.
export async function fetchAnchors(opts: FetchAnchorsOptions = {}): Promise<AnchorsByPillar> {
  try {
    return await withRetry(() => fetchOnce(opts.signal), {
      attempts: opts.attempts ?? RETRY_DEFAULTS.attempts,
      backoffMs: RETRY_DEFAULTS.backoffMs,
      signal: opts.signal,
    });
  } catch (e) {
    if (opts.signal?.aborted || (isAbortError(e) && opts.signal?.aborted)) throw e;
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export type { Pillar };