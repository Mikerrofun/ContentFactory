---

**Дата:** 16.12.2026
**Теги:** #validation #pipeline #sse #observability #migration #backend

---

# Отслеживание подэтапов Validation — что нужно на бэке

> Фронт уже готов (ветка `FrontendV4`): типы, стор, раскрытие Validation во время `active`,
> живая лента подэтапов с анимациями. Этот файл — что именно нужно добавить в бэк и какую
> миграцию сделать, чтобы лента ожила. Логика, промпты и `ValidationRun` не меняются.

## 1. Чего не хватает сейчас (проверено по коду)

- `runValidation` (`src/features/validation/Validation/index.ts`) выполняет аналитика и пять
  чекеров последовательно, но эмитит **только одно** событие `validated` в самом конце
  (или при ошибке). Промежуточных событий нет.
- `ValidationRun` пишется **одним insert** в конце (`saveValidationRun`), промежуточных
  записей в БД нет.
- В `PipelineRun` нет шага, который выполняется сейчас: есть только грубый `status`
  (`pending | retrieved | evaluated | generated | failed`) и `costs Json`. У Generation
  отдельного поля с текущим шагом тоже нет — шаги видны только по SSE.

Итог: фронту неоткуда узнать «аналитик готов», «groundedness идёт» и т. д. Нужны два
аддитивных изменения: **SSE-событие `validation_step`** (для живой ленты) и **колонки
прогресса в `PipelineRun`** (чтобы шаг/подэтап был виден в БД).

## 2. Миграция БД

### 2.1. `prisma/schema.prisma` — в модель `PipelineRun`

```prisma
model PipelineRun {
  // ... существующие поля (id, type, anchorId, topic, format, status, error, costs, ...)

  // Шаг, который выполняется сейчас: bundle|eval|assembled|cleaned|drafts|judge|title|validation|final.
  // Для валидации — с подэтапом: "validation.analyst", "validation.groundedness", ...
  // null — прогон не выполняется (завершён, упал или ещё не стартовал).
  currentStep String?

  // Снимок статусов шагов и подэтапов валидации по мере выполнения (структура — §2.3).
  progress    Json?
}
```

`ValidationRun` **не трогаем**: итоговый отчёт по-прежнему пишется одним insert.

### 2.2. SQL миграции

Папка: `prisma/migrations/<YYYYMMDDHHMMSS>_add_pipeline_run_progress/migration.sql`

```sql
-- Текущий шаг прогона и снимок статусов шагов/подэтапов (наблюдаемость).
ALTER TABLE "PipelineRun" ADD COLUMN "currentStep" TEXT;
ALTER TABLE "PipelineRun" ADD COLUMN "progress" JSONB;
```

Применять **ручным протоколом** из `docs/DB_MIGRATIONS.md` §3 (Prisma CLI через пулер 6543
висит): `npx prisma format` → `npx prisma validate` → SQL локально через
`prisma migrate diff --from-schema /tmp/prev.prisma --to-schema prisma/schema.prisma --script`
→ применить через `pg`-клиента в транзакции → вставить строку в `_prisma_migrations`
(checksum = sha256 от `migration.sql`) → `npx prisma generate`.

### 2.3. Формат `PipelineRun.progress`

```json
{
  "bundle": { "status": "done", "startedAt": "2026-12-16T10:00:00.000Z", "finishedAt": "2026-12-16T10:00:04.000Z" },
  "eval": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "assembled": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "cleaned": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "drafts": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "judge": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "title": { "status": "done", "startedAt": "...", "finishedAt": "..." },
  "validation": {
    "status": "active",
    "startedAt": "...",
    "subSteps": {
      "analyst": { "status": "done", "startedAt": "...", "finishedAt": "...", "model": "openai/gpt-4o", "cost": 0.0123, "promptVersion": "3" },
      "groundedness": { "status": "active", "startedAt": "..." },
      "compliance": { "status": "pending" },
      "voice_tone": { "status": "pending" },
      "ai_tells": { "status": "pending" },
      "structure": { "status": "pending" }
    }
  },
  "final": { "status": "pending" }
}
```

`status` — `pending | active | done | error`; у `error` добавляется `error: string`.
`currentStep` дублирует активный шаг скаляром для дешёвого запроса: `"validation.analyst"`,
`"validation.groundedness"`, …, `"final"`, в конце/при падении — `null`.

## 3. SSE-событие `validation_step`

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
  model?: string | null;          // модель подэтапа
  cost?: number | null;           // цена ИМЕННО этого подэтапа (не сумма validation)
  promptVersion?: string | null;
  passport?: TextPassport | null; // только step="analyst" + status="done"
  check?: CheckerEntry | null;    // только чекеры + status="done" (та же строка, что идёт в checks[])
  error?: string | null;          // только status="error"
}
```

Добавить `ValidationStepEvent` в union `PipelineEvent`. Роут `src/app/api/pipeline/run/route.ts`
форвардит любое событие через `forward(evt)` — **менять его не нужно**.

Фронт уже читает это событие 1:1 (`SSEEvent` в `src/features/pipeline-run/model/types.ts`):
`started` → подэтап `active`, `done` → `done` + результат сразу в ленте, `error` → `error`.
Событие `validated` остаётся как есть (по нему шаг закрывается и догружается паспорт из БД).

### 3.2. Где эмитить — `runValidation` (`src/features/validation/Validation/index.ts`)

В начале функции:

```ts
const runId = input.pipelineRunId ?? "";
const emitStep = (evt: Omit<ValidationStepEvent, "type" | "runId">) =>
  deps.onEvent?.({ type: "validation_step", runId, ...evt });
```

**Аналитик** — до и после `withStepDeadline("analyst", ...)`:

```ts
emitStep({ step: "analyst", status: "started" });
try {
  analyst = await withStepDeadline("analyst", ANALYST_STEP_TIMEOUT_MS, async (sig) => { /* как сейчас */ });
  emitStep({
    step: "analyst",
    status: "done",
    model: analyst.model,
    cost: analyst.cost,
    promptVersion: analyst.promptVersion,
    passport: analyst.passport,
  });
} catch (e) {
  const message = (e as Error).message;
  emitStep({ step: "analyst", status: "error", error: message, cost: trackedCost });
  // дальше как сейчас: recordCost + validated + return
}
```

**Каждый чекер** (groundedness, compliance, voice_tone, ai_tells, structure) — тем же паттерном:

```ts
emitStep({ step: "groundedness", status: "started" });
const grounded = await withStepDeadline(GROUNDEDNESS_CHECKER_ID, GROUNDEDNESS_STEP_TIMEOUT_MS, async (sig) => { /* как сейчас */ });
const entry = groundednessEntry(1, grounded);
checks.push(entry);
emitStep({
  step: "groundedness",
  status: "done",
  model: grounded.model,
  cost: grounded.cost,
  promptVersion: grounded.promptVersion,
  check: entry,
});
```

В общем `catch` блока чекеров (после ретраев/дедлайна) — эмитить `error` для того чекера,
который упал (проще всего обернуть каждый вызов в локальный `try/catch`, который эмитит
`{ step, status: "error", error: message }` и пробрасывает исключение дальше — тогда общий
`catch` и `validated` с ошибкой остаются без изменений).

Важно: `cost` в событии — цена подэтапа (`analyst.cost`, `grounded.cost`, …), а не накопленный
`checkerCost`. Итоговая цена `recordCost("validation", total)` и запись `ValidationRun` не меняются.

## 4. Запись прогресса в БД

### 4.1. Хелпер в `src/features/pipeline/lib/pipeline-run.ts`

По образцу `recordPipelineRunCost` (read-modify-write, `isMissingParentError` → warn):

```ts
export type ProgressStatus = "pending" | "active" | "done" | "error";

export interface StepProgress {
  status: ProgressStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  model?: string | null;
  cost?: number | null;
  promptVersion?: string | null;
  subSteps?: Record<string, StepProgress>;
}

export type RunProgress = Record<string, StepProgress>;

export async function updatePipelineRunProgress(
  id: string,
  patch: { currentStep?: string | null; progress?: RunProgress },
): Promise<void> {
  try {
    await prisma.pipelineRun.update({
      where: { id },
      data: {
        ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
        ...(patch.progress !== undefined ? { progress: patch.progress as Prisma.InputJsonValue } : {}),
        updatedAt: new Date(),
      },
    });
  } catch (e) {
    if (isMissingParentError(e)) return; // прогон удалили — не роняем пайплайн
    throw e;
  }
}
```

### 4.2. Единая точка — обёртка `emit` в `runPipeline` (`src/features/pipeline/index.ts`)

Все события (включая `validation_step` из `runValidation`) уже проходят через `emit`.
Достаточно рядом с `deps.onEvent?.(evt)` обновлять `currentStep`/`progress` (fire-and-forget,
ошибки записи глотать — наблюдаемость не должна ронять прогон):

| Событие | Что писать |
|---|---|
| `run_start` | `currentStep: "bundle"`, `progress.bundle = { status: "active", startedAt }` |
| `bundle` / `eval` / `assembled` / `cleaned` / `drafts` / `judge` / `title` | шаг → `done` + `finishedAt`; следующий шаг → `active` + `startedAt`; `currentStep` = следующий |
| `validation_step` (`started`) | `progress.validation.status = "active"`; `subSteps[step] = { status: "active", startedAt }`; `currentStep = "validation." + step` |
| `validation_step` (`done`) | `subSteps[step] = { status: "done", finishedAt, model, cost, promptVersion }` |
| `validation_step` (`error`) | `subSteps[step] = { status: "error", finishedAt, error }` |
| `validated` | `progress.validation.status = evt.error ? "error" : "done"` + `finishedAt`; `currentStep: "final"` |
| `done` | `progress.final = { status: "done", finishedAt }`; `currentStep: null` |
| `error` | активный шаг/подэтап → `error` + `error: message`; `currentStep: null` |

Порядок шагов для «следующий → active»: `bundle → eval → assembled → cleaned → drafts → judge → title → validation → final`.
Запись прогресса — отдельным `void trackProgress(runId, evt)` после `deps.onEvent?.(evt)`,
чтобы не задерживать SSE-поток.

## 5. Опционально (фронт пока не использует)

- Расширить `GET /api/pipeline/run?id=` до `{ costs, currentStep, progress }` — пригодится,
  чтобы восстанавливать идущий прогон после перезагрузки страницы (сейчас стор живёт в
  `localStorage` и восстанавливает только то, что успел получить по SSE).
- В `/compare` (`src/features/pipeline-run/model/from-db.ts`) можно строить `subSteps` из
  `progress.validation.subSteps` — тогда лента подэтапов появится и у завершённых прогонов из БД.

## 6. Чек-лист

1. [ ] `prisma/schema.prisma`: `PipelineRun.currentStep String?`, `PipelineRun.progress Json?`.
2. [ ] Миграция `add_pipeline_run_progress` по ручному протоколу `docs/DB_MIGRATIONS.md` §3 + `npx prisma generate`.
3. [ ] `events.ts`: `ValidationStepId`, `ValidationStepEvent`, добавить в `PipelineEvent`.
4. [ ] `runValidation`: `emitStep` до/после аналитика и каждого из 5 чекеров (+ `error` в catch).
5. [ ] `pipeline-run.ts`: `updatePipelineRunProgress`; `runPipeline`: `trackProgress` в обёртке `emit`.
6. [ ] Проверка: запустить прогон из дашборда → Validation раскрывается во время `active`,
   подэтапы загораются по одному, завершённые открываются сразу; в БД `PipelineRun.currentStep`
   и `progress.validation.subSteps` меняются по ходу; после `validated` лента и паспорт из БД совпадают.
