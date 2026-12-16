---

**Дата:** 16.12.2026
**Теги:** #features #validation #pipeline-run #prisma

---

# Инкрементальная запись валидации без `progress` и хранение текста в `BestPassport`

## 1. Зачем

До изменения промежуточное состояние этапа валидации дублировалось в колонке `ValidationRun.progress` (JSON с копиями паспорта аналитика, заключений чекеров, моделей и цен), а в `prisma/schema.prisma` присутствовал синтаксический дубль поля `progress`, ломавший `prisma validate`. При этом живой показ подэтапов на фронтенде опирался на чтение `progress` через `GET /api/validation`.

Одновременно в таблице эталонов `BestPassport` хранились только `chunkId`, `inputHash` и массив паспортов `passports`, но не сохранялось чистое тело эталонного поста, от которого считался `inputHash`. Это затрудняло калибровку и инспекцию эталонных прогонов без повторного обращения к файлам чанкинга.

После реализации:
- колонка `ValidationRun.progress` удалена из схемы, БД, бэкенда, API и фронтенда;
- живой показ подэтапов (`analyst` → 5 параллельных чекеров → `synthesizer`) работает напрямую поверх основных колонок `ValidationRun.analysis` и `ValidationRun.checks` через сериализованную инкрементальную запись и SSE-сигналы `validation_step`;
- в `ValidationRun.targetKind` зафиксировано третье значение `"regenerated"` для прогонов после перегенерации;
- `BestPassport.text` хранит чистое тело эталонного поста, совпадающее с `BestPassport.inputHash`.

## 2. Где/что уже было

- Оркестратор валидации `runValidation()` в `src/features/validation/Validation/index.ts` уже эмитил SSE-события `validation_step` (`started` / `done` / `error`) и финальное событие `validated`, а также запускал 5 чекеров через `Promise.all` с общим `AbortController` (`groupCtrl`).
- Скрипт расчёта эталонных паспортов `src/features/validation/scripts/describe-best.ts` уже извлекал чистое тело поста функцией `bestBody(chunk.text)` по маркеру `BODY_MARKER_RE` (`src/scripts/chunking/best/config.ts`) и передавал его в `upsertBestPassport()` как `inputText: body`.
- На фронтенде `src/features/pipeline-run/model/validation-steps.ts` уже содержала функцию `mergeEntryIntoSubSteps(subSteps, entry)`, которая переносит данные из `ValidationEntryView` (`passport` и `checks[]`) в `subSteps` по мере появления результатов.
- Миграции БД в проекте выполняются вручную через `pg.Pool` по протоколу `docs/DB_MIGRATIONS.md` §3, так как Prisma CLI через пулер Supabase (`6543`) зависает.

## 3. Архитектура

### Структура модулей

```
Validation & BestPassport
├── Schema & Migration     — удаление ValidationRun.progress, добавление BestPassport.text
├── Validation Orchestrator — очередь инкрементальной записи analysis/checks и SSE-события
├── Validation Persistence  — startValidationRun, updateValidationRunPartial, saveValidationRun, upsertBestPassport
├── Read API & Server       — GET /api/validation и getRunFromDb без поля progress
└── Pipeline-Run Client     — SSE-триггер на status="done", fetchValidationSnapshot, store/from-db
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `startValidationRun` | Создаёт или сбрасывает строку `ValidationRun` в начале валидации | `StartValidationRunInput` → `Promise<string \| null>` | `prisma.validationRun` |
| `updateValidationRunPartial` | Инкрементально обновляет `analysis` и/или `checks` по `id` | `(id, { analysis?, checks? })` → `Promise<void>` | `prisma.validationRun` |
| `saveValidationRun` | Дописывает финальный снимок (`analysis`, `checks`, `verdict`, `summary`) | `SaveValidationRunInput` → `Promise<string \| null>` | `prisma.validationRun` |
| `runValidation` | Оркестрирует аналитика, 5 чекеров, синтезатор; сериализует запись через `writeQueue` | `RunValidationInput` → `Promise<RunValidationOutput>` | `startValidationRun`, `enqueueWrite`, `saveValidationRun`, `onEvent` |
| `GET /api/validation` | Отдаёт последний элемент `analysis`, массив `checks` и `verdict` по `pipelineRunId` | `Request` → `{ entry, checks, verdict }` | `prisma.validationRun` |
| `fetchValidationSnapshot` | Забирает актуальный снимок `ValidationRun` по сигналу `validation_step` (`done`) | `runId: string` → `Promise<void>` | `GET /api/validation`, `normalizeEntry`, `setValidationSnapshot` |
| `setValidationSnapshot` | Сливает промежуточный `ValidationEntryView` в стор и `subSteps` | `(runId, entry)` → `void` | `mergeEntryIntoSubSteps` |
| `upsertBestPassport` | Сохраняет паспорт эталона вместе с чистым телом поста `text` | `UpsertBestPassportInput` → `Promise<void>` | `prisma.bestPassport` |

## 4. Реализация

### Изменения данных и схем

В `prisma/schema.prisma` модель `ValidationRun` очищена от дублирующегося поля `progress`, а `BestPassport` дополнена nullable-колонкой `text`:

```prisma
// prisma/schema.prisma
model ValidationRun {
  id              String   @id @default(cuid())
  generatedPostId String?  @unique
  pipelineRunId   String?
  // Происхождение текста: generated (из G7) | regenerated (после перегенерации) | human_final (финал копирайтера).
  targetKind      String   @default("generated")
  inputText       String
  inputHash       String
  type            PostType
  analysis        Json
  checks          Json
  summary         Json?
  editorText      String?
  editorDiff      Json?
  decision        String?
  verdict         Verdict?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  /* ... */
}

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
  /* ... */
}
```

Миграция `prisma/migrations/20261216192500_drop_validation_progress_add_best_text/migration.sql` выполняет два изменения без блокировки существующих строк `BestPassport`:

```sql
-- prisma/migrations/20261216192500_drop_validation_progress_add_best_text/migration.sql
ALTER TABLE "ValidationRun" DROP COLUMN IF EXISTS "progress";
ALTER TABLE "BestPassport" ADD COLUMN "text" TEXT;
```

Для `ValidationRun.targetKind` миграция не требуется: поле остаётся строковым (`String @default("generated")`), допустимые значения: `"generated"`, `"regenerated"`, `"human_final"`.

### Персист валидации и эталонов

```ts
// src/features/validation/lib/persist-validation.ts
export async function startValidationRun(
  input: StartValidationRunInput,
  deps: PersistValidationDeps = {},
): Promise<string | null>

export async function updateValidationRunPartial(
  id: string,
  patch: { analysis?: AnalysisEntry[]; checks?: CheckerEntry[] },
  deps: PersistValidationDeps = {},
): Promise<void>
```

**`startValidationRun(input, deps)`**

- Назначение: создаёт или сбрасывает запись `ValidationRun` до запуска аналитика, чтобы дальнейшие подэтапы могли инкрементально обновлять её по `id`.
- Вход: `generatedPostId`, `pipelineRunId`, `pillar`, `inputText`.
- Логика: инициализирует `analysis: []`, `checks: []`, `verdict: null`, `summary: Prisma.JsonNull`, `targetKind: "generated"`. Если `generatedPostId` не задан — создаёт новую строку; если задан и строка с таким `generatedPostId` уже существует — сбрасывает её через `update`.
- Особенность: при ошибке БД логирует `console.warn` и возвращает `null`, чтобы сбой наблюдаемости не останавливал валидацию.

**`updateValidationRunPartial(id, patch, deps)`**

- Назначение: записывает обновлённый массив `analysis` или `checks` в существующую строку `ValidationRun`.
- Особенность: если ни одно из полей в `patch` не передано — выходит без запроса в БД; ошибку `P2025` (`isMissingParentError`) игнорирует, остальные ошибки БД логирует через `console.warn`.

**`saveValidationRun(report, deps)`**

- Назначение: финализирует строку `ValidationRun` в конце валидации.
- Логика: при совпадении `existing.inputHash === hash` проверяет `existing.verdict === null`. Если `verdict` ещё `null` (строка была создана через `startValidationRun` и частично заполнялась по ходу прогона), дописывает финальные `analysis`, `checks`, `verdict` и `summary`. Если `verdict` уже выставлен — пропускает повторный прогон и возвращает `existing.id`.

**`upsertBestPassport(input, deps)`**

- При создании и обновлении `BestPassport` записывает `text: input.inputText` вместе с `inputHash: inputHash(input.inputText)`. Существующие 25 записей в БД заполнены одноразовым бэкфиллом из `data/chunks/best/<chunkId>.json` с проверкой `sha256(body) === BestPassport.inputHash`.

### Оркестратор валидации (`runValidation`)

При отсутствии мока `deps.persistValidationRun` оркестратор в начале запуска вызывает `startValidationRun(...)` и получает `validationRunId`. Для исключения гонок между пятью параллельными чекерами все промежуточные записи в БД сериализуются через цепочку промисов:

```ts
// src/features/validation/Validation/index.ts
let writeQueue = Promise.resolve();
const enqueueWrite = (patch: { analysis?: AnalysisEntry[]; checks?: CheckerEntry[] }): Promise<void> => {
  if (!validationRunId) return Promise.resolve();
  writeQueue = writeQueue.then(() => updateValidationRunPartial(validationRunId, patch));
  return writeQueue;
};
```

Последовательность действий на подэтапах:
1. **Аналитик:** перед запуском эмитит `validation_step` (`started`). После успешного разбора формирует `analystEntry` (`round: 1`, `model`, `cost`, `promptVersion`, `passport`), ждёт `await enqueueWrite({ analysis: [analystEntry] })` и затем эмитит `done`. При ошибке эмитит `error` без записи в БД.
2. **Пять параллельных чекеров (`Promise.all`):** каждый `runChecker` перед запуском эмитит `started`. После успеха добавляет результат в локальный массив `completedChecks`, ждёт `await enqueueWrite({ checks: [...completedChecks] })` и эмитит `done`. Запись в БД всегда завершается до эмита `done`, чтобы последующий `GET /api/validation` от клиента уже видел завершённый чек.
3. **Синтезатор:** эмитит `started` → выполняет `synthesizeValidation` → эмитит `done`.
4. **Финализация:** вызывает `persist(...)` с каноническим порядком `[grounded, compliant, voiceTone, aiTells, structured]`, `analysis: [analystEntry]`, `verdict` и `summary`.

Контракт `ValidationDeps["persistValidationRun"]` в `src/features/validation/Validation/types/validation-flow.types.ts` больше не содержит поля `progress`.

### API-роуты и серверное чтение прогона

- `src/app/api/validation/route.ts` (`GET /api/validation?pipelineRunId=`): выбирает `{ analysis, checks, verdict, createdAt }` и возвращает `{ entry: lastEntry(analysis), checks, verdict }` (при ошибке — `{ entry: null, checks: [], verdict: null }`).
- `src/features/pipeline-run/server/run-from-db.ts` (`getRunFromDb`): поле `progress` удалено из `RunFromDbPayload["validation"]` и возвращаемого объекта.

### Фронтенд (`src/features/pipeline-run/`)

- `src/features/pipeline-run/api/sse.ts`: при событии `title` и при `validation_step` со статусом `started` или `error` HTTP-запросы не выполняются — статус карточки подэтапа обновляется мгновенно из `handlers.onEvent(evt)`. Запрос `fetchValidationSnapshot(evt.runId)` вызывается только при `evt.type === "validation_step" && evt.status === "done"`. При `evt.type === "validated"` (если `evt.hasPassport`) вызывается `fetchValidationPassport(evt.runId)`.
- `src/features/pipeline-run/api/validation.ts`: `fetchValidationSnapshot(runId)` делает `GET /api/validation?pipelineRunId=...`, парсит `{ entry, checks, verdict }` через `normalizeEntry` и при непустом `entry` вызывает `setValidationSnapshot(runId, entry)`.
- `src/features/pipeline-run/model/store.ts`: `setValidationSnapshot` обновляет `passport`, `checks` (если `entry.checks.length > 0`), `verdict`, `cost`, `promptVersion`, `round`, `model` и пересчитывает `subSteps` через `mergeEntryIntoSubSteps`, не переводя `fetchState` в `"error"`.
- `src/features/pipeline-run/model/from-db.ts`: в `normalizeValidation` `subSteps` для `/compare` собираются напрямую через `mergeEntryIntoSubSteps(emptySubSteps(), entry)`.

## 5. Потоки данных

```
runValidation(input)
    ↓
startValidationRun(...) → строка ValidationRun (analysis=[], checks=[], verdict=null)
    ↓
emitStep("analyst", "started") → SSE → стор ставит subSteps.analyst = "active"
    ↓
analyzeText(...) → analystEntry
    ↓
enqueueWrite({ analysis: [analystEntry] }) → UPDATE ValidationRun.analysis
    ↓
emitStep("analyst", "done") → SSE
    ↓ клиентский sse.ts
fetchValidationSnapshot(runId) → GET /api/validation → setValidationSnapshot()
    ↓
mergeEntryIntoSubSteps() → subSteps.analyst = { status: "done", passport, model, cost }
    ↓
Promise.all(5 чекеров)
    ├── emitStep(step, "started") → subSteps[step] = "active"
    └── по завершении каждого чекера:
        completedChecks.push(entry)
        → enqueueWrite({ checks: [...completedChecks] }) → UPDATE ValidationRun.checks
        → emitStep(step, "done") → fetchValidationSnapshot(runId) → subSteps[step] = "done"
    ↓
synthesizeValidation(...) → summary
    ↓
saveValidationRun(...) → UPDATE ValidationRun (финальные analysis, checks, verdict, summary)
    ↓
onEvent({ type: "validated" }) → fetchValidationPassport(runId) (до 3 попыток) → fetchState="loaded"
```

## 6. Граничные случаи и обработка ошибок

- **Гонка параллельных чекеров:** так как 5 чекеров работают в `Promise.all`, без очереди записи более быстрый чекер мог бы быть перезаписан следующим. Цепочка `writeQueue` в `runValidation` сериализует `updateValidationRunPartial` так, что каждый следующий `UPDATE` отправляется только после завершения предыдущего и содержит полный накопленный `completedChecks`.
- **Ошибка инкрементальной записи или создания строки в БД:** `startValidationRun` возвращает `null`, после чего `enqueueWrite` становится no-op, а `updateValidationRunPartial` глотает `P2025` и логирует прочие ошибки через `console.warn`. Пайплайн валидации при этом продолжает работу и сохраняет результат финальным `saveValidationRun`.
- **Сбой `GET /api/validation` во время живого показа:** `fetchValidationSnapshot` перехватывает исключения и не вызывает `setValidationSnapshot` при `!res.ok`, оставляя `fetchState` неизменным; финальная загрузка с ретраями (`PASSPORT_ATTEMPTS = 3`) выполняется позже по событию `validated`.
- **Сохранение статусов соседних подэтапов:** при слиянии снимка в `mergeEntryIntoSubSteps` обновляются только `analyst` (если есть `entry.passport`) и завершившиеся чекеры из `entry.checks`, поэтому уже выставленные по SSE статусы `"active"` или `"error"` у остальных подэтапов не затираются.
- **Падение одного из чекеров или отсутствие `bundleContext`:** `runChecker` вызывает `groupCtrl.abort()`, эмитит `validation_step` со статусом `error` и пробрасывает исключение; финальный `saveValidationRun` не вызывается, а накопленная стоимость попыток передаётся в `deps.recordCost("validation", failedCost)`.
- **Повторная валидация того же `generatedPostId`:** если строка в БД была создана на старте прогона (`existing.verdict === null`), финальный `saveValidationRun` дописывает `verdict` и `summary` поверх уже накопленных `analysis`/`checks`; если `verdict` уже не `null` и `inputHash` совпадает — повторный вызов пропускается.
