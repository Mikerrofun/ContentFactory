---
**Дата:** 16.12.2026
**Теги:** #validation #migration #backend
---

# ValidationRun.progress — одна задача для бэка: применить миграцию

Весь код уже в репозитории (схема, `events.ts`, `persist-validation.ts`, `runValidation`,
`GET /api/validation`, фронт). Осталось только применить миграцию БД.

## Миграция

`prisma/migrations/20261216140000_add_validation_run_progress/migration.sql`:

```sql
ALTER TABLE "ValidationRun" ADD COLUMN "progress" JSONB;
```

## Команда

```bash
node scripts/apply-migration.mjs 20261216140000_add_validation_run_progress
```

Скрипт делает всё по протоколу `docs/DB_MIGRATIONS.md` §3: берёт `DATABASE_URL` из окружения/`.env`,
выполняет SQL в транзакции через `pg` (таймауты 5с/20с), вставляет строку в `_prisma_migrations`
с checksum, проверяет что колонка `ValidationRun.progress` появилась. Повторный запуск безопасен
(уже применённую миграцию пропускает). Prisma CLI к БД не запускать — пулер 6543 виснет.

После успешного запуска в выводе должно быть:

```
[migrate] 20261216140000_add_validation_run_progress применена и зарегистрирована в _prisma_migrations
[migrate] ValidationRun.progress: progress jsonb
```
