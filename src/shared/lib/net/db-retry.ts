// Централизованный модуль выборочных ретраев транзиентных ошибок БД (Prisma + pg + Supabase pooler).
// Не ретраит бизнес- и constraint-ошибки (P2002/P2003/P2025, валидацию, AbortError).
import { AsyncLocalStorage } from "node:async_hooks";
import { inspectErrorChain, isTransientDbError } from "./db-transient";
import { RETRY_DEFAULTS } from "./with-retry";

export { isTransientDbError };

export const DB_RETRY_DEFAULTS = {
  attempts: RETRY_DEFAULTS.attempts,
  baseDelayMs: 200,
  maxDelayMs: 2_000,
  jitterRatio: 0.25,
} as const;

const dbTransactionContext = new AsyncLocalStorage<boolean>();

export function runInsideDbTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return dbTransactionContext.run(true, fn);
}

export function isInsideDbTransaction(): boolean {
  return dbTransactionContext.getStore() === true;
}

export interface DbRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  label?: string;
  // Ретраить только ошибки до установления соединения/исполнения (для неидемпотентного create).
  preExecutionOnly?: boolean;
  shouldRetry?: (error: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
}

function computeDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  // attempt = 1 → ~200ms, attempt = 2 → ~600ms, attempt = 3 → ~1400ms (+ небольшой jitter).
  const raw = Math.min(maxDelayMs, baseDelayMs * (Math.pow(2, attempt) - 1));
  const jitter = Math.round(raw * DB_RETRY_DEFAULTS.jitterRatio * Math.random());
  return raw + jitter;
}

export async function withDbRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: DbRetryOptions = {},
): Promise<T> {
  const attempts = opts.attempts ?? DB_RETRY_DEFAULTS.attempts;
  const baseDelayMs = opts.baseDelayMs ?? DB_RETRY_DEFAULTS.baseDelayMs;
  const maxDelayMs = opts.maxDelayMs ?? DB_RETRY_DEFAULTS.maxDelayMs;
  const shouldRetry = opts.shouldRetry ?? ((err) => isTransientDbError(err, { preExecutionOnly: opts.preExecutionOnly }));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (attempt >= attempts || !shouldRetry(err)) break;

      const delayMs = computeDelayMs(attempt, baseDelayMs, maxDelayMs);
      const { codes, messages } = inspectErrorChain(err);
      const codeTag = codes[0] ? `[${codes[0]}] ` : "";
      const msg = messages[0] ?? String(err);
      const label = opts.label ? ` (${opts.label})` : "";
      console.warn(
        `[db-retry]${label} транзиентная ошибка, повтор ${attempt}/${attempts - 1} через ${delayMs}ms: ${codeTag}${msg}`,
      );
      await sleep(delayMs);
    }
  }
  throw lastErr;
}
