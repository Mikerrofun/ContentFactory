# План обновлений системы (16.12.2026)

> **Статус:** Утверждённый план (к реализации не приступали).
> **Назначение:** Подготовка БД и этапа валидации к тестовым прогонам синтезатора и калибровке по эталонам `BestPassport`.
> **Принцип:** Основную логику пайплайна генерации (G1–G7), синтезатора и чекеров не трогаем — только согласованные изменения схемы/миграции, перевод живого показа валидации с `progress` на `analysis`/`checks` и добавление текста в `BestPassport`.

---

## Согласованные решения

1. **`ValidationRun.progress` — удаляем полностью (вместе с данными в БД).**
   - Причина: колонка дублировала в JSON целиком `passport`, `checks`, `cost`, `model`, а в `prisma/schema.prisma` вдобавок содержала синтаксический дубль поля (строки 431 и 442), ломавший `prisma validate` (`P1012`).
   - **Живой показ подэтапов на фронте сохраняем на 100%**, но переводим его напрямую на основные колонки `ValidationRun.analysis` и `ValidationRun.checks` (без дублирующей колонки `progress`).
2. **`ValidationRun.targetKind` — добавляем третье значение `"regenerated"`.**
   - Итоговая тройка значений (строка, не enum, миграция не требуется): `"generated"` (после G7) | `"regenerated"` (после перегенерации/правки) | `"human_final"` (финал копирайтера).
   - На статусы подэтапов `targetKind` не используется — остаётся меткой происхождения текста.
   - *(На будущее, в этот объём не входит: если повторный прогон `regenerated` писать отдельной строкой `ValidationRun` для того же `generatedPostId`, потребуется снять `@unique` с `ValidationRun.generatedPostId`.)*
3. **`BestPassport.text` — добавляем колонку с чистым телом поста.**
   - Имя колонки: `text`, тип `String?` (`TEXT`, nullable для безопасной миграции на заполненную таблицу).
   - Содержимое: **только тело поста** после маркера `Текст поста:` (`BODY_MARKER_RE` / функция `bestBody` из `describe-best.ts`), без шапки метаданных (`Пиллар/Платформа/Дата/Цель/...`). Это точно совпадает с тем текстом, от которого уже посчитан `BestPassport.inputHash`.
   - Запись новых паспортов: обновить `upsertBestPassport` (в `describe-best.ts` тело `body` уже передаётся как `inputText`).
   - Существующие записи в БД: заполнить одноразовым бэкфиллом из `data/chunks/best/<chunkId>.json` со сверкой `sha256(body) === BestPassport.inputHash`.

---

## Порядок выполнения

1. **Этап 1:** Схема Prisma и ручная миграция БД (`ValidationRun` + `BestPassport`).
2. **Этап 2:** Перевод бэкенда, API и фронтенда `ValidationRun` с `progress` на `analysis` + `checks`.
3. **Этап 3:** Сохранение `BestPassport.text` в `upsertBestPassport` + бэкфилл существующих записей БД из `data/chunks/best/*.json`.
4. **Этап 4:** Обновление документации и полная проверка.

---

## Этап 1. Схема БД и ручная миграция

> **Обязательно:** следовать протоколу из `docs/DB_MIGRATIONS.md` §3. Команды `prisma migrate dev`, `prisma db push`, `prisma db execute` по пулеру 6543 **не запускать** (виснут). Все запросы через `pg` — только с таймаутами `connectionTimeoutMillis: 5000`, `query_timeout: 20000`.

### 1.1. Правка `prisma/schema.prisma`
- В `model ValidationRun`:
  - Удалить обе дублирующиеся строки `progress Json?` (строки 431 и 442) вместе с их комментариями.
  - Обновить комментарий над `targetKind`:
    ```prisma
    // Происхождение текста: generated (из G7) | regenerated (после перегенерации) | human_final (финал копирайтера).
    targetKind      String   @default("generated")
    ```
- В `model BestPassport`:
  - Добавить колонку `text String?` (например, сразу после `chunkId` / рядом с `inputHash`):
    ```prisma
    model BestPassport {
      chunkId          String   @id
      text             String?
      inputHash        String
      passports        Json
      llmModel         String?
      llmPromptVersion String?
      llmProcessedAt   DateTime?
      createdAt        DateTime @default(now())
      updatedAt        DateTime @updatedAt

      chunk Chunk @relation(fields: [chunkId], references: [id], onDelete: Cascade)
    }
    ```
- Проверить локально: `npx prisma validate` (должен завершиться с кодом 0).

### 1.2. Создание и применение миграции
- Создать папку `prisma/migrations/<YYYYMMDDHHMMSS>_drop_validation_progress_add_best_text/migration.sql`:
  ```sql
  ALTER TABLE "ValidationRun" DROP COLUMN IF EXISTS "progress";
  ALTER TABLE "BestPassport" ADD COLUMN "text" TEXT;
  ```
- Применить SQL в одной транзакции (`BEGIN` → SQL → `INSERT INTO "_prisma_migrations"` с `sha256` от файла `migration.sql` → `COMMIT`, при ошибке `ROLLBACK`) через `pg.Pool` с таймаутами `5000 / 20000`.
- Проверить через `information_schema.columns`:
  - `ValidationRun.progress` отсутствует;
  - `BestPassport.text` присутствует (`data_type = 'text'`).
- Выполнить `npx prisma generate`.

---

## Этап 2. Перевод `ValidationRun` с `progress` на `analysis` + `checks` (бэкенд + API + фронтенд)

Цель этапа: полностью вычистить `progress` из кода, сохранив живой показ каждого подэтапа на фронтенде (паспорт аналитика появляется сразу после аналитика, каждый чекер — сразу после своего завершения).

### 2.1. Бэкенд валидации

1. **`src/features/validation/lib/persist-validation.ts`:**
   - **Удалить:**
     - `ValidationProgressStatus`, `ValidationStepProgress`, `ValidationProgress`, `VALIDATION_PROGRESS_STEPS`, `initialValidationProgress`;
     - `startValidationRunProgress`, `updateValidationRunProgress`;
     - поле `progress` из `SaveValidationRunInput` и логику `progressData` из `saveValidationRun`.
   - **Добавить (для инкрементальной записи в основные колонки):**
     - `startValidationRun(input, deps)` — создаёт (или сбрасывает существующую по `generatedPostId`) строку `ValidationRun` в начале валидации с `analysis: []`, `checks: []`, `verdict: null`, `summary: Prisma.JsonNull`, `targetKind: "generated"`. При ошибке БД логирует warning и возвращает `null` (наблюдаемость не роняет валидацию).
     - `updateValidationRunPartial(id, patch, deps)` — обновляет переданные поля (`analysis` и/или `checks`) по `id`. Ошибку `isMissingParentError(e)` (P2025) глотает, остальные — `console.warn`.
   - **Обновить `saveValidationRun`:**
     - Убрать упоминания `progress`.
     - В ветке `existing && existing.inputHash === hash` учесть, что строка уже могла быть создана и частично заполнена в ходе прогона (`analysis` / `checks` уже не пустые, но финальный `verdict` / `summary` ещё не записаны) — дописывать финальные `analysis`, `checks`, `verdict`, `summary`, если `existing.verdict === null` (или обновлять финальный снимок).

2. **`src/features/validation/Validation/types/validation-flow.types.ts`:**
   - Убрать импорт `ValidationProgress` и поле `progress?: ValidationProgress | null` из `ValidationDeps["persistValidationRun"]`.

3. **`src/features/validation/Validation/index.ts`:**
   - Убрать импорты `initialValidationProgress`, `startValidationRunProgress`, `updateValidationRunProgress`, `ValidationProgress`, локальный объект `progress` и `writeProgress`.
   - В начале `runValidation` (если не передан мок `deps.persistValidationRun`) вызывать `startValidationRun(...)` → получить `validationRunId`.
   - Завести простую очередь записи `let writeQueue = Promise.resolve()`, чтобы параллельные `Promise.all`-чекеры сериализовали запись `checks` в БД и не перетирали друг друга:
     ```ts
     const enqueueWrite = (patch: { analysis?: AnalysisEntry[]; checks?: CheckerEntry[] }): Promise<void> => {
       if (!validationRunId) return Promise.resolve();
       writeQueue = writeQueue.then(() => updateValidationRunPartial(validationRunId, patch));
       return writeQueue;
     };
     ```
   - **Аналитик:**
     - Перед запуском: `emitStep({ step: "analyst", status: "started" })`.
     - После успеха: собрать `analystEntry = { round: 1, model: analyst.model, cost: analyst.cost, promptVersion: analyst.promptVersion, passport: analyst.passport }`, вызвать `await enqueueWrite({ analysis: [analystEntry] })`, затем `emitStep({ step: "analyst", status: "done" })`.
     - При ошибке: `emitStep({ step: "analyst", status: "error", error: message })` (как сейчас).
   - **5 параллельных чекеров (`runChecker`):**
     - Завести локальный массив `const completedChecks: CheckerEntry[] = []`.
     - Перед запуском: `emitStep({ step, status: "started" })`.
     - После успеха: `completedChecks.push(entry)`, `await enqueueWrite({ checks: [...completedChecks] })`, затем `emitStep({ step, status: "done" })`.
     - При ошибке: `groupCtrl.abort()`, `emitStep({ step, status: "error", error: message })`, `throw e`.
   - **Синтезатор:**
     - `emitStep({ step: "synthesizer", status: "started" })` → `synthesizeValidation(...)` → `emitStep({ step: "synthesizer", status: "done" })`.
   - **Финальный `persist(...)`:**
     - Передать `analysis: [analystEntry]`, `checks` (в каноническом порядке `[grounded, compliant, voiceTone, aiTells, structured]`), `verdict`, `summary` (без `progress`).

### 2.2. API-роут и сервер чтения прогона

1. **`src/app/api/validation/route.ts`:**
   - В `select` убрать `progress: true`, оставить `{ analysis: true, checks: true, verdict: true, createdAt: true }`.
   - Из JSON-ответа убрать `progress` (возвращать `{ entry, checks, verdict }`).
   - Обновить шапочный комментарий (данные читаются напрямую из `analysis`/`checks`/`verdict`).

2. **`src/features/pipeline-run/server/run-from-db.ts`:**
   - Убрать `progress: unknown` из `RunFromDbPayload["validation"]` (строка 64) и `progress: validation.progress ?? null` из возвращаемого объекта (строка 161).

### 2.3. Фронтенд (`src/features/pipeline-run/`)

1. **`src/features/pipeline-run/api/sse.ts`:**
   - Убрать `fetchValidationProgress` и вызов на событии `title`.
   - На `evt.type === "validation_step"`:
     - При `status === "started"` или `"error"` GET-запрос **не делаем** (статус карточки обновляется мгновенно из `handlers.onEvent(evt)`).
     - При `evt.status === "done"` (и `evt.runId && evt.runId !== "run"`): вызываем `void fetchValidationSnapshot(evt.runId)` — читает `GET /api/validation` и сразу наполняет карточку завершившегося подэтапа данными из `analysis` / `checks`.
   - На `evt.type === "validated"`: остаётся `void fetchValidationPassport(evt.runId)` (финальная загрузка с ретраями и `verdict`).

2. **`src/features/pipeline-run/api/validation.ts`:**
   - Заменить `fetchValidationProgress` на `fetchValidationSnapshot(runId)`:
     - Делает `GET /api/validation?pipelineRunId=...`, парсит `{ entry, checks, verdict }` через существующий `normalizeEntry(body?.entry, body?.checks, body?.verdict)`.
     - Если `entry` не `null` — вызывает `setValidationSnapshot(runId, entry)` (обновляет `passport`, `checks`, `verdict`, `subSteps` без смены `fetchState` на `"error"` при сбое).
   - В `fetchValidationPassport`: убрать `progress` из типа ответа и из вызова `setValidationPassport(runId, entry, "loaded", null)`.

3. **`src/features/pipeline-run/model/store.ts`:**
   - Убрать импорт `applyProgress` и функцию `setValidationProgress`.
   - Добавить `setValidationSnapshot(runId: string, entry: ValidationEntryView)`:
     - Сливает `entry` в `current` (обновляет `passport`, `checks`, `verdict`, `cost`, `promptVersion`, `round`, `model` если пришли) и обновляет `subSteps` через `mergeEntryIntoSubSteps(current.subSteps ?? emptySubSteps(), entry)`.
   - В `setValidationPassport`: убрать аргумент `progress` и вызов `applyProgress`, оставить `mergeEntryIntoSubSteps(current.subSteps ?? emptySubSteps(), entry)`.

4. **`src/features/pipeline-run/model/validation-steps.ts`:**
   - Удалить ставшие неиспользуемыми `applyProgress`, `normalizeLiveCheck`, `normalizeLivePassport`.
   - Проверить `mergeEntryIntoSubSteps`: убедиться, что для каждого завершённого шага (`analyst` из `entry.passport` и каждый `check` из `entry.checks`) корректно выставляются `status: "done"`, `passport`/`check`, `model`, `cost`, `promptVersion`, не затирая уже выставленные `"active"`/`"error"` у других подэтапов.

5. **`src/features/pipeline-run/model/from-db.ts`:**
   - Убрать `progress: unknown` из типа `RunFromDb["validation"]` (строка 82) и импорт `applyProgress`.
   - В `normalizeValidation` (строка 212): собирать `subSteps` напрямую через `mergeEntryIntoSubSteps(emptySubSteps(), entry)`.

6. **`src/features/pipeline-run/model/types.ts`:**
   - Обновить комментарий над `subSteps` (строка 289: убрать упоминание `ValidationRun.progress`).

*(Компоненты `ValidationBlock.tsx` и `ValidationSubSteps.tsx` продолжают работать без изменений контракта — они читают `data.subSteps`, который наполняется из SSE + `analysis`/`checks`.)*

---

## Этап 3. `BestPassport.text` — запись при расчёте и бэкфилл БД

### 3.1. Обновление записи в коде
- **`src/features/validation/lib/persist-validation.ts`** (`upsertBestPassport`, строки 213–239):
  - `UpsertBestPassportInput` уже принимает `inputText: string`.
  - В `client.bestPassport.upsert`:
    - В `create`: добавить `text: input.inputText`.
    - В `update`: добавить `text: input.inputText`.
- **`src/features/validation/scripts/describe-best.ts`:**
  - Проверить (правок не требуется): строки 144–150 уже передают `inputText: body`, где `body = bestBody(chunk.text)` — чистое тело поста после `BODY_MARKER_RE`.

### 3.2. Бэкфилл существующих записей `BestPassport` в БД
- Написать временный одноразовый скрипт (запустить через `tsx`, после успешного прогона удалить, чтобы не засорять репозиторий):
  1. Прочитать из БД все строки `BestPassport` (`chunkId`, `inputHash`, `text`).
  2. Для каждого `chunkId` прочитать файл `data/chunks/best/<chunkId>.json` и взять поле `text`.
  3. Извлечь чистое тело поста той же функцией `bestBody` с `BODY_MARKER_RE` (`src/scripts/chunking/best/config.ts`):
     ```ts
     function bestBody(chunkText: string): string {
       const lines = chunkText.split("\n");
       const idx = lines.findIndex((l) => BODY_MARKER_RE.test(l.trim()));
       if (idx === -1) return chunkText.trim();
       return lines.slice(idx + 1).join("\n").trim();
     }
     ```
  4. Посчитать `sha256(body)` (`inputHash(body)`) и сравнить с `BestPassport.inputHash` из БД:
     - Если совпадает — обновить `BestPassport.text = body` по `chunkId`.
     - Если расходится или JSON-файл не найден — залогировать предупреждение с `chunkId` (и всё равно обновить или отчитаться — по факту проверки).
  5. Вывести итоговую статистику: всего строк в `BestPassport`, обновлено, совпадений `inputHash`, расхождений/пропусков.

---

## Этап 4. Документация и верификация

### 4.1. Обновление документации
- **`docs/System/Validation/schema.md`:**
  - В §2 (`ValidationRun`): удалить строку `progress` из таблицы полей; у `targetKind` добавить третье значение `"regenerated"`.
  - В §3 (`BestPassport`): добавить поле `text` (`String?`, чистое тело эталонного поста после `Текст поста:`, совпадает с `inputHash`) в таблицу полей и Prisma-сниппет.
- **`docs/PROJECT_MAP.md`:** при коммите актуализировать статус/заметку `System/Validation/schema.md` и при необходимости добавить ссылку на этот план.

### 4.2. Критерии приёмки и проверки
1. **БД:**
   - `information_schema.columns`: колонка `ValidationRun.progress` отсутствует, колонка `BestPassport.text` (`text`) существует.
   - В `BestPassport`: `COUNT(*) > 0` и `COUNT(*) WHERE text IS NULL = 0`; `inputHash` сходится с `sha256(text)`.
   - Новая миграция зарегистрирована в `_prisma_migrations` с `finished_at IS NOT NULL`.
2. **Схема и типы:**
   - `npx prisma validate` — exit 0.
   - `npx prisma generate` — exit 0.
   - `npm run typecheck` — exit 0.
3. **Тесты:**
   - `npm run test:validation` — все тесты зелёные (в т.ч. `ensemble-parallel.test.ts`, `synthesizer.test.ts`, `pipeline-isolation.test.ts`).
   - Проверить поиском по `src/`, что не осталось мёртвых ссылок на `ValidationRun.progress` / `applyProgress` / `fetchValidationProgress` / `setValidationProgress`.
