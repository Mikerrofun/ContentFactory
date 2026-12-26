// Централизованный модуль выборочных ретраев транзиентных ошибок БД (Prisma + pg + Supabase pooler).
// Не ретраит бизнес- и constraint-ошибки (P2002/P2003/P2025, валидацию, AbortError).
import { AsyncLocalStorage } from "node:async_hooks";
import { RETRY_DEFAULTS } from "./with-retry";

export const DB_RETRY_DEFAULTS = {
  attempts: RETRY_DEFAULTS.attempts,
  baseDelayMs: 200,
  maxDelayMs: 2_000,
  jitterRatio: 0.25,
} as const;

// Prisma-коды, которые НИКОГДА не ретраим (конфликт уникальности, FK, запись не найдена).
const NON_RETRYABLE_PRISMA_CODES = new Set(["P2002", "P2003", "P2025"]);

// Ошибки, возникающие строго ДО выполнения SQL на сервере — безопасны даже для create/createMany.
const PRE_EXECUTION_TRANSIENT_CODES = new Set(["P1001", "P2024", "ECONNREFUSED", "ENOTFOUND"]);

// Транзиентные коды Prisma (обрыв/таймаут соединения, пул, таймаут старта транзакции, write conflict).
const TRANSIENT_PRISMA_CODES = new Set(["P1001", "P1002", "P1017", "P2024", "P2028", "P2034"]);

// Транзиентные Postgres SQLSTATE (serialization_failure, deadlock_detected, разрыв/рестарт соединения).
const TRANSIENT_PG_SQLSTATES = new Set(["40001", "40P01", "08000", "08003", "08006", "57P01"]);

// Транзиентные сетевые коды Node.js / pg.
const TRANSIENT_NET_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "ECONNREFUSED"]);

const TRANSIENT_MESSAGE_PATTERNS: readonly RegExp[] = [
  /Connection terminated unexpectedly/i,
  /Client has encountered a connection error/i,
  /Server has closed the connection/i,
  /Can't reach database server/i,
];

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

interface ErrorInspection {
  codes: string[];
  messages: string[];
  names: string[];
}

function inspectErrorChain(error: unknown): ErrorInspection {
  const codes: string[] = [];
  const messages: string[] = [];
  const names: string[] = [];
  const visited = new Set<unknown>();

  const visit = (node: unknown) => {
    if (!node || typeof node !== "object" || visited.has(node)) return;
    visited.add(node);
    const rec = node as Record<string, unknown>;

    if (typeof rec.name === "string" && rec.name) names.push(rec.name);
    if (typeof rec.message === "string" && rec.message) messages.push(rec.message);
    for (const key of ["code", "errno", "originalCode", "sqlState"] as const) {
      if (typeof rec[key] === "string" && rec[key]) codes.push(rec[key]);
    }
    if (rec.cause) visit(rec.cause);
    if (rec.meta && typeof rec.meta === "object") {
      const meta = rec.meta as Record<string, unknown>;
      if (meta.driverAdapterError) visit(meta.driverAdapterError);
    }
  };

  visit(error);
  return { codes, messages, names };
}

// Классификатор транзиентных ошибок БД.
// Исключает P2002/P2003/P2025, ошибки валидации/бизнес-логики и AbortError, чтобы не маскировать реальные сбои.
export function isTransientDbError(error: unknown, opts: { preExecutionOnly?: boolean } = {}): boolean {
  if (!error) return false;
  const { codes, messages, names } = inspectErrorChain(error);

  if (names.some((n) => n === "AbortError" || n === "PromptStaleSeedError" || n === "PrismaClientValidationError")) {
    return false;
  }
  if (codes.some((c) => NON_RETRYABLE_PRISMA_CODES.has(c))) {
    return false;
  }
  // Любые прочие P20xx (ошибки запроса/схемы/ограничений), кроме P2024/P2028/P2034, не ретраим.
  if (codes.some((c) => c.startsWith("P20") && c !== "P2024" && c !== "P2028" && c !== "P2034")) {
    return false;
  }

  if (opts.preExecutionOnly) {
    return codes.some((c) => PRE_EXECUTION_TRANSIENT_CODES.has(c));
  }

  if (
    codes.some(
      (c) => TRANSIENT_PRISMA_CODES.has(c) || TRANSIENT_PG_SQLSTATES.has(c) || TRANSIENT_NET_CODES.has(c),
    )
  ) {
    return true;
  }

  return messages.some((m) => TRANSIENT_MESSAGE_PATTERNS.some((re) => re.test(m)));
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
