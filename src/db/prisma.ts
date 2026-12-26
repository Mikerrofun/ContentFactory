// Singleton Prisma client (backend layer). Prisma 7: driver adapter + pg.Pool + выборочные ретраи БД.
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import {
  isInsideDbTransaction,
  runInsideDbTransaction,
  withDbRetry,
} from "@/shared/lib/net/db-retry";

const POOL_CONFIG = {
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: Number(process.env.DB_POOL_IDLE_TIMEOUT_MS) || 30_000,
  connectionTimeoutMillis: Number(process.env.DB_POOL_CONNECTION_TIMEOUT_MS) || 10_000,
} as const;

// Идемпотентные операции чтения и записи, безопасные для полного транзиентного ретрая.
const RETRYABLE_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
]);

// Операции вставки НЕ ретраим слепо при обрыве после отправки запроса (риск дублей):
// допускаем повтор только при явных ошибках до установления соединения (P1001/P2024/ECONNREFUSED).
const CREATE_OPERATIONS = new Set(["create", "createMany", "createManyAndReturn"]);

function createClient() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: POOL_CONFIG.max,
    idleTimeoutMillis: POOL_CONFIG.idleTimeoutMillis,
    connectionTimeoutMillis: POOL_CONFIG.connectionTimeoutMillis,
  });

  // Обрыв idle-соединения на Supabase pooler (:6543) не должен ронять процесс Unhandled 'error' event.
  pool.on("error", (err) => {
    console.error(`[db/pool] Ошибка idle-соединения pg.Pool: ${err.message}`);
  });

  const adapter = new PrismaPg(pool);
  const base = new PrismaClient({
    adapter,
    transactionOptions: {
      maxWait: POOL_CONFIG.connectionTimeoutMillis,
      timeout: 15_000,
    },
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

  const extended = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // Внутри интерактивной транзакции отдельные запросы НЕ ретраим:
          // после ошибки Postgres переводит транзакцию в aborted-состояние и требует отката/ретрая целиком снаружи.
          if (isInsideDbTransaction()) {
            return query(args);
          }
          if (RETRYABLE_OPERATIONS.has(operation)) {
            return withDbRetry(() => query(args), { label: `${model}.${operation}` });
          }
          if (CREATE_OPERATIONS.has(operation)) {
            return withDbRetry(() => query(args), {
              preExecutionOnly: true,
              label: `${model}.${operation}`,
            });
          }
          return query(args);
        },
      },
    },
  });

  // Оборачиваем интерактивный $transaction(fn), чтобы любой вызов автоматически помечал контекст
  // через AsyncLocalStorage и не допускал per-query ретраев внутри открытой транзакции.
  // Также закрываем внешний pg.Pool при $disconnect() (PrismaPg не вызывает pool.end() для внешнего пула).
  let poolEnded = false;
  return new Proxy(extended, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        const origTx = Reflect.get(target, prop, receiver) as (...args: unknown[]) => unknown;
        return function wrappedTransaction(this: unknown, arg0: unknown, ...rest: unknown[]) {
          if (typeof arg0 === "function") {
            const cb = arg0 as (tx: unknown) => Promise<unknown>;
            const wrappedCb = (tx: unknown) => runInsideDbTransaction(() => cb(tx));
            return origTx.call(target, wrappedCb, ...rest);
          }
          return origTx.call(target, arg0, ...rest);
        };
      }
      if (prop === "$disconnect") {
        const origDisconnect = Reflect.get(target, prop, receiver) as () => Promise<void>;
        return async function wrappedDisconnect() {
          await origDisconnect.call(target);
          if (!poolEnded) {
            poolEnded = true;
            await pool.end().catch(() => {});
          }
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

type AppPrismaClient = ReturnType<typeof createClient>;

const globalForPrisma = globalThis as unknown as { prisma?: AppPrismaClient };

export const prisma: AppPrismaClient = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
