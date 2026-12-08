---
**Дата:** 03.12.2026
**Теги:** #pipeline #pipeline-run #schema #retrieval #generation

---

# PipelineRun — корень прогона и его артефакты

> Связка: retrieve (готов) → **pipeline (этот этап)** → generation → validation (будущее).
> CLI: `npm run pipeline -- PROOF|METHOD|TRUST|HUMAN`.
> Этот документ описывает **структуру записи прогона в БД** (что было «БД не пишем» → теперь пишем всё и связываем). Про сам retrieval — `docs/System/Retrieval/Feature_RetrievalV6.md`.

---

## 1. Зачем

Раньше артефакты прогона были **разрознены и не связаны**:

- **бандл** (собранный контекст) вообще **не писался в БД** → нельзя было отладить, из чего генерировался пост;
- **`EvalRun`** и **`GeneratedPost`** — две независимые таблицы без FK, `anchorId` — просто строка;
- много «независимых» полей, шаги не отслеживались.

**Решение:** один корень — **`PipelineRun`** (агрегат/«эпизод» прогона), а всё остальное — **спутники по FK**. Паттерн как `DagRun` в Airflow / `WorkflowExecution` в Temporal: корневая запись + дочерние артефакты.

```
PipelineRun (корень: время, pillar, anchor, статус)
 ├─ RetrievalBundle   1:1  — собранный бандл (раньше не писался)
 ├─ EvalRun           1:1  — снимок + оценки judge (null для retrieve-only)
 ├─ GeneratedPost     1:1  — сырой пост
 └─ PromptFileUsage   1:N  — какие промпт-файлы (имя+версия) использовались
```

**Связи — через `pipelineRunId` на детях (FK, `ON DELETE CASCADE`):**
- у каждого артефакта (`RetrievalBundle` / `EvalRun` / `GeneratedPost`) есть `pipelineRunId` → `PipelineRun`;
- `PromptFileUsage` отходит от `GeneratedPost` (1:N).

Этого достаточно: **полный `PipelineRun` легко подсосать по id** через Prisma `include`
(см. §5) — не нужно дублировать id в обратных колонках.

---

## 2. Модели (`prisma/schema.prisma`)

### 2.1. `PipelineRun` — корень

Создаётся **в начале** прогона (`status=pending`), обновляется по шагам. Даже крах посередине оставляет след (`status=failed` + `error`) — это и есть отладка.

| Поле | Смысл |
|---|---|
| `id` | cuid, корень |
| `pillar` | `PostType` (lowercase: `proof`/`method`/`trust`/`human`) |
| `anchorId` | якорь прогона |
| `topic`, `format` | из `bundle.anchor.profile` (заполняются после retrieve) |
| `status` | `pending → retrieved → evaluated → generated`, при крахе `failed` |
| `error` | текст ошибки (при `failed`) |
| `costs` | `Json?` — цена по шагам (`usage.cost`): `{"eval":..,"cleaned":..,"drafts":..,"judge":..,"title":..}`; пишется инкрементально по ходу прогона, `null` у прогонов до введения поля. Итог не храним — сумму считает фронт |
| `createdAt`, `updatedAt` | время |

Связи: `bundle RetrievalBundle?`, `eval EvalRun?`, `post GeneratedPost?`.

### 2.2. `RetrievalBundle` — бандл (NEW, раньше не писался)

Один бандл на прогон (`pipelineRunId` — PK/FK, `onDelete: Cascade`).

| Поле | Источник |
|---|---|
| `context` | `BundleResult.context` (готовый текст, до 50k токенов) |
| `chunks` | `BundleResult.chunks` (id/type/role/score) |
| `composition`, `counters`, `proxy` | снимок воронки v6 |
| `truncated` | обрезан ли по бюджету |
| `trace` | 8 стадий (при `trace:true`) |

### 2.3. `EvalRun` — eval (теперь с FK)

Снимок + оценки judge. `pipelineRunId String? @unique` — FK на корень; **null** для retrieve-only прогонов (`run.ts`). Сбой judge не роняет pipeline (метрики null, `error=true`).

### 2.4. `GeneratedPost` — сырой пост (теперь с FK)

`pipelineRunId String? @unique` — FK на корень. Поля: `pillar/anchorId/topic/format/title/body/model/fallback`. Без `promptVersion` (промпт динамический) и без снимка бандла (он в `RetrievalBundle`).

### 2.5. `PromptFileUsage` — использованные промпт-файлы (NEW)

Отдельная join-таблица, **отходит от `GeneratedPost`** (1:N). **Без текста** — только имя + версия, чтобы знать «из чего» генерировали.

| Поле | Смысл |
|---|---|
| `generatedPostId` | FK на `GeneratedPost` (`onDelete: Cascade`) |
| `name` | имя файла (`PromptGenerationsFiles.name`) |
| `version` | версия на момент прогона (`fileVersion`) |

Файл считается использованным, если он **сконфигурирован** (`SECTION_SOURCES` для body + `TITLE_FILE_NAMES` для title) и **есть в БД**.

---

## 3. Что пишется за прогон (по шагам)

| Шаг | Действие | Запись в БД |
|---|---|---|
| 0 | `pickAnchorByPillar(pillar)` | — |
| 1 | `createPipelineRun({pillar, anchorId})` | `INSERT PipelineRun (pending)` |
| 2 | `retrieveBundle({anchorId, trace:true})` | — |
| 3 | `saveRetrievalBundle(runId, bundle)` | `INSERT RetrievalBundle` |
| 4 | `updatePipelineRun(runId, {status:"retrieved", topic, format})` | `UPDATE PipelineRun` |
| 5 | `evalRetrieve(bundle, trace, {}, {force:true, pipelineRunId:runId})` | `INSERT EvalRun (FK runId)` |
| 5a | `recordPipelineRunCost(runId, "eval", evaluation.cost)` | `UPDATE PipelineRun.costs.eval` (в т.ч. частичная цена при сбое judge) |
| 6 | `updatePipelineRun(runId, {status:"evaluated"})` | `UPDATE PipelineRun` |
| 7 | `runGeneration({pipelineRunId:runId, recordCost, ...})` — G1..G7 (assemble→cleaner→multi ×3→judge→title→persist) | `INSERT GeneratedPost` + `DraftJudge`/`DraftJudgeStep` + `PromptFileUsage`; цена шагов пишется в `PipelineRun.costs` через `recordCost` после каждого шага |
| 8 | `updatePipelineRun(runId, {status:"generated"})` | `UPDATE PipelineRun` |
| — | при ошибке на любом шаге | `UPDATE PipelineRun (failed, error)` → rethrow; Generation при сбое шага дописывает частичную цену активного шага в `costs` до rethrow |

---

## 4. Поток данных

```
npm run pipeline -- PROOF
 ↓ runPipeline("PROOF")
 ↓ pickAnchorByPillar("PROOF") → anchorId
 ↓ createPipelineRun({pillar, anchorId}) → runId        [PipelineRun: pending]
 ↓ retrieveBundle({anchorId, trace:true}) → BundleResult
 ↓ saveRetrievalBundle(runId, bundle)                    [RetrievalBundle]
 ↓ updatePipelineRun(runId, {retrieved, topic, format})
 ↓ evalRetrieve(bundle, trace, {}, {force:true, pipelineRunId:runId})  [EvalRun]
 ↓ updatePipelineRun(runId, {evaluated})
 ↓ runGeneration({pipelineRunId:runId, ...}) → G1..G7 (assemble→cleaner→multi ×3→judge→title→persist)
 ↓   [GeneratedPost + DraftJudge/DraftJudgeStep + PromptFileUsage]
 ↓ updatePipelineRun(runId, {generated})
 ↓ print
```

---

## 5. Как связать и прочитать

Всё сходится к одному `runId`:

```sql
-- Полная история прогона: из чего генерировался пост + как оценён + что сгенерено
SELECT
  pr.id, pr.pillar, pr.anchor_id, pr.status, pr.created_at,
  rb.context, rb.composition, rb.counters, rb.proxy, rb.truncated,
  ev.coherence, ev.coverage, ev.legibility, ev.noise, ev.composite,
  gp.title, gp.body, gp.model, gp.fallback,
  pfu.name, pfu.version
FROM "PipelineRun" pr
LEFT JOIN "RetrievalBundle" rb ON rb."pipelineRunId" = pr.id
LEFT JOIN "EvalRun"         ev ON ev."pipelineRunId" = pr.id
LEFT JOIN "GeneratedPost"   gp ON gp."pipelineRunId" = pr.id
LEFT JOIN "PromptFileUsage" pfu ON pfu."generatedPostId" = gp.id
WHERE pr.id = '<runId>';
```

В Prisma — полный `PipelineRun` по id (дети подтягиваются через `pipelineRunId`):

```ts
const run = await prisma.pipelineRun.findUnique({
  where: { id: runId },
  include: {
    bundle: true,
    eval: true,
    post: { include: { promptFiles: true } },
  },
});
```

---

## 6. Файлы кода

| Файл | Роль |
|---|---|
| `src/features/pipeline/index.ts` | оркестратор: создаёт `PipelineRun`, статусы, цена eval + проброс `recordCost` в Generation, `saveBundle`, `runGeneration`, `failed` |
| `src/features/pipeline/lib/pipeline-run.ts` | `createPipelineRun` / `updatePipelineRun` / `recordPipelineRunCost` / `normalizeStepCosts` |
| `src/app/api/pipeline/run/route.ts` | `POST` (SSE), `GET ?id=` → `{costs}`, `DELETE ?id=` |
| `src/features/pipeline/lib/persist-bundle.ts` | `saveRetrievalBundle` → `RetrievalBundle` |
| `src/features/generation/BodyGeneration/lib/persist-generation.ts` | `createGeneratedPost` / `saveGenerationResult` → `GeneratedPost` |
| `src/features/generation/lib/prompt-file-usage.ts` | `collectUsedPromptFiles` (body + title, что есть в БД) |
| `src/features/retrieval/eval/db.ts` | `saveEvalRun(..., pipelineRunId)` → `EvalRun` |
| `prisma/migrations/20261203210000_add_pipeline_run` | миграция (drop+recreate, FK) |
| `prisma/migrations/20261209211200_add_pipeline_run_costs` | миграция: `PipelineRun.costs JSONB` (nullable) |

---

## 7. DI и тесты

`PipelineDeps` расширен: `createRun` / `updateRun` / `recordCost` / `saveBundle` / `collectPromptFiles` (+ прежние `pickAnchor/retrieve/eval/generateBody/generateTitle/loadTitleFiles/save`) — всё подменяемо. `pipeline.test.ts` проверяет порядок шагов, `failed` при ошибке retrieval, запись цены eval (+ частичной при сбое judge) и проброс `recordCost` в Generation, `normalizeStepCosts` — без реальной БД/LLM. `Generation/__tests__/costs.test.ts` — цена по шагам G2..G6 (tracked-обёртки, включая невалидные попытки judge/title), частичная цена упавшего шага, отсутствие `cost` в событиях.

---

## 8. Цена прогона (costs)

Раньше цена жила только в SSE-событиях (`cost` в каждом событии + `totalCost` в `done`), фронт накапливал её сам — при падении стрима/перезагрузке цена терялась, а частичные попытки (невалидные ответы judge/title) не учитывались.

Теперь цена встроена в систему прогона:

- **Запись по шагам:** `recordPipelineRunCost(runId, step, cost)` мерджит цену шага в `PipelineRun.costs` (Json). Вызывается `runPipeline` после eval и из `runGeneration` через `deps.recordCost` после каждого шага (cleaned/drafts/judge/title) — независимо от SSE-наблюдателя.
- **Tracked-обёртки:** Generation оборачивает chat недостающих шагов (`cleaner`/`drafts` уже были; добавлены judge/title) и копит `usage.cost` ВСЕХ попыток, включая невалидные вердикты/заголовки, которые `judged.cost`/`titleOut.cost` не видят (для них — `max(tracked, returned)`).
- **Частичная цена при сбое:** упавший шаг дописывает накопленное в `catch` до rethrow (идемпотентно через `recordCostOnce`); цена eval при сбое judge — через `err.cost` в `judgeBundle` → `EvalResult.cost`.
- **События без цены:** `cost`/`totalCost` из SSE-контракта убраны полностью.
- **Чтение:** `GET /api/pipeline/run?id=` → `{costs}`; итог (totalCost) в БД не храним — фронт суммирует из `costs` (`sumStepCosts`).

## 9. Что НЕ трогаем

- Схему `Chunk` (поля `facts/factEmbeddings/factsUsed` уже есть).
- Rerank-модель/транспорт.
- `Post` / `Episode` / `Rule` (обучение) — отдельный контур.
- `run.ts` (retrieve-only) — корень не создаёт (только полный `pipeline.ts`), `EvalRun` там пишется с `pipelineRunId=null`.
