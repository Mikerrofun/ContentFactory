# БД и миграции — как работать, чтобы не висло

> **Агент, прочитай это до первой команды к БД.** Здесь одна ловушка проекта, из-за которой Prisma CLI зависает и «тупит», хотя сама БД живая. Дальше — короткий рабочий протокол под эту ловушку. Не пытайся чинить то, что тут описано как известное поведение.

## 1. Что реально подключено

| Что | Чем | Где смотреть |
|---|---|---|
| Приложение (runtime) | Prisma 7.10.1 + `@prisma/adapter-pg` + `pg.Pool` | `src/db/prisma.ts` (`createClient()`) |
| Prisma CLI (миграции) | `prisma7.config.ts`: `datasource.url = DATABASE_URL` как есть | `prisma7.config.ts` |
| База | Supabase Postgres через **pooler**: хост `*.pooler.supabase.com`, порт **6543**, параметр `sslmode` | `.env` (`DATABASE_URL`); в `.env.example` стоит локальный `localhost:5432` — это шаблон, не факт |

`DATABASE_URL` не светить (пароли, полный user). Для диагностики достаточно хоста/порта/имени БД.

## 2. Ловушка: Prisma CLI через пулер 6543 виснет

Симптомы (проверено 12.12.2026 на миграции `add_validation_run`):

- `prisma migrate dev`, `prisma db execute`, `prisma migrate status` — висят без ответа или падают с `prepared statement "s1" already exists`.
- С `?pgbouncer=true` миграция уходит создавать **shadow-БД** и висит ещё дольше. Это не фикс.
- Прямой хост `db.<ref>.supabase.co:5432` — `P1001: Can't reach database server` (для этого проекта недоступен).

А приложение при этом пишет нормально и быстро: оно ходит тем же `DATABASE_URL`, но через `pg.Pool` + адаптер, а не через schema-engine CLI. Минимальный `pg`-клиент (`select 1`) отвечает мгновенно. **Вывод: БД и порт в порядке. Виснет только CLI-транспорт.** Не чини «порт» и не ищи, «почему БД не отвечает» — она отвечает.

Рабочие CLI-команды (сеть не трогают, локальные): `prisma format`, `prisma validate`, `prisma generate`, `prisma migrate diff --from-schema … --to-schema … --script`.

## 3. Рабочий протокол миграции (ручной, без CLI к БД)

Шаги — именно в этом порядке. Таймауты на каждый запрос к БД: `connectionTimeoutMillis: 5000`, `query_timeout: 5000–20000`. Запус­ки без таймаута запрещены: если что-то пошло не так, процесс должен убиться сам, а не висеть.

1. **Правка схемы**: модели — в `prisma/schema.prisma`; обратные связи на существующих моделях — там же. После правки: `npx prisma format` → `npx prisma validate` (должно быть `valid`, exit 0). Если валидатор ругается на 1:1 без `@unique` — либо добавляй `@unique`, либо связь не 1:1 (как `PipelineRun.validation`).
2. **SQL миграции локально** (без сети и shadow-БД):
   `git show HEAD:prisma/schema.prisma > /tmp/prev.prisma`, затем `npx prisma migrate diff --from-schema /tmp/prev.prisma --to-schema prisma/schema.prisma --script > /tmp/<name>.sql`. Прочитай SQL целиком: должно быть только то, что ты менял (обычно `CREATE TABLE`/`CREATE INDEX`/`ADD FOREIGN KEY`), без сюрпризов по чужим таблицам.
3. **Папка миграции**: `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql` (таймстамп — текущие дата+время, имя — короткое: `add_validation_run`). SQL кладётся туда как есть, файл коммитится.
4. **Применение**: через `pg`-клиента одним запросом в транзакции (`BEGIN` → SQL из файла → `COMMIT`, при ошибке `ROLLBACK`). Параллельно гонять `db execute` или `migrate dev` нельзя.
5. **Регистрация в `_prisma_migrations`**: иначе `migrate status`/следующие CLI будут считать миграцию неприменённой. Вставить строку: `id = gen_random_uuid()::text`, `checksum` = sha256 hex от содержимого `migration.sql`, `started_at = now()`, `migration_name` = имя папки; затем `finished_at = now()` по этому имени. (Таблицу `_prisma_migrations` не дропаем и не пересоздаём руками — только одна строка на миграцию.)
6. **Проверка**: `information_schema.tables` — новые таблицы на месте; затем `npx prisma generate` и смок-тест через приложение: `create` → `findUnique` → `delete` одной тестовой строки (не оставлять мусор). `npm run typecheck` — зелёный.

## 4. Чего НЕ делать

- ❌ Не гонять `npm run db:migrate` / `prisma migrate dev` / `prisma db push` по текущему `DATABASE_URL` — зависнут (см. §2). Скрипты `db:migrate`/`db:push` в `package.json` — наследие шаблона, для этой БД они не рабочий путь.
- ❌ Не пробовать `?pgbouncer=true`, прямой хост `:5432` или смену порта в `.env` вслепую. Если однажды появится **прямой** `DATABASE_URL` (порт 5432, не пулер) — тогда обычный `migrate dev` снова заработает; до тех пор — только протокол из §3.
- ❌ Не запускать команды к БД без таймаута и не оставлять висящие процессы `prisma`/`migrate` (проверять `ps aux | grep prisma` после любого сбоя и убивать свои же).
- ❌ Не печатать `DATABASE_URL` целиком, не коммитить `.env`, не писать секреты в доки/комментарии.
- ❌ Не делать `migrate reset` / `db push --force-reset` / `--accept-data-loss` без явного согласия пользователя (data loss).

## 5. Если что-то пошло не так

| Симптом | Что это | Что делать |
|---|---|---|
| `pg`: `select 1` работает, CLI висит/​`s1 already exists` | известная ловушка §2 | не чинить; идти протоколом §3 |
| `P1001 Can't reach database server` | прямой хост недоступен | не долбить; пулер 6543 — единственный путь |
| `TABLES: none` после применения | транзакция откатилась / SQL не дошёл | перечитать SQL, проверить `ROLLBACK` в логе, повторить шаг 4 |
| Миграция есть в папке, но `migrate status` ругается | нет строки в `_prisma_migrations` | шаг 5 §3 (checksum от файла как есть) |
| Валидатор: «one-to-one must use unique fields» | пара объявлена 1:1 без `@unique` | добавить `@unique` или сделать связь не-1:1 (§3.1) |

## 6. Профиль последних миграций

- `20261209211200_add_pipeline_run_costs` — цены шагов в `PipelineRun.costs` (последняя «обычная» миграция до ручного протокола).
- `20261212230000_add_validation_run` — `ValidationRun` + `BestPassport` (первая ручная: SQL локально → `pg` → регистрация). Образец для следующих.
- `20261214012055_add_validation_files` — таблица `ValidationFiles` (зеркало `PromptGenerationsFiles`) + снятие ошибочного `UNIQUE` с `ValidationRun.pipelineRunId` (остался обычный индекс; связь `PipelineRun.validations` — один-ко-многим под будущие `human_final`-прогоны). Применена тем же ручным протоколом, смок через Prisma пройден.
