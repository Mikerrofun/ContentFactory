> **Статус: НЕ РЕАЛИЗОВАНО (обновлённый план реализации после базового [DepletionPlan.md](./DepletionPlan.md) / [DepletionFeatureV1.md](./feature/DepletionFeatureV1.md), актуализирован 29.12.2026).**
> **Контекст:** калибровочные тесты (`tests/depletion/`) уже проведены отдельно и из этого плана исключены — до реализации здесь фиксируются только финальные правки промптов/порогов по их итогам.
> **Главный принцип `dev` vs `cron`:** расчёт `Depletion` **одинаковый** для обоих режимов (оба видят реальное накопленное состояние `Chunk` — `factsUsed`, `bundleHits`, `depletion`, `cooldownUntil` — после прошлых `cron`-прогонов). Разница ровно одна: **`dev` никогда не применяет изменения к `Chunk` и не попадает в `cron`-оверлей**, а **`cron`** сначала держит все 3 варианта сета в кэше `pending` до выбора копирайтера и затем применяет к `Chunk` **только 1-е место** (`committed`).

---

# `DepletionAfterPlan`: чистая запись вклада, накопительный `commit` в `Chunk`, `depletionOverlay`, `/dev` и `/studio/stats`

## 0. Зафиксированные расхождения с базовым планом (уже в коде)

Перед началом работы опираться строго на фактический код и [DepletionFeatureV1.md](./feature/DepletionFeatureV1.md):
- `depletion_facts` подключён во **все 3 профиля** (`base`, `gemini`, `claudehub`), а не только в `base`.
- Единый контракт длительности `COOLDOWN_TIER_DAYS`: `none = 0`, `soft = 4`, `medium = 7`, `high = 12`; у **специй `fact`/`swipe`** — `soft = 4` дн. (не `7`).
- `src/features/depletion/lib/capacity.ts` удалён — если нужен сигнал недельного запаса в `/studio/stats`, считаем его прямо в `buildInventorySnapshot()`.
- `maybeClearExpiredCooldowns()` реализована и экспортирована из `src/features/depletion/index.ts`, но из `retrieval` пока **не вызывается**.
- Скрипт сида промптов валидации: `src/features/validation/scripts/seed-validation-files.ts`.
- **Найденный дефект в `src/features/depletion/lib/math.ts` (двойной счёт `presencePenalty`):** сейчас `buildCoreDepletionPlan` считает кумулятивный штраф `(chunk.bundleHits + 1) * 0.03` и кладёт его в `plannedDelta`. При повторном `commit` старые `bundleHits` посчитались бы повторно (`0.23 + 0.26 = 0.49` вместо `0.46`). Исправляется в §1 ниже.

---

## 1. Схема БД и чистый вклад прогона в `ChunkDepletionLedger`

Чтобы `commit`, откат (`recomputeChunkDepletion`) и аудит (`reconcileChunkDepletion`) не гадали по JSON и не задваивали штрафы, в `ChunkDepletionLedger` фиксируется **строго чистый вклад текущего прогона**:

- **Уже есть в `ChunkDepletionLedger`:**
  - `plannedFactsUsed Json?` — `Record<string, 0.5 | 1>` (чистый вклад фактов *этого* прогона);
  - `plannedBundleHit Boolean` (чистый `+1` к `bundleHits` *этого* прогона);
  - `factMatches Json?` — диагностика (`bodySim`, `avgFactSim`, `bodyBonus`, `facts[]`).
- **Добавить ручной миграцией по `docs/DB_MIGRATIONS.md` (1 скалярная колонка в `ChunkDepletionLedger`):**
  - `plannedBodyBonus Float @default(0)` — исторический снимок бонуса, реально начисленного за тело в *этом* прогоне (`0` при `bodySim < 0.78`, `0.10` при `bodySim >= 0.78` по текущему `BODY_HIGH_BONUS`). **Зачем нужна отдельно от конфига:** конфиг хранит сегодняшнее *правило*, а колонка — фактически выданный бонус *прошлого* прогона. Это позволяет в `recomputeChunkDepletion` и `reconcileChunkDepletion` считать сумму одним SQL `SUM("plannedBodyBonus")` по `committed`-строкам, не парся JSON `factMatches` и не ломая старую историю, если `BODY_HIGH_BONUS` позже поменяется.
  - Отдельную колонку `plannedPresencePenalty` не заводим: вклад за присутствие детерминированно восстанавливается из `committed`-строк (`plannedBundleHit` + `role`).
- **Исправить расчёт `plannedDelta` в `src/features/depletion/lib/math.ts`:**
  - Считать `plannedDelta` как **чистую дельту одного прогона**, а не кумулятивный `bundleHits`:
    - `factsRatio` — только по фактам этого прогона (учитывая пропуск фактов с `existingLevel[i] >= 1.0`, см. §3);
    - `singleRunPresence`: для `anchor` → `PRESENCE_PENALTY_STEP` (`0.03`, без потолка); для `donor` → `PRESENCE_PENALTY_STEP` (`0.03`), пока `donorHits * PRESENCE_PENALTY_STEP < DONOR_PRESENCE_PENALTY_CAP` (`0.35`), иначе остаток до `0.35` / `0`;
    - `bodyBonus` — `BODY_HIGH_BONUS` (`0.10`) при `bodySim >= BODY_HIGH_TAU`, иначе `0` (пишется и в `plannedBodyBonus`, и в `factMatches.bodyBonus`);
    - `plannedDelta = Math.min(1, round4(factsRatio + singleRunPresence + bodyBonus))`.
  - **Новых таблиц для стоимости не создаём** — остаётся `DepletionRun` (см. §5).

---

## 2. Очистка истёкших cooldown (`Chunk` + `ChunkDepletionLedger`)

1. В `clearExpiredCooldowns()` (`src/features/depletion/lib/persist-depletion.ts`) добавить 3-й запрос для боевой таблицы `Chunk`:
   ```sql
   UPDATE "Chunk"
   SET "cooldownUntil" = NULL
   WHERE "cooldownUntil" IS NOT NULL
     AND "cooldownUntil" <= NOW()
   ```
   (вместе с уже существующими обнулением `ChunkDepletionLedger.plannedCooldownUntil` и переводом протухших `pending` с `expiresAt <= NOW()` в `reverted`).
2. Подключить вызов `maybeClearExpiredCooldowns()` (троттлинг `60_000` мс) в точку входа сборки бандла (`retrieveBundle` в `src/features/retrieval/index.ts`, либо перед чтением в `pickAnchorByPillar` / `getPendingDepletionOverlay`) — ошибки логируются через `console.warn` и не роняют прогон.

---

## 3. Накопительная логика `factsUsed`, правило «два `partial` → `1.0`» и Фаза 2 (`commit` / `revert` / `recompute`)

### 3.1. Единый накопительный расчёт для `dev` и `cron` (read-only к `Chunk`)

1. В `loadBundleChunksFromDb()` (`src/features/depletion/index.ts`) добавить чтение поля `factsUsed` из `Chunk`.
2. В `src/features/depletion/lib/math.ts` добавить парсер `parseFactLevels(rawFactsUsed, factsLength)` строго под существующий контракт `Chunk.factsUsed` (`number[] | null` из `src/scripts/chunking/lib/types.ts:38` — фиксированный массив длины `facts.length` со значениями `0 | 0.5 | 1`, например `[1, 0.5, 0, 1, 0]`; `ChunkDepletionLedger.plannedFactsUsed` остаётся разреженным `Record<string, 0.5 | 1>` для дельты одного прогона).
3. На Шаге 4 (`scoreCoreFactCandidates`):
   - факты с **`existingLevels[i] >= 1.0`** (уже полностью выработанные прошлыми `committed`-прогонами `cron`) **пропускаются** — не считаются и не отправляются в LLM-чекер;
   - оставшиеся факты (`0` или `0.5`) оцениваются штатно.
4. Правило слияния уровней (при вычислении итогового баланса `Chunk`):
   $$\text{nextLevels}[i] = \min\big(1.0,\ \text{existingLevels}[i] + \text{newLevel}[i]\big)$$
   - `0 + 0.5 → 0.5` (`partial`, допускает ещё максимум 1 касание);
   - **`0.5 + 0.5 → 1.0`** (повторный `partial` сразу закрывает факт до `1.0`, дальше он не используется);
   - `0.5 + 1.0 → 1.0`, `0 + 1.0 → 1.0`.
5. Единая чистая функция расчёта баланса `computeChunkDepletionBalance({ factsCount, factsUsedLevels, anchorHits, donorHits, bodyBonusTotal })`:
   - `factsRatio = factsCount > 0 ? sum(factsUsedLevels) / factsCount : 0`;
   - `presencePenalty = anchorHits * PRESENCE_PENALTY_STEP + Math.min(DONOR_PRESENCE_PENALTY_CAP, donorHits * PRESENCE_PENALTY_STEP)` *(потолок `0.35` действует **строго только для `donor`-попаданий**; `anchor` начисляет `+0.03` каждый раз без потолка)*;
   - `depletion = Math.min(1.0, round4(factsRatio + presencePenalty + bodyBonusTotal))`.
   Эта же функция используется **и в `commitPendingDepletion`, и в `recomputeChunkDepletion`**, гарантируя отсутствие расхождений и двойного счёта.

### 3.2. Реальные операции Фазы 2 (строго только для `target = "cron"`)

Создать сервис в `src/features/depletion/lib/commit-depletion.ts` (потребители — будущие `Cron` и `EditorialWorkspace`, а сейчас — проверка через CLI):

1. **`commitPendingDepletion(winnerRunId: string, postId: string | null)`:**
   - В одной транзакции (`withDbRetry(() => prisma.$transaction(...))`):
     ```sql
     UPDATE "ChunkDepletionLedger"
     SET status = 'committed', "postId" = $postId, "resolvedAt" = NOW()
     WHERE "pipelineRunId" = $winnerRunId
       AND target = 'cron'
       AND status = 'pending'
     RETURNING ...
     ```
     Повторный вызов вернёт `0` строк — физическая защита от двойного списания.
   - Для каждого реально возвращённого `chunkId`:
     - **ядро (`case` / `knowledge`):** пересчитывает `factsUsed` (слияние `min(1.0, existing + new)`), увеличивает `bundleHits += 1` (если `plannedBundleHit`), `useCount += 1`, `lastUsedAt = NOW()`, пересчитывает `depletion` через `computeChunkDepletionBalance` (по фактам, `bundleHits` и `bodyBonusTotal` без двойного счёта), выставляет `cooldownUntil = NOW() + plannedCooldownDays` (только если `> 0` и дальше текущего `cooldownUntil`);
     - **специи (`fact` / `swipe`):** `useCount += 1`, `lastUsedAt = NOW()`, `cooldownUntil = NOW() + SPICE_COOLDOWN_DAYS` (`4` дн.; `depletion` не меняется).
2. **`revertPendingDepletion(pipelineRunIds: string[], opts?: { softCooldownAnchors?: boolean })`:**
   - Для 2-го/3-го места и `Reject All` (и при падении прогона в `Cron`): переводит `pending → reverted` (`resolvedAt = NOW()`) без изменения `Chunk.depletion`.
   - При `softCooldownAnchors: true` (сценарий `Reject All`) сохраняет/обновляет отметку `soft-cooldown` **только на роль якоря** для `getPendingDepletionOverlay`.
3. **`recomputeChunkDepletion(chunkIds: string[])` (откат при удалении `Post`/`PipelineRun`):**
   - При удалении `Post`/`PipelineRun`, по которому был `commit`, соответствующие `committed`-строки в `ChunkDepletionLedger` переводятся в `reverted`, затем по оставшимся `committed`-строкам чанка пересчитываются `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion` и `cooldownUntil` строго через `computeChunkDepletionBalance`.
   - FK на `ChunkDepletionLedger.{pipelineRunId, postId}` уже имеют `onDelete: SetNull`.
4. **`reconcileChunkDepletion()`:** служебная сверка баланса таблицы `Chunk` против агрегатов `committed`-строк `ChunkDepletionLedger` (возвращает список расхождений, поддерживает `--fix`).
5. **CLI-скрипт (`src/features/depletion/scripts/manage-depletion.ts` + npm-скрипты):** ручной запуск `commit`, `revert`, `recompute`, `reconcile` для проверки на тестовых `cron`-прогонах до реализации самого `Cron`.
6. **Очистка тестовых `dev`-данных перед боевым `Cron`:** перед включением недельного крона выполнить разовую очистку `WHERE target = 'dev'` (если потребуется).

---

## 4. Чтение кэша `depletionOverlay` (под будущий `Cron` и тесты)

`retrieval` по-прежнему **не импортирует `ChunkDepletionLedger`** — связка идёт через чистый объект `DepletionOverlay`:

1. **`getPendingDepletionOverlay({ target = "cron", excludeReviewSetId?, excludePipelineRunId?, divisor = 3 })`** (`src/features/depletion/lib/overlay.ts`):
   - вызывает `maybeClearExpiredCooldowns()`;
   - одним лёгким `SELECT` читает `ChunkDepletionLedger`:
     ```sql
     WHERE status = 'pending'
       AND target = $target
       AND "expiresAt" > NOW()
       AND "reviewSetId" IS DISTINCT FROM $excludeReviewSetId
       AND "pipelineRunId" IS DISTINCT FROM $excludePipelineRunId
     ```
     *(строго `IS DISTINCT FROM`, так как `!=` при `NULL` даёт `false`)*;
   - возвращает `DepletionOverlay`:
     - `lockedAnchorIds: Set<string>` — pending-якоря чужих сетов;
     - `softCooldownAnchorIds: Set<string>` — якоря под `soft-cooldown` (запрет только как якоря);
     - `cooldownCoreIds: Set<string>` — ядро с `plannedCooldownUntil > NOW()`;
     - `cooldownSpiceIds: Set<string>` — специи `fact`/`swipe` с `plannedCooldownUntil > NOW()`;
     - `donorPenalty: Map<string, number>` — `SUM(plannedDelta) / divisor` (`3.0` для сетов ×3 в `cron`).
2. **Встройка в `retrieval`, `pickAnchorByPillar` и `PipelineDeps`:**
   - `pickAnchorByPillar`: опциональный `depletionOverlay`, исключение `lockedAnchorIds ∪ softCooldownAnchorIds ∪ cooldownCoreIds` (`AND id != ALL($excludeIds::text[])`), отсечка `effectiveDepletion > DEPLETION_TAU`, взвешивание `(1 - effectiveDepletion)^α`.
   - `recallCore`: `AND id != ALL($cooldownCoreIds::text[])` в SQL `WHERE`, а в JS **до `slice(0, CORE_TOP_K)`** считать `effectiveDepletion = Math.min(1, chunk.depletion + (donorPenalty.get(chunk.id) ?? 0))`, отсекать `> DEPLETION_TAU` и пересчитывать `fresh()`.
   - `selectFact` / `selectSwipe`: `AND id != ALL($cooldownSpiceIds::text[])` в SQL `WHERE`.
   - `PipelineDeps` (`src/features/pipeline/types.ts`): опциональный `depletionOverlay?: DepletionOverlay` (прокидывается в `pickAnchor` и `retrieveBundle`; в обычном `/dev` по умолчанию `undefined`).

---

## 5. Встройка расходов и UI: `PipelineRun`, `/dev` и `/studio/stats` (без новых таблиц)

Используется ровно тот же паттерн, что и для `ValidationRun`: `DepletionRun` остаётся автономной таблицей, но на чтении её `costs` и детали приклеиваются к `PipelineRun`.

### 5.1. Общий контракт стоимости (`src/shared/lib/costs.ts`)
- Расширить `MERGED_COST_STEPS` ключом `"depletion"` и добавить хелпер (либо расширить `mergePipelineAndValidationCosts(pipelineCosts, validationCosts, depletionCosts)`), чтобы `depletion` суммировался в общую стоимость прогона **на чтении** без дублирования в `PipelineRun.costs`.

### 5.2. API и Dev Workbench (`/dev`)
- **`src/app/api/pipeline/run/route.ts` (`GET ?id=`):** рядом с `validationRun.findFirst` добавить `depletionRun.findFirst({ where: { pipelineRunId: id }, orderBy: { createdAt: "desc" }, select: { costs: true } })` и включить в `costs` ответа (и отдельным полем `depletionCosts`).
- **`src/features/pipeline-run/server/run-from-db.ts`:** подгружать последний `DepletionRun` + его строки `ChunkDepletionLedger` (`depletion`) в `RunFromDbPayload`.
- **SSE (`src/features/pipeline/events.ts` + `src/features/pipeline/index.ts`):** добавить лёгкое событие `DepletionEvent` (`type: "depletion"`, `runId`, `depletionRunId`, `status`, `entriesCount`, `error`) **без `cost`** (по существующему контракту SSE); после события клиент вызывает `GET`, как для `validation`.
- **UI (`src/features/pipeline-run/`):**
  - добавить `"depletion"` в `StepId`, `STEP_ORDER`, `STEP_LABELS` (`config/index.ts`, `model/types.ts`);
  - создать `ui/blocks/DepletionBlock.tsx` по образцу `PunctuationBlock.tsx`: статус, `postFacts`, таблица чанков ядра (`role`, `bodySim`, `avgFactSim`, `bodyBonus`, `plannedDelta`, вердикты фактов `none/partial/full`, `cooldownTier/Days`), список специй с cooldown и стоимость `DepletionRun.costs`;
  - подключить в `RunCard.tsx` и `model/from-db.ts`.

### 5.3. User Studio — Статистика (`/studio/stats`)
- **`src/features/statistics/server/sync.ts` и `lib/rollup-builder.ts`:**
  - по аналогии с `validations` подгружать последний `DepletionRun` (`orderBy: { createdAt: "desc" }, take: 1, select: { costs: true, stepErrors: true, durationMs: true, status: true }`) и включать его расходы в общую стоимость прогона (`totalCost`, `goodCost`, `wastedCost`) и отдельный шаг `"depletion"` (с инкрементом `ROLLUP_SCHEMA_VERSION`).
- **`src/features/statistics/config/statistics.config.ts`:** заменить `FRESH_DEPLETION_THRESHOLD = 0.7` импортом `DEPLETION_TAU` из `src/features/retrieval/config/retrieval.config.ts`.
- **`src/features/statistics/server/snapshots.ts` (`buildInventorySnapshot`) и `InventorySection.tsx`:**
  - в `availableRows` добавить фильтр `OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }]` (для `case`/`knowledge`/`fact`/`swipe`);
  - скрыть `avgDepletion` у неизнашиваемых типов (`fact`/`swipe`/`best`/`audience`);
  - добавить счётчик чанков на активном `cooldown` (и опциональный inline-расчёт запаса недели на 7 постов по 4 пилларам, так как `capacity.ts` удалён).
- **`src/features/studio/model/stats.types.ts`:** обновить нумерацию этапов в `RESERVED_LEARNING_SLOTS` под `LearningPlan.md` (`Depletion` 3, `Cron` 4, `EditorialWorkspace` 5, `SelfLearningEngine` 6).

---

## 6. Перевод промптов в БД (`ValidationFiles` / `PromptRevision`) и верификация

1. **Сид промптов и переключение загрузчика:**
   - после правок по итогам калибровки промптов (`docs/Info_ForGeneration/validation/depletion/Depletion_Post_Facts_Prompt.md` и `Depletion_Fact_Checker_Prompt.md`) запустить `src/features/validation/scripts/seed-validation-files.ts`, чтобы завести оба файла в `ValidationFiles` и `PromptRevision` (они уже зарегистрированы в `VALIDATION_ENTRIES` в `src/features/prompts/config/prompt-files.config.ts`);
   - переключить `src/features/depletion/lib/prompts.ts` с чтения с диска на чтение из БД через `getValidationFilesMap()` (`src/shared/lib/prompt-cache.ts`).
2. **Проверки при реализации:**
   - ручная миграция колонки `plannedBodyBonus` по `docs/DB_MIGRATIONS.md`, `prisma validate`, `prisma generate`;
   - unit-тесты на: `parseFactLevels` (`number[] | null`), правило `0.5 + 0.5 → 1.0`, отсутствие двойного счёта `presencePenalty` (потолок `0.35` строго на `donorHits`), `computeChunkDepletionBalance`, `commit` / `revert` / `recompute` / `reconcile`, `getPendingDepletionOverlay` (`IS DISTINCT FROM` для `NULL`, `donorPenalty`), `effectiveDepletion` до `CORE_TOP_K`, мердж `depletion` в `costs` и роллапы статистики;
   - `npm run typecheck`, `npm run test:retrieval`, `npm run test:pipeline`, `npm run test:statistics`.
