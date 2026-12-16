// Ручное применение одной миграции по протоколу docs/DB_MIGRATIONS.md §3:
// SQL из prisma/migrations/<name>/migration.sql в транзакции через pg + строка в _prisma_migrations.
// Prisma CLI к БД не ходит (пулер 6543 виснет). Идемпотентно: уже применённую пропускает.
// Запуск: node scripts/apply-migration.mjs <migration_name>
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env.development.local" });

const name = process.argv[2];
if (!name) {
  console.error("usage: node scripts/apply-migration.mjs <migration_name>");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL не задан в окружении/.env");
  process.exit(1);
}

const sqlPath = resolve("prisma/migrations", name, "migration.sql");
const sql = readFileSync(sqlPath, "utf8");
const checksum = createHash("sha256").update(sql).digest("hex");

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  query_timeout: 20000,
});

const client = await pool.connect();
try {
  const applied = await client.query(
    `SELECT 1 FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL LIMIT 1`,
    [name],
  );
  if (applied.rowCount > 0) {
    console.log(`[migrate] ${name} уже применена — пропускаю`);
  } else {
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query(
        `INSERT INTO "_prisma_migrations"
           (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
         VALUES (gen_random_uuid()::text, $1, now(), $2, NULL, NULL, now(), 1)`,
        [checksum, name],
      );
      await client.query("COMMIT");
      console.log(`[migrate] ${name} применена и зарегистрирована в _prisma_migrations`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  }
  const col = await client.query(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_name = 'ValidationRun' AND column_name = 'progress'`,
  );
  console.log(`[migrate] ValidationRun.progress: ${col.rowCount ? `${col.rows[0].column_name} ${col.rows[0].data_type}` : "НЕ НАЙДЕНА"}`);
  if (col.rowCount === 0) process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
