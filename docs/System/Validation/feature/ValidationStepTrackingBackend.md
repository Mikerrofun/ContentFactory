---

**Дата:** 16.12.2026
**Теги:** #validation #pipeline #sse #observability #migration #backend

---

# Отслеживание подэтапов Validation — что нужно на бэке

> Фронт уже готов (ветка `FrontendV4`): типы, стор, раскрытие Validation во время `active`,
> живая лента подэтапов. Прогресс подэтапов живёт в `ValidationRun` (новая колонка `progress`),
> фронт читает его из БД через `GET /api/validation`. `PipelineRun` не трогаем: шаг валидации
> и её подэтапы — это отдельная сущность `ValidationRun`, а не поле прогона.

## 1. Чего не хватает сейчас (проверено по коду)

- `runValidation` (`src/features/validation/Validation/index.ts`) выполняет аналитика и пять
  чекеров последовательно, но эмитит **только одно** событие `validated` в самом конце
  (или при ошибке). Промежуточных событий нет.
- `ValidationRun` пишется **одним insert** в конце (`saveValidationRun`), промежуточных
  записей в БД нет: пока идёт валидация, строки `ValidationRun` ещё не существует.
- В `PipelineRun` нет и не должно быть шага валидации: там только грубый `status`
  (`pending | retrieved | evaluated | generated | failed`) и `costs Json`. Прогресс
  подэтапов — в `ValidationRun.progress`.

Итог: нужны два аддитивных изменения: **колонка `ValidationRun.progress`** (снимок статусов
и результатов подэтапов, пишется по ходу `runValidation`) и **SSE-сигнал `validation_step`**
(чтобы фронт сразу перечитывал `progress` из БД, не дожидаясь конца). Логика, промпты и
итоговые поля `ValidationRun` (`analysis`, `checks`, `verdict`) не меняются.

## 2. Миграция БД

### 2.1. `prisma/schema.prisma` — в модель `ValidationRun`

```prisma
model ValidationRun {
  // ... существующие поля (id, generatedPostId, pipelineRunId, inputText, inputHash,
  //     type, analysis, checks, summary, editorText, editorDiff, decision, verdict, ...)

  // Снимок прогресса подэтапов валидации по мере выполнения (структура — §2.3).
  // Пишется по ходу runValidation; после завершения остаётся финальным снимком
  // (все подэтапы done/error). null — строка создана старым кодом или валидация
  // ещё не стартовала.
  progress Json?
}
```

`PipelineRun` **не трогаем** — новых колонок там нет.

### 2.2. SQL миграции

Папка: `prisma/migrations/<YYYYMMDDHHMMSS>_add_validation_run_progress/migration.sql`

```sql
-- Снимок прогресса подэтапов валидации (наблюдаемость).
ALTER TABLE "ValidationRun" ADD COLUMN "progress" JSONB;
```

Применять **ручным протоколом** из `docs/DB_MIGRATIONS.md` §3 (Prisma CLI через пулер 6543
висит): `npx prisma format` → `npx prisma validate` → SQL локально через
`prisma migrate diff --from-schema /tmp/prev.prisma --to-schema prisma/schema.prisma --script`
→ применить через `pg`-клиента в транзакции → вставить строку в `_prisma_migrations`
(checksum = sha256 от `migration.sql`) → `npx prisma generate`.

### 2.3. Формат `ValidationRun.progress`

```json
{
  "analyst": {
    "status": "done",
    "startedAt": "2026-12-16T10:00:00.000Z",
    "finishedAt": "2026-12-16T10:00:04.000Z",
    "model": "openai/gpt-4o",
    "cost": 0.0123,
    "promptVersion": "3",
    "passport": { "...": "TextPassport аналитика" }
  },
  "groundedness": {
    "status": "active",
    "startedAt": "2026-12-16T10:00:04.000Z"
  },
  "compliance": { "status": "pending" },
  "voice_tone": { "status": "pending" },
  "ai_tells": { "status": "pending" },
  "structure": { "status": "pending" }
}
```

- Ключи — ровно шесть подэтапов: `analyst`, `groundedness`, `compliance`, `voice_tone`,
  `ai_tells`, `structure`.
- `status` — `pending | active | done | error`; у `error` добавляется `error: string`.
- `model`, `cost`, `promptVersion` — метаданные подэтапа (цена — именно этого подэтапа,
  не накопленная).
- `passport` — только у `analyst` после `done` (тот же `TextPassport`, что уйдёт в
  `analysis[0].passport`); `check` — только у чекеров после `done` (та же строка
  `CheckerEntry`, что уйдёт в `checks[]`). Фронт показывает их сразу из `progress`,
  не дожидаясь финального insert.
- `startedAt`/`finishedAt` — ISO-строки; у `pending` их нет.

## 3. SSE-сигнал `validation_step`

### 3.1. Тип в `src/features/pipeline/events.ts`

```ts
export type ValidationStepId =
  | "analyst"
  | "groundedness"
  | "compliance"
  | "voice_tone"
  | "ai_tells"
  | "structure";

export interface ValidationStepEvent {
  type: "validation_step";
  runId: string;
  step: ValidationStepId;
  status: "started" | "done" | "error";
  error?: string | null; // только status="error"
}
```

Добавить `ValidationStepEvent` в union `PipelineEvent`. Роут `src/app/api/pipeline/run/route.ts`
форвардит любое событие через `forward(evt)` — **менять его не нужно**.

Событие — только **сигнал** «прогресс изменился»: данные фронт читает из
`ValidationRun.progress` (`GET /api/validation?pipelineRunId=`). Поэтому в событии нет
`passport`/`check`/`model`/`cost` — они уже лежат в `progress`.

### 3.2. Где эмитить — `runValidation` (`src/features/validation/Validation/index.ts`)

В начале функции:

```ts
const runId = input.pipelineRunId ?? "";
const emitStep = (evt: Omit<ValidationStepEvent, "type" | "runId">) =>
  deps.onEvent?.({ type: "validation_step", runId, ...evt });
```

**Аналитик** — до и после `withStepDeadline("analyst", ...)`:

```ts
await writeProgress({ analyst: { status: "active", startedAt: now() } });
emitStep({ step: "analyst", status: "started" });
try {
  analyst = await withStepDeadline("analyst", ANALYST_STEP_TIMEOUT_MS, async (sig) => { /* как сейчас */ });
  await writeProgress({
    analyst: {
      status: "done",
      finishedAt: now(),
      model: analyst.model,
      cost: analyst.cost,
      promptVersion: analyst.promptVersion,
      passport: analyst.passport,
    },
  });
  emitStep({ step: "analyst", status: "done" });
} catch (e) {
  const message = (e as Error).message;
  await writeProgress({ analyst: { status: "error", finishedAt: now(), error: message, cost: trackedCost } });
  emitStep({ step: "analyst", status: "error", error: message });
  // дальше как сейчас: recordCost + validated + return
}
```

**Каждый чекер** (groundedness, compliance, voice_tone, ai_tells, structure) — тем же паттерном:
`active` + `started` → `done` + `check: entry` + `done`; в локальном `try/catch` — `error` +
`error: message` и проброс исключения дальше (общий `catch` и `validated` с ошибкой остаются
без изменений).

**Порядок важен:** сначала `await writeProgress(...)` (запись в БД), потом `emitStep(...)` —
фронт по событию сразу делает `GET /api/validation` и должен увидеть уже новое состояние.

## 4. Запись прогресса в БД

### 4.1. Хелперы в `src/features/validation/lib/persist-validation.ts`

Строка `ValidationRun` сейчас создаётся только в конце (`saveValidationRun`). Чтобы писать
`progress` по ходу, строку нужно создать в начале валидации:

```ts
export type ValidationProgressStatus = "pending" | "active" | "done" | "error";

export interface ValidationStepProgress {
  status: ValidationProgressStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  model?: string | null;
  cost?: number | null;
  promptVersion?: string | null;
  passport?: TextPassport | null; // только analyst
  check?: CheckerEntry | null;    // только чекеры
}

export type ValidationProgress = Record<ValidationStepId, ValidationStepProgress>;

// Создаёт (или переиспользует) строку ValidationRun в начале валидации:
// analysis: [], checks: [], progress: все шесть подэтапов pending.
// Возвращает id строки; при ошибке БД — null (наблюдаемость не должна ронять валидацию).
export async function startValidationRunProgress(input: {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
}): Promise<string | null> { /* create / findUnique by generatedPostId → update progress */ }

// Обновляет только колонку progress (снимок целиком собирается в runValidation в памяти
// и пишется одним update).
export async function updateValidationRunProgress(
  id: string,
  progress: ValidationProgress,
): Promise<void> { /* prisma.validationRun.update({ where: { id }, data: { progress } }) */ }
```

- `startValidationRunProgress` при повторном прогоне того же `generatedPostId` сбрасывает
  `progress` в начальный снимок (и `analysis: []`, `checks: []` — как при новом прогоне).
- `updateValidationRunProgress` глотает `P2025` (строку удалили) — как `recordPipelineRunCost`.
- `saveValidationRun` в конце пишет `analysis`, `checks`, `verdict` и финальный `progress`
  (все подэтапы `done`/`error`) в ту же строку. Ветку «тот же `inputHash`, пустые `checks`»
  поправить так, чтобы она обновляла и `analysis`, и `progress`, а не только `checks`/`verdict`.

### 4.2. В `runValidation`

- В начале (после `loadMarkerRules`/`metrics`): `const validationRunId = await startValidationRunProgress({...})`
  (если `deps.persistValidationRun` подменён в тестах — строку не создавать, писать только события).
- Держать `progress: ValidationProgress` в памяти (стартовый снимок — все `pending`), на каждом
  переходе обновлять нужный подэтап и `await updateValidationRunProgress(validationRunId, progress)`.
- В конце — существующий `persist(...)` (`saveValidationRun`) с финальным `progress`.
- Если запись `progress` упала (БД недоступна) — залогировать и продолжить: валидация и
  `validated` не должны зависеть от наблюдаемости.

## 5. Чтение из БД (фронт уже готов)

- `GET /api/validation?pipelineRunId=` (`src/app/api/validation/route.ts`) отдаёт
  `{ entry, checks, verdict, progress }`, где `progress` — колонка `ValidationRun.progress`
  последней строки валидации прогона.
- Фронт (`src/features/pipeline-run/api/validation.ts`):
  - `fetchValidationProgress(runId)` — `GET /api/validation` → `setValidationProgress`
    (нормализует `progress` в `subSteps`); вызывается на каждый `validation_step` и на
    `title` (когда Validation становится `active`).
  - `fetchValidationPassport(runId)` — после `validated` читает `entry`/`checks`/`verdict`
    и `progress` из того же ответа, доливает паспорт/`checks` в подэтапы.
- `/compare` (`src/features/pipeline-run/server/run-from-db.ts` + `model/from-db.ts`) читает
  `ValidationRun.progress` и строит `subSteps` для завершённых прогонов.

## 6. Чек-лист

1. [ ] `prisma/schema.prisma`: `ValidationRun.progress Json?` (в `PipelineRun` ничего не добавлять).
2. [ ] Миграция `add_validation_run_progress` по ручному протоколу `docs/DB_MIGRATIONS.md` §3 + `npx prisma generate`.
3. [ ] `events.ts`: `ValidationStepId`, `ValidationStepEvent`, добавить в `PipelineEvent`.
4. [ ] `persist-validation.ts`: `startValidationRunProgress`, `updateValidationRunProgress`, финальный `progress` в `saveValidationRun`.
5. [ ] `runValidation`: `writeProgress` + `emitStep` до/после аналитика и каждого из 5 чекеров (+ `error` в catch); запись в БД до эмита события.
6. [ ] Проверка: запустить прогон из дашборда → Validation раскрывается во время `active`,
   подэтапы загораются по одному, завершённые открываются сразу; в БД `ValidationRun.progress`
   меняется по ходу; после `validated` лента и паспорт из БД совпадают.
