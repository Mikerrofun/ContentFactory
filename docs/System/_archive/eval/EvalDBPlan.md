> **Архив.** Сам объявлял себя заменённым: таблица `RetrieveTracking` не реализована, работает единая `EvalRun`. Актуально: `docs/System/Eval/feature/EvalKitFeature.md`.

# План 2 (набросок): запись eval-трекинга в БД

> Статус: черновик. Система-потребитель (мониторинг деградации) ещё создаётся — поля/связки доуточним после её появления. Здесь фиксируем миграцию и точки записи, чтобы потом быстро подкорректировать.
> **Актуализация:** этот план (таблица `RetrieveTracking` с tracker/final) **не реализован в таком виде** — на практике eval пишется **одной строкой** в таблицу `EvalRun` (снимок + оценки judge + `proxy` + `pipelineRunId`). См. `Feature_EvalKit.md` и `PipelineRun.md`.

## 1. Основные файлы для изучения

- `src/features/retrieval/eval/{types,config,tracker,judge,metrics,llm}.ts` — уже готовый каркас eval Kit (/types — контракты, /tracker — снимок, /judge — 4 шкалы).
- `src/features/retrieval/index.ts` — `retrieveBundle`, `trace`-флаг (5 стадий), сборка `BundleResult`.
- `src/features/retrieval/run.ts` — CLI-точка встраивания записи (после `retrieveBundle`).
- `src/db/prisma.ts` — singleton Prisma (driver adapter).
- `prisma/schema.prisma` — модели/enum, стиль; сюда добавим таблицу.
- `prisma/migrations/*/migration.sql` — стиль SQL-миграций (пример: `20261130173800_drop_case_hero_sourceproof`).
- `src/config/env.ts` — `EVAL_KIT_ENABLED`, `RETRIEVE_TRACE`, `EMBEDDING_MODEL`; модели judge — в реестре `config/model-registry.ts`.
- `docs/System/Eval/EvalPlan.md` — план 1 (eval Kit); план 2 зависит от `eval/index.ts` и `eval/final.ts` из плана 1.

## 2. Цель

Единый тумблер `EVAL_KIT_ENABLED` управляет **всей** записью (БД + файлы):
- **`EVAL_KIT_ENABLED=false`** → не пишем **ничего** (ни tracker, ни final; ни в БД, ни в файлы).
- **`EVAL_KIT_ENABLED=true`** → пишем **всегда** tracker-строку (детерминированный снимок: composition/counters/truncated/trace), затем:
  - judge успешен → строка `llmFinalTracker` с 4 шкалам + composite + разбор + `cost`;
  - judge упал (транспорт/JSON/лимит обеих моделей) → строка `llmFinalTracker` с `error=true` и `errorMsg` (для отладки), метрики = null.
- Обе строки — в **одной таблице** `RetrieveTracking` с полем-дискриминатором `type`; связь «tracker ↔ final одного прогона» — по общему `runId`.
- Запись происходит **после** вызова `retrieveBundle`; сбой записи в БД логируется и **не роняет** retrieve.

## 3. Схема БД (набросок, одна таблица, поля разделены по типу)

```prisma
enum RetrieveTrackingType {
  tracker
  llmFinalTracker
}

model RetrieveTracking {
  id        String              @id @default(cuid())
  runId     String              // корреляция tracker<->final (один прогон retrieve)
  type      RetrieveTrackingType
  createdAt DateTime            @default(now())

  // ── tracker (type = tracker) — из TrackerSnapshot ──
  anchorId    String?           // для какого якоря прогон (только в tracker)
  composition Json?
  counters    Json?
  truncated   Boolean?
  trace       Json?             // полный trace 5 стадий (id/type/score)

  // ── llmFinalTracker (type = llmFinalTracker) — из FinalReport ──
  coherence   Int?
  coverage    Int?
  legibility  Int?
  noise       Int?
  composite   Float?
  reasoning   Json?
  judgeModel  String?
  promptVersion String?
  cost        Float?            // потрачено на запросы (только final; требует расширить FinalReport/JudgeResult)

  error    Boolean             @default(false)
  errorMsg String?

  @@index([type, createdAt])
  @@index([anchorId, createdAt])
  @@index([runId])
}
```

Разделение полей (по типизации `eval/types.ts`):
- **tracker** (из `TrackerSnapshot`): `anchorId`, `composition`, `counters`, `truncated`, `trace`. (`date` → `createdAt`.)
- **llmFinalTracker** (из `FinalReport`): `coherence`, `coverage`, `legibility`, `noise`, `composite` (из `metrics: EvalMetrics`), `reasoning`, `judgeModel`, `promptVersion`, `cost`, `error`, `errorMsg`.
- **общие:** `id`, `runId`, `type`, `createdAt`.

Пояснения:
- `runId` — генерируется в `run.ts` на один прогон (`crypto.randomUUID()`); tracker и final пишутся с одним `runId`.
- `type` — `tracker` (всегда при eval) и `llmFinalTracker` (при eval). Final не дублирует snapshot — он в tracker-строке; связь по `runId`.
- `anchorId` — только в tracker (final находит якорь через `runId`).
- `anchorType` **убран** — его нет в `TrackerSnapshot`; при необходимости среза по типу — выводить из `result.anchor.profile.type` (или добавить в `TrackerSnapshot` в плане 1).
- `cost` — только final; **в текущей типизации `FinalReport`/`JudgeResult` его нет** → план 1 расширяет их полем `cost` (см. §6.3).
- `trace` — полный JSON 5 стадий.
- Убраны `retrievalConfigHash`/`embedModel` — к eval-БД не относятся.

## 4. Миграция

- Создать каталог `prisma/migrations/<timestamp>_add_retrieve_tracking/migration.sql`:
  - `CREATE TYPE "RetrieveTrackingType" AS ENUM ('tracker','llmFinalTracker');`
  - `CREATE TABLE "RetrieveTracking" (...)` с полями выше.
  - Индексы: `(type, createdAt)`, `(anchorId, createdAt)`, `(runId)`.
- Применить: `npm run db:migrate` (или `prisma migrate dev`) + `prisma generate`.
- Стиль SQL — как в существующих миграциях (комментарии на русском, без лишнего).

## 5. Слой записи (репозиторий)

- Новый файл `src/features/retrieval/eval/db.ts` (FSD: только запись, без бизнес-логики):
  - `saveTracker(runId, snapshot): Promise<void>` — строка `type=tracker` (anchorId/anchorType/composition/counters/truncated/trace).
  - `saveFinalTracker(runId, report | null, errorMsg?): Promise<void>` — строка `type=llmFinalTracker`; `report=null` + `errorMsg` → `error=true`, метрики = null. `report` несёт 4 шкалы + composite + reasoning + judgeModel + promptVersion + cost.
  - Обе — `try/catch` + `console.error('[eval] db write failed: …')`, **не бросают** (best-effort).
- Типы строк — в `eval/types.ts` (напр. `RetrieveTrackingRow`), не в `db.ts`.

## 6. Встраивание (поток, без кода)

> Eval уже реализован полностью: `run.ts` вызывает `evalRetrieve(result, result.trace ?? null)`; `evalRetrieve` — единственная точка (сам пишет tracker/final-файлы, возвращает `EvalResult | null`, `null` при `EVAL_KIT_ENABLED=false`). Поэтому запись в БД встраиваем **внутрь `evalRetrieve`** — там в области видимости `snapshot` (TrackerSnapshot) и `report` (FinalReport).

### 6.1 `run.ts` — без изменений
- Уже вызывает `evalRetrieve`; при `null` (eval выключен) ничего не делает. БД-запись его не касается.

### 6.2 `eval/index.ts` (встраивание БД-записи)
- В начале (после гейта `EVAL_KIT_ENABLED`) сгенерировать `runId = crypto.randomUUID()`.
- После `writeTracker(snapshot)` → `saveTracker(runId, snapshot)` (строка `type=tracker`).
- После `writeFinal(report)` → `saveFinalTracker(runId, report)` (строка `type=llmFinalTracker`, `error=false`).
- В ветке сбоя judge → `saveFinalTracker(runId, null, errorMsg)` (строка `type=llmFinalTracker`, `error=true`, метрики = null).
- Сбой записи в БД — лог `[eval] db write failed`, retrieve не падает.
- `reasoning` берём из `report.reasoning` (JSON по 4 шкалам: coherence/coverage/legibility/noise).

### 6.3 Стоимость (cost, только final)
- В текущей типизации `FinalReport`/`JudgeResult` поля `cost` нет → **план 1 расширяет** `JudgeResult` и `FinalReport` полем `cost: number`.
- `eval/llm.ts` уже получает ответ OpenRouter; добавить разбор `usage.cost` (или расчёт из `usage`-токенов) и вернуть в `JudgeResult`.
- `cost` пишется только в final-строку (сумма по запросам judge за прогон).

## 7. Открытые вопросы (доуточнить после системы-потребителя)

1. Нужна ли FK `anchorId → Chunk.id` (сейчас String без связи).
2. Дублирование composition/counters/trace в final-строке или только в tracker-строке (сейчас — только tracker).
3. Retention/агрегации для мониторинга деградации (окна, срезы по anchorType/периоду).
4. Имя таблицы/полей: `RetrieveTracking` (уточнить написание).
5. Формат `cost` из ответа OpenRouter (поле `usage.cost` vs расчёт из токенов).

> Решено: запись только при `EVAL_KIT_ENABLED=true`; поля tracker/final разделены; `anchorId` — только tracker; `cost` — только final; `retrievalConfigHash`/`embedModel` убраны; при сбое judge — final-строка с `error=true` + `errorMsg`; при выключенном eval — ничего не пишем.

## 8. Тесты (минимальные, в конце)

- `eval/db.test.ts` — чистые мапперы `snapshot → row` / `report → row` (без реальной БД).
- Опц. мок `prisma` для проверки, что `saveTracker`/`saveFinalTracker` вызываются с нужным `type`/`runId`.
- Без интеграционных на реальную БД.

## 9. Принципы

- Типы — в `eval/types.ts`, константы/пути — в `eval/config.ts`, запись — в `eval/db.ts`.
- Комментарии — только на неочевидном (runId-корреляция, best-effort, cost).
- Ничего не дублируем из воронки: БД читает `BundleResult` + `trace` + `FinalReport`.
- Запись — после `retrieveBundle`, сбой не фатален.
