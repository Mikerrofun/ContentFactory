// Чистый классификатор транзиентных ошибок БД без Node-зависимостей (node:async_hooks),
// чтобы shared-модули (error-codes / step-errors) оставались безопасными для клиентских бандлов.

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

export interface ErrorInspection {
  codes: string[];
  messages: string[];
  names: string[];
}

export function inspectErrorChain(error: unknown): ErrorInspection {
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
