> **Статус: АКТУАЛЬНО (заметка-мост после завершения Этапа 3 `Depletion` по [DepletionAfterPlan.md](../03-Depletion/plan/DepletionAfterPlan.md), 30.12.2026).**
> **Для кого:** Этап 4 (`Cron`) и Этап 5 (`EditorialWorkspace`).
> **База:** [DepletionFeature.md](../03-Depletion/feature/DepletionFeature.md) · [DepletionAfterPlan.md](../03-Depletion/plan/DepletionAfterPlan.md) · [CronPlan.md](./CronPlan.md).

---

# `CronDepletionConnect`: готовый интерфейс `Depletion` для `Cron` и `EditorialWorkspace`

Контур `Depletion` доведён до 100% готовности на уровне данных, математики, оверлея, учёта расходов и UI. Этапам 4 (`Cron`) и 5 (`EditorialWorkspace`) не нужно писать логику расчёта или списания ресурса — достаточно вызывать готовые функции и соблюдать инварианты ниже.

---

## 1. Готовые функции (`src/features/depletion/index.ts`)

| Функция | Назначение | Кто вызывает |
|---|---|---|
| `runDepletionAnalysis(input, deps?)` | Расчёт износа за прогон и запись `DepletionRun` + `ChunkDepletionLedger` (`status = 'pending'`, lease 21 день). Читает промпты из `ValidationFiles` через `prompt-cache`, учитывает накопленные `Chunk.factsUsed` и committed `donorHits`, пишет `plannedBodyBonus`. | Автоматически вызывается в `runPipeline` (`target: source === "cron" ? "cron" : "dev"`) + ручной CLI `npm run depletion:run`. |
| `getPendingDepletionOverlay(opts?)` | Строит `DepletionOverlay` одним SQL-запросом к `ChunkDepletionLedger` (предварительно вызывая `maybeClearExpiredCooldowns()`). | `Cron` перед каждым запуском прогона (и/или при pre-allocation якорей сета). |
| `commitPendingDepletion(winnerRunId, postId)` | Атомарно в транзакции переводит `pending → committed` (строго `target = 'cron'`) и обновляет `Chunk`: для ядра (`case`/`knowledge`) пересчитывает `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion` по всей `committed`-истории + ставит `cooldownUntil`; для специй (`fact`/`swipe`) инкрементит `useCount`, обновляет `lastUsedAt` и ставит `cooldownUntil = +4d`. Повторный вызов возвращает `committedCount = 0` (физическая идемпотентность). | `EditorialWorkspace` при утверждении 1-го места (выборе победителя сета). |
| `revertPendingDepletion(pipelineRunIds, opts?)` | Переводит `pending → reverted` (строго `target = 'cron'`), **не трогая таблицу `Chunk`**. При `{ softCooldownAnchors: true }` (сценарий `Reject All`) фиксирует `soft-cooldown` (`4` дня) только на строках с `role = 'anchor'`, чтобы `getPendingDepletionOverlay` обходил их как якорь, но пускал как донора. | `EditorialWorkspace` для 2-го и 3-го места (`softCooldownAnchors: false`), для `Reject All` (`softCooldownAnchors: true`) и `Cron` при откате упавшего сета. |
| `recomputeChunkDepletion(chunkIds, opts?)` | Редкий путь отката (`committed → reverted` по `opts.revertByPipelineRunId` / `opts.revertByPostId`) с полным пересчётом `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion`, `cooldownUntil` по оставшимся `committed`-строкам. | Удаление уже утверждённого `Post` / закоммиченного `PipelineRun` или ручное восстановление через CLI. |
| `reconcileChunkDepletion({ fix? })` | Сверяет баланс таблицы `Chunk` против агрегатов `committed`-строк `ChunkDepletionLedger`; при `fix: true` автоматически пересчитывает расхождения через `recomputeChunkDepletion`. | Периодический аудит / ручная диагностика через CLI. |
| `maybeClearExpiredCooldowns()` / `clearExpiredCooldowns()` | Троттлированная (`60_000` мс) очистка истёкших `ChunkDepletionLedger.plannedCooldownUntil` (`pending` и `reverted`), перевод протухших `pending` (`expiresAt <= NOW()`) в `reverted` и обнуление истёкших `Chunk.cooldownUntil <= NOW()`. | Автоматически в `getPendingDepletionOverlay()` и в `executePipeline()` (когда `!deps.createRun`). |
| `checkWeeklyAnchorCapacity(overlay?)` / `evaluateWeeklyAnchorCapacity(byPillar, totalUnique?)` | Проверка недельного запаса якорей: минимум 1 доступный чанк в каждом из 4 пилларов (`PROOF`, `METHOD`, `TRUST`, `HUMAN`), ≥ 3 повтора сверх них и ≥ 7 уникальных якорей (`depletion <= 0.7`, без активного `cooldownUntil` и с учётом `overlay`). | `Cron` на старте недельного цикла и `/studio/stats` (`buildInventorySnapshot`). |

---

## 2. Контракт `DepletionOverlay` и проброс в `Pipeline` / `Retrieval`

Чистый интерфейс живёт в `src/shared/types/depletion-overlay.ts` (без импортов БД/Prisma, реэкспортируется из `@/features/depletion` и `@/features/retrieval`):

```ts
export interface DepletionOverlay {
  lockedAnchorIds: Set<string>;
  softCooldownAnchorIds: Set<string>;
  cooldownCoreIds: Set<string>;
  cooldownSpiceIds: Set<string>;
  donorPenalty: Map<string, number>;
}
```

**Граница FSD соблюдена:** `src/features/retrieval/` не импортирует `@/features/depletion` и не обращается к `ChunkDepletionLedger`.

**Точки проброса:**
- `PipelineDeps.depletionOverlay?: DepletionOverlay` (`src/features/pipeline/types.ts` → `executePipeline` в `src/features/pipeline/index.ts`); в обычном `/dev` по умолчанию `undefined`.
- `pickAnchorByPillar(pillar, alpha?, depletionOverlay?)` (`src/features/generation/BodyGeneration/lib/pick-anchor.ts`): исключает `lockedAnchorIds ∪ softCooldownAnchorIds ∪ cooldownCoreIds` в SQL, считает `effectiveDepletion = Math.min(1, depletion + donorPenalty)` ≤ `DEPLETION_TAU` (`0.7`), взвешивает `(1 - effectiveDepletion)^α`, при 0 бросает `NoAvailableAnchorError(pillar)`.
- `retrieveBundle({ anchorId, ..., depletionOverlay })` (`src/features/retrieval/index.ts`):
  - `recallCore`: исключает `cooldownCoreIds` в SQL, до `sort`/`slice(0, CORE_TOP_K)` считает `effectiveDepletion`, отсекает `> DEPLETION_TAU` и передаёт `effectiveDepletion` в `fresh(...)`.
  - `collectSpices` → `selectFact` / `selectSwipe`: исключают `cooldownSpiceIds` в SQL (`selectBest` и `selectAudience` не меняются).

---

## 3. Ключевые инварианты для `Cron` и `EditorialWorkspace`

1. **Строгая изоляция `dev` от `cron`:**
   - Расчёт `runDepletionAnalysis` одинаковый для `dev` и `cron` (оба читают реальный баланс `Chunk`).
   - `getPendingDepletionOverlay` по умолчанию фильтрует `target = 'cron'` — `dev`-строки в оверлей и в `commitPendingDepletion` никогда не попадают.
2. **Параметры вызова `getPendingDepletionOverlay` в `Cron`:**
   - `target: "cron"`, `divisor: 3` (потому что в сете 3 кандидата, из которых в `Chunk` уйдёт только 1).
   - Для повторного запуска или генерации внутри одного сета использовать `excludeReviewSetId` / `excludePipelineRunId`: при переданном значении в SQL добавляется условное `IS DISTINCT FROM` (строки с `NULL` не отбрасываются), при отсутствии фильтра клауза опускается (`Prisma.empty`).
3. **`Reject All` (`softCooldownAnchors: true`):**
   - `revertPendingDepletion([run1, run2, run3], { softCooldownAnchors: true })` переводит все строки в `status = 'reverted'`, при этом для `role = 'anchor'` выставляет `plannedCooldownTier = 'soft'` и `plannedCooldownUntil = NOW() + 4d`.
   - `getPendingDepletionOverlay` включает такие `reverted`-строки якорей (пока `plannedCooldownUntil > NOW()`) строго в `softCooldownAnchorIds` (не в `lockedAnchorIds` и не в `cooldownCoreIds`) → якорь 4 дня не выбирается повторно якорем, но свободно участвует как донор.
4. **Точки вызова при разборе сета (Этап 5 `EditorialWorkspace`):**
   - **Утверждение 1-го места:** `await commitPendingDepletion(winnerRunId, post.id)` + `await revertPendingDepletion([run2Id, run3Id])`.
   - **`Reject All`:** `await revertPendingDepletion([run1Id, run2Id, run3Id], { softCooldownAnchors: true })`.
   - **Удаление уже утверждённого `Post` или закоммиченного `PipelineRun`:** `await recomputeChunkDepletion([], { revertByPostId: postId })` (или `{ revertByPipelineRunId: runId }`).
5. **Накопительный баланс `Chunk`:**
   - `Chunk.factsUsed` хранит массив `[0 | 0.5 | 1, ...]` длины `facts.length` (`0.5 + 0.5 → 1.0`, `>= 1.0` пропускаются в Шаге 4).
   - Баланс `Chunk.depletion` всегда равен `computeChunkDepletionBalance(...)` по всем `committed`-строкам `ChunkDepletionLedger` (`anchorHits * 0.03` без потолка + `min(0.35, donorHits * 0.03)` + `SUM(plannedBodyBonus)` + `factsRatio`).

---

## 4. Расходы, SSE и UI (уже подключены)

- **Единый контракт стоимости (`src/shared/lib/costs.ts`):** `"depletion"` входит в `MERGED_COST_STEPS`; `mergePipelineAndValidationCosts(pipelineCosts, validationCosts?, depletionCosts?)` суммирует `DepletionRun.costs` на чтении без дублирования в `PipelineRun.costs`.
- **SSE (`src/features/pipeline/events.ts` + `index.ts`):** лёгкое событие `DepletionEvent` (`type: "depletion"`, `runId`, `depletionRunId`, `status`, `entriesCount`, `error`) **без `cost`**; детали дочитываются через `GET /api/depletion?pipelineRunId=`, цены — через `GET /api/pipeline/run?id=`.
- **Dev Workbench (`/dev`, `/dev/compare`):** шаг `depletion` в `STEP_ORDER`, блок `DepletionBlock.tsx` (`postFacts`, таблица ядра, вердикты `F/P/N`, `bodyBonus`, cooldown, специи, подшаговые цены) и подгрузка в `run-from-db.ts`.
- **User Studio (`/studio/stats`):** `ROLLUP_SCHEMA_VERSION = 4`; `DepletionRun` (`costs`, `stepErrors`, `durationMs`) включён в `totalCost`/`goodCost`/`wastedCost` и шаг `"depletion"`; `buildInventorySnapshot()` использует `DEPLETION_TAU`, учитывает `cooldownUntil` в `availableCount`, скрывает `avgDepletion` у `fact`/`swipe`/`best`/`audience`, показывает счётчик активных cooldown и сигнал `checkWeeklyAnchorCapacity()`.

---

## 5. CLI для эксплуатации и диагностики

```bash
# Ручной расчёт/перепрогон Depletion по PipelineRun
npm run depletion:run -- --runId=<pipelineRunId> [--target=dev|cron]

# Операции Фазы 2 и аудит баланса (строго target = cron)
npm run depletion:manage -- commit --runId=<winnerRunId> [--postId=<postId>]
npm run depletion:manage -- revert --runIds=<id1,id2> [--softCooldownAnchors]
npm run depletion:manage -- recompute [--chunkIds=<id1,id2>] [--revertRunId=<id>] [--revertPostId=<id>]
npm run depletion:manage -- reconcile [--fix]
```
