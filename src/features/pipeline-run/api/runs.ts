// Клиент для сравнения прогонов: список из БД, полный прогон, AI-разбор (GLM 5.3).
// Read-only: ничего не пишет в БД. Ошибки не глотаем — вызывающий код показывает их в UI.
import { RetryableError, RETRY_DEFAULTS, isRetryableStatus, withRetry } from "@/shared/lib/net/with-retry";
import type { RunFromDb } from "../model/from-db";

// Зеркало PipelineRunListItem из features/analytics (GET /api/runs): costs уже
// совмещены с ValidationRun.costs, добавлены source/modelProfile/finalTitle/durationMs.
export interface RunListItem {
  id: string;
  source: string;
  modelProfile: string | null;
  type: string;
  anchorId: string | null;
  topic: string | null;
  status: string;
  finalTitle: string | null;
  durationMs: number | null;
  costs: unknown;
  createdAt: string;
  anchor: { id: string; type: string; topic: string | null } | null;
}

export interface RunsListPage {
  runs: RunListItem[];
  total: number;
}

const ATTEMPT_TIMEOUT_MS = 60_000;

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error;
  } catch {
    /* тело не JSON — ниже общий текст */
  }
  return `HTTP ${res.status}`;
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    let res: Response;
    try {
      res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (ctrl.signal.aborted) {
        throw new RetryableError(`${url}: нет ответа за ${ATTEMPT_TIMEOUT_MS / 1000} c`, 408);
      }
      throw e;
    }
    if (!res.ok) {
      const msg = `${url} ${res.status}: ${await readErrorDetail(res)}`;
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new RetryableError(msg, res.status);
      throw new Error(msg);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const DEFAULT_RUNS_LIMIT = 100;

export async function fetchRunsList(opts: { signal?: AbortSignal; limit?: number } = {}): Promise<RunsListPage> {
  const limit = opts.limit ?? DEFAULT_RUNS_LIMIT;
  const body = await withRetry(
    () => fetchJson<{ runs?: RunListItem[]; total?: number }>(`/api/runs?limit=${limit}`, opts.signal),
    {
      attempts: RETRY_DEFAULTS.attempts,
      backoffMs: RETRY_DEFAULTS.backoffMs,
      signal: opts.signal,
    },
  );
  const runs = Array.isArray(body.runs) ? body.runs : [];
  const total = typeof body.total === "number" && Number.isFinite(body.total) ? body.total : runs.length;
  return { runs, total };
}

export async function fetchRunFromDb(id: string, opts: { signal?: AbortSignal } = {}): Promise<RunFromDb> {
  const body = await withRetry(
    () => fetchJson<{ run?: RunFromDb }>(`/api/runs/${encodeURIComponent(id)}`, opts.signal),
    { attempts: RETRY_DEFAULTS.attempts, backoffMs: RETRY_DEFAULTS.backoffMs, signal: opts.signal },
  );
  if (!body.run) throw new Error("Прогон не найден");
  return body.run;
}

// AI-разбор: сервер сам собирает дампы из БД и зовёт GLM 5.3. Вызов тяжёлый
// (до ~2 мин), поэтому ретраим ретраебельные ошибки (сеть, 408/429/5xx, пустой
// ответ); 4xx показываем как есть. onAttempt — для «Попытка N из M» в UI.
const COMPARE_ATTEMPT_TIMEOUT_MS = 150_000; // сервер ждёт LLM до 120 с + запас
const COMPARE_ATTEMPTS = 3;
const COMPARE_BACKOFF_MS = 2_000;

export async function requestCompare(
  aId: string,
  bId: string,
  opts: { onAttempt?: (attempt: number, attempts: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  return withRetry(
    async (attempt) => {
      opts.onAttempt?.(attempt, COMPARE_ATTEMPTS);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), COMPARE_ATTEMPT_TIMEOUT_MS);
      const onAbort = () => ctrl.abort();
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        let res: Response;
        try {
          res = await fetch("/api/compare", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ aId, bId }),
            signal: ctrl.signal,
          });
        } catch (e) {
          if (opts.signal?.aborted) throw e;
          if (ctrl.signal.aborted) {
            throw new RetryableError(`GLM 5.3: нет ответа за ${COMPARE_ATTEMPT_TIMEOUT_MS / 1000} c`, 408);
          }
          throw e; // TypeError (сеть) — ретраебельно по isRetryableError
        }
        const body = (await res.json().catch(() => null)) as { comparison?: unknown; error?: unknown } | null;
        if (!res.ok) {
          const msg = typeof body?.error === "string" && body.error.trim() ? body.error : `HTTP ${res.status}`;
          if (isRetryableStatus(res.status)) throw new RetryableError(msg, res.status);
          throw new Error(msg);
        }
        const comparison = typeof body?.comparison === "string" ? body.comparison.trim() : "";
        if (!comparison) throw new RetryableError("GLM 5.3 вернул пустой ответ", 502);
        return comparison;
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
      }
    },
    { attempts: COMPARE_ATTEMPTS, backoffMs: COMPARE_BACKOFF_MS, signal: opts.signal },
  );
}
