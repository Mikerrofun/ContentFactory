> **Статус: РЕАЛИЗОВАНО 30.12.2026 (Этапы 1–7 выполнены; заметка-мост для Этапа 4 — [CronDepletionConnect.md](../../04-Cron/CronDepletionConnect.md)).**
> **База (не переделываем):** [DepletionFeature.md](../feature/DepletionFeature.md) · [DepletionCalibrationAuditV2.md](../audit/DepletionCalibrationAuditV2.md) · [DepletionPlanV2.md](./DepletionPlanV2.md).
> **Цель:** довести `Depletion` до 100% готовности **одним заходом до старта Этапа 4 (`Cron`)** — чтобы `Cron` и `EditorialWorkspace` просто подключались к готовым функциям, оверлею, учёту расходов и UI.
> **Главный принцип `dev` vs `cron`:** расчёт `Depletion` **одинаковый** для обоих режимов (оба видят реальное накопленное состояние `Chunk` — `factsUsed`, `bundleHits`, `depletion`, `cooldownUntil` — после прошлых `cron`-прогонов). Разница ровно одна: **`dev` никогда не применяет изменения к `Chunk` и не попадает в `cron`-оверлей**, а **`cron`** сначала держит все 3 варианта сета в кэше `pending` до выбора копирайтера и затем применяет к `Chunk` **только 1-е место** (`committed`).

---

# `DepletionAfterPlan`: единый пошаговый план доведения `Depletion` (после V2)

## 0. Что уже сделано и зафиксировано (не трогать и не перекалибровывать)

- **Калибровка V2 завершена** ([DepletionCalibrationAuditV2.md](../audit/DepletionCalibrationAuditV2.md), `profile: base`, 8 постов / 225 пар): `100%` Recall, `100%` Strict Precision / `96.9%` Clean Precision, `0` ложных cooldown на донорах, `0` ложных `bodyBonus`, `0` прод-ретраев (`wastedCost = $0`), `~$0.001719`/пост.
- **Утверждённые прод-параметры в `src/features/depletion/config/depletion.config.ts` (оставляем как есть):**
  - `W_FACT = 0.75`, `W_BODY = 0.25`;
  - `DEPLETION_PREFILTER_TAU = 0.50`, `MAX_CHECKER_CANDIDATES = 25`;
  - `BODY_HIGH_TAU_BY_TYPE = { knowledge: 0.78, case: 0.84 }` (`getBodyHighTau(type)`), `BODY_HIGH_BONUS = 0.10`;
  - `COOLDOWN_TIER_DAYS`: `none = 0`, `soft = 4`, `medium = 7`, `high = 12`;
  - `COOLDOWN_TIERS`: `high >= 0.50 (12d)`, `medium >= 0.30 (7d)`, `soft >= 0.18 (4d)`, `none (0d)`;
  - специи `fact`/`swipe`: `SPICE_COOLDOWN_TIER = "soft"`, `SPICE_COOLDOWN_DAYS = 4` дн.;
  - `PENDING_LEASE_DAYS = 21`, `EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS = 60_000`.
- **Профили моделей (`src/config/model-profiles.ts`):** `depletion_facts` подключён во все 3 профиля (`base`, `gemini`, `claudehub`).
- **Утверждённый контракт `check-facts.ts` и `extract-post-facts.ts`:** `sources[]` (`S1..Sk`, локальные сквозные `P1..Pn`), `entityPassport` для `case` из `buildCaseEntityPassport()`, Post-LLM Guard, retry `assistant + user` (сброс на `baseMessages` после throw).
- **Промпты готовы и уже зарегистрированы в `VALIDATION_ENTRIES` (`src/features/prompts/config/prompt-files.config.ts`):** `Depletion_Post_Facts_Prompt` и `Depletion_Fact_Checker_Prompt`.
- **Постоянные unit-тесты V2 уже есть:** `src/features/depletion/__tests__/math.test.ts` и `steps.test.ts` (`npm run test:depletion`). Новые объёмные тестовые сьюты не пишем — ниже только минимальная проверка критичной новой математики и существующих прогонов.

---

## Этап 1. Уборка временной калибровки (`tests/depletion/`)

1. Выполнить `rm -rf tests/depletion` (сырые дампы, `run-calibration.ts` и `lib/` больше не нужны; выводы зафиксированы в [DepletionCalibrationAuditV1.md](../audit/DepletionCalibrationAuditV1.md) и [DepletionCalibrationAuditV2.md](../audit/DepletionCalibrationAuditV2.md)).
2. Проверить, что в `package.json`, `tsconfig.json` и `src/` нет ссылок на `tests/depletion`.

---

## Этап 2. Перевод промптов в `ValidationFiles` / `PromptRevision` и переключение `prompts.ts`

1. **Сид в БД (только 2 новых файла, без перезаписи остальных):**
   ```bash
   npx tsx src/features/validation/scripts/seed-validation-files.ts \
     --only=Depletion_Post_Facts_Prompt,Depletion_Fact_Checker_Prompt \
     --comment="Depletion V2 calibrated prompts"
   ```
   Повторный запуск должен вывести `skip unchanged`.
2. **Переключение `src/features/depletion/lib/prompts.ts`:**
   - убрать `readFile` с диска и читать через `getValidationFilesMap()` из `@/shared/lib/prompt-cache` (внутри `runPipeline` работает `AsyncLocalStorage`-кэш без лишних SQL-запросов; вне контекста в CLI `npm run depletion:run` выполнится один `findMany`).
   - добавить `DEPLETION_PROMPT_NAMES = { postFacts: "Depletion_Post_Facts_Prompt", factChecker: "Depletion_Fact_Checker_Prompt" } as const` в `depletion.config.ts`.
   - если запись отсутствует или пустая — `throw new Error(...)` (без тихого fallback на диск).
   - в `src/features/prompts/config/prompt-files.config.ts` обновить устаревший комментарий у `VALIDATION_ENTRIES` (строка 42).
3. **Автоэффект в `src/shared/lib/prompt-cache.ts` (код менять не нужно):** `warmupPromptCacheAndSnapshot()` уже читает всю таблицу `ValidationFiles`, поэтому оба промпта автоматически попадут в `PipelineRun.promptSnapshot.validation` и `promptConfigHash`.

---

## Этап 3. Миграция `plannedBodyBonus` и фикс двойного счёта `presencePenalty` в `math.ts`

### Архитектурная модель: «баланс (`Chunk`) vs выписка (`ChunkDepletionLedger`)»
- **`Chunk`** — итоговый баланс чанка (1 строка на чанк: `depletion`, `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `cooldownUntil`).
- **`ChunkDepletionLedger`** — журнал-выписка по операциям (много строк: **1 строка = 1 участие конкретного `chunkId` в конкретном `pipelineRunId`**). Каждая строка несёт чистый вклад *только своего прогона*: `plannedFactsUsed` (`Record<string, 0.5 | 1>`), `plannedBundleHit` (`Boolean`), `plannedBodyBonus` (`Float`), `role` (`anchor | donor | spice`) и `status` (`pending | committed | reverted`).
- Баланс `Chunk` всегда вычисляется **строго из строк `ChunkDepletionLedger` со `status = 'committed'` для этого `chunkId`** (строки `pending` и `reverted` в `Chunk` никогда не попадают).

1. **Ручная миграция по `docs/DB_MIGRATIONS.md` (1 скалярная колонка в `ChunkDepletionLedger`):**
   ```sql
   ALTER TABLE "ChunkDepletionLedger"
   ADD COLUMN "plannedBodyBonus" DOUBLE PRECISION NOT NULL DEFAULT 0;
   ```
   Добавить `plannedBodyBonus Float @default(0)` в `prisma/schema.prisma`, выполнить `prisma validate` и `prisma generate`.
   - **Зачем нужна колонка `plannedBodyBonus` (хотя `BODY_HIGH_BONUS` есть в конфиге и `factMatches.bodyBonus` есть в JSON):**
     - колонка добавляется **в `ChunkDepletionLedger` (не в `Chunk`)** и привязана к чанку через `chunkId` этой строки;
     - конфиг хранит *текущее правило* (`knowledge >= 0.78` / `case >= 0.84` → `+0.10`), а `plannedBodyBonus` фиксирует *исторический факт* — сколько реально начислили за тело в этом конкретном прогоне (`0` или `0.10`);
     - в `commitPendingDepletion`, `recomputeChunkDepletion` и `reconcileChunkDepletion` сумма бонусов чанка считается простым `SUM("plannedBodyBonus") WHERE "chunkId" = $1 AND status = 'committed'` без парсинга тяжёлого JSON `factMatches` и без поломки старой истории при будущей смене `BODY_HIGH_BONUS` в конфиге.
   - Отдельную колонку `plannedPresencePenalty` не заводим — вклад за присутствие однозначно восстанавливается из `committed`-строк по полям `role` и `plannedBundleHit`.
2. **Обновить `ChunkDepletionPlan` (`types/depletion.types.ts`) и `saveDepletionSuccess` (`lib/persist-depletion.ts`):**
   - добавить `plannedBodyBonus: number` (для специй `0`, для ядра = `bodyBonus` из `buildCoreDepletionPlan`, дублируется в `factMatches.bodyBonus` для UI-диагностики).
3. **Исправить расчёт `plannedDelta` в `src/features/depletion/lib/math.ts` (чистый вклад одного прогона, без двойного счёта):**
   - **В чём был баг:** `presencePenalty = Math.min(0.35, (chunk.bundleHits + 1) * 0.03)` включал в дельту текущего прогона все прошлые `bundleHits`. На Прогоне 1 донор с 5 фактами получал `0.20 + 0.03 = 0.23`, а на Прогоне 2 — `0.20 + 0.06 = 0.26` (старые `0.03` считались повторно; при сложении `0.23 + 0.26 = 0.49` вместо честных `0.46`).
   - **Фикс:** `plannedDelta` считается строго как **чистый вклад одного прогона**:
     - `factsRatio` — только по фактам этого прогона (с пропуском `existingLevels[i] >= 1.0`, см. Этап 4);
     - `singleRunPresence`: для `anchor` → `PRESENCE_PENALTY_STEP` (`0.03`, без потолка); для `donor` → остаток до потолка `Math.max(0, Math.min(PRESENCE_PENALTY_STEP, DONOR_PRESENCE_PENALTY_CAP - donorHits * PRESENCE_PENALTY_STEP))` *(потолок `0.35` действует **строго только для `donor`-попаданий**, `anchor` начисляет `+0.03` каждый раз без потолка)*;
     - `bodyBonus = bodySim !== null && bodySim >= getBodyHighTau(chunk.type) ? BODY_HIGH_BONUS : 0` (пишется и в `plannedBodyBonus`, и в `factMatches.bodyBonus`);
     - `plannedDelta = Math.min(1, round4(factsRatio + singleRunPresence + bodyBonus))`.

---

## Этап 4. Накопительный `Chunk.factsUsed` (`0.5 + 0.5 → 1.0`), `commit` / `revert` / `recompute` / `reconcile` и CLI

### 4.1. Накопительный учёт фактов (read-only для `dev` и `cron`)
1. В `loadBundleChunksFromDb()` (`src/features/depletion/index.ts`) добавить чтение поля `factsUsed` из `Chunk` (и опционально `donorHits` / `anchorHits` либо передавать `bundleHits` — см. ниже).
2. В `src/features/depletion/lib/math.ts` добавить:
   - `parseFactLevels(rawFactsUsed, factsLength)` строго под существующий контракт `Chunk.factsUsed` (`number[] | null` из `src/scripts/chunking/lib/types.ts:38`, фиксированный массив длины `facts.length` со значениями `0 | 0.5 | 1`, например `[1, 0.5, 0, 1, 0]`; `ChunkDepletionLedger.plannedFactsUsed` остаётся разреженным `Record<string, 0.5 | 1>` для дельты одного прогона);
   - слияние уровней `mergeFactLevels(existing, plannedFactsUsed, factsLength)`:
     $$\text{nextLevels}[i] = \min\big(1.0,\ \text{existingLevels}[i] + \text{newLevel}[i]\big)$$
     - `0 + 0.5 → 0.5`;
     - **`0.5 + 0.5 → 1.0`** (повторный `partial` сразу закрывает факт до `1.0`, дальше он не используется);
     - `0.5 + 1.0 → 1.0`, `0 + 1.0 → 1.0`.
   - единую чистую функцию баланса `computeChunkDepletionBalance({ factsCount, factsUsedLevels, anchorHits, donorHits, bodyBonusTotal })`:
     - `factsRatio = factsCount > 0 ? sum(factsUsedLevels) / factsCount : 0`;
     - `presencePenalty = anchorHits * PRESENCE_PENALTY_STEP + Math.min(DONOR_PRESENCE_PENALTY_CAP, donorHits * PRESENCE_PENALTY_STEP)`;
     - `depletion = Math.min(1.0, round4(factsRatio + presencePenalty + bodyBonusTotal))`.
3. На Шаге 4 (`scoreCoreFactCandidates`):
   - факты с **`existingLevels[i] >= 1.0`** пропускаются — не считаются и не отправляются в LLM-чекер.
4. Для `singleRunPresence` донора в `buildCoreDepletionPlan`: если нужно точно знать накопленные `donorHits` (без `anchorHits`), читаем их одним `GROUP BY "chunkId"` по `committed`-строкам `ChunkDepletionLedger` (`WHERE status = 'committed' AND role = 'donor' AND "plannedBundleHit" = true AND "chunkId" = ANY(...)`).

### 4.2. Операции Фазы 2 (`src/features/depletion/lib/commit-depletion.ts`, строго только `target = "cron"`)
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
     - **ядро (`case` / `knowledge`):** пересчитывает `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion` строго по `committed`-истории через `computeChunkDepletionBalance` (100% консистентно с `recomputeChunkDepletion`, ноль риска двойного счёта); выставляет `cooldownUntil = GREATEST(COALESCE("cooldownUntil", NOW()), NOW() + plannedCooldownDays)` (только если `plannedCooldownDays > 0`).
     - **специи (`fact` / `swipe`):** `useCount += 1`, `lastUsedAt = NOW()`, `cooldownUntil = GREATEST(COALESCE("cooldownUntil", NOW()), NOW() + SPICE_COOLDOWN_DAYS)` (`4` дн.; `depletion` не меняется).
2. **`revertPendingDepletion(pipelineRunIds: string[], opts?: { softCooldownAnchors?: boolean })`:**
   - **Штатный путь (`pending → reverted`):** для 2-го/3-го места, `Reject All`, сбоев в `Cron` и истёкшего lease. Так как эти прогоны никогда не применялись к `Chunk`, таблица `Chunk` **не трогается** и `recomputeChunkDepletion` **не вызывается**.
   - При `softCooldownAnchors: true` (сценарий `Reject All`) фиксирует `soft-cooldown` **только на роль якоря** (`plannedCooldownTier = 'soft'`, `plannedCooldownUntil = NOW() + 4d`), чтобы `getPendingDepletionOverlay` обходил его как якорь, но пускал как донора.
3. **`recomputeChunkDepletion(chunkIds: string[], opts?: { revertByPipelineRunId?: string; revertByPostId?: string })`:**
   - **Редкий путь отката (`committed → reverted`):** вызывается **только** если удаляют уже ранее утверждённый `Post` (или вручную закоммиченный `cron`-прогон), по которому ресурс уже был списан с `Chunk`.
   - Сначала переводит связанные `committed`-строки в `reverted`, затем по оставшимся `committed`-строкам каждого затронутого `chunkId` полностью пересчитывает `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion` и `cooldownUntil` через `computeChunkDepletionBalance`.
   - *Контрольный пример инварианта* (чанк `KNOW-0005`, 5 фактов, 3 строки в выписке):
     - `L1` (`committed`, `donor`): `plannedFactsUsed = {"0": 0.5}`, `plannedBodyBonus = 0.10`;
     - `L2` (`reverted`, `donor`, 2-е место): игнорируется;
     - `L3` (`committed`, `donor`): `plannedFactsUsed = {"0": 0.5, "2": 1}`, `plannedBodyBonus = 0.00`;
     - баланс по `L1 + L3`: `factsUsed = [1, 0, 1, 0, 0]` (`0.40`) + `presencePenalty = 2 × 0.03` (`0.06`) + `bodyBonusTotal = 0.10` → **`depletion = 0.56`**;
     - после удаления поста `L1` (`L1: committed → reverted`): пересчёт по оставшейся `L3` автоматически возвращает `factsUsed = [0.5, 0, 1, 0, 0]` (`0.30`) + `0.03` + `0.00` → **`depletion = 0.33`**.
   - FK на `ChunkDepletionLedger.{pipelineRunId, postId}` уже имеют `onDelete: SetNull`.
4. **`reconcileChunkDepletion(opts?: { fix?: boolean })`:**
   - Сверяет баланс таблицы `Chunk` против агрегатов `committed`-строк `ChunkDepletionLedger`, возвращает список расхождений (при `fix: true` пересчитывает через `recomputeChunkDepletion`).
5. **CLI (`src/features/depletion/scripts/manage-depletion.ts` + npm-скрипт в `package.json`):** ручной вызов `commit`, `revert`, `recompute`, `reconcile` для проверки и эксплуатации.
6. Экспортировать функции из `src/features/depletion/index.ts`.

---

## Этап 5. Очистка cooldown, `depletionOverlay` и `checkWeeklyAnchorCapacity` (под `Cron`)

1. **Очистка истёкших cooldown (`src/features/depletion/lib/persist-depletion.ts`):**
   - В `clearExpiredCooldowns()` добавить 3-й запрос для боевой таблицы `Chunk`:
     ```sql
     UPDATE "Chunk"
     SET "cooldownUntil" = NULL
     WHERE "cooldownUntil" IS NOT NULL
       AND "cooldownUntil" <= NOW()
     ```
     (вместе с уже существующими обнулением `ChunkDepletionLedger.plannedCooldownUntil` и переводом `expiresAt <= NOW()` в `reverted`).
   - Возвращать `{ clearedCooldowns, expiredPending, clearedChunkCooldowns }`.
   - Вызывать `maybeClearExpiredCooldowns()` (троттлинг `60_000` мс) в `getPendingDepletionOverlay()` и в `executePipeline()` (до `pickAnchor`/`retrieve`, только когда `!deps.createRun`, чтобы unit-тесты не ходили в БД). *Не импортировать `@/features/depletion` внутрь `src/features/retrieval/`.*
2. **Чистый контракт `DepletionOverlay` (без импортов БД/Prisma):**
   - Создать `src/shared/types/depletion-overlay.ts` (либо экспортировать из `retrieval.types.ts` и реэкспортировать из `depletion`):
     ```ts
     export interface DepletionOverlay {
       lockedAnchorIds: Set<string>;
       softCooldownAnchorIds: Set<string>;
       cooldownCoreIds: Set<string>;
       cooldownSpiceIds: Set<string>;
       donorPenalty: Map<string, number>;
     }
     ```
3. **Сборщик `src/features/depletion/lib/overlay.ts`:**
   - `getPendingDepletionOverlay({ target = "cron", excludeReviewSetId?, excludePipelineRunId?, divisor = 3 })`:
     - вызывает `await maybeClearExpiredCooldowns()`;
     - **один** лёгкий SQL-запрос (использует partial index `ChunkDepletionLedger_pending_target_chunk_review_idx`):
       ```sql
       SELECT
         "chunkId",
         role::text AS role,
         "plannedDelta",
         "plannedCooldownTier"::text AS "plannedCooldownTier",
         "plannedCooldownUntil"
       FROM "ChunkDepletionLedger"
       WHERE status = 'pending'
         AND target = ${target}::"DepletionTarget"
         AND "expiresAt" > NOW()
         AND "reviewSetId" IS DISTINCT FROM ${excludeReviewSetId ?? null}
         AND "pipelineRunId" IS DISTINCT FROM ${excludePipelineRunId ?? null}
       ```
       *(строго `IS DISTINCT FROM`, так как `!=` при `NULL` даёт `false`)*;
     - чистая агрегация `buildDepletionOverlayFromRows(rows, now, divisor)`:
       - `anchor` → `lockedAnchorIds` (+ `softCooldownAnchorIds` при `soft`, `cooldownCoreIds` при `medium`/`high` с `plannedCooldownUntil > now`);
       - `donor` → `SUM(plannedDelta) / divisor` в `donorPenalty` (+ `cooldownCoreIds` при `plannedCooldownUntil > now`);
       - `spice` → `cooldownSpiceIds` при `plannedCooldownUntil > now`.
     - `dev`-строки никогда не попадают в `target = "cron"`.
4. **Встройка `depletionOverlay` в `retrieval`, `pickAnchorByPillar` и `PipelineDeps`:**
   - **`src/features/generation/BodyGeneration/lib/pick-anchor.ts`:** `pickAnchorByPillar(pillar, alpha = FRESH_ALPHA, depletionOverlay?)`, `excludeIds = lockedAnchorIds ∪ softCooldownAnchorIds ∪ cooldownCoreIds` (`excludeIds.length > 0 ? Prisma.sql\`AND id != ALL(${excludeIds}::text[])\` : Prisma.empty`), фильтр `effectiveDepletion <= DEPLETION_TAU`, взвешивание `(1 - effectiveDepletion)^α`, при 0 → `NoAvailableAnchorError(pillar)`.
   - **`src/features/retrieval/steps/recall/recall.ts`:** `recallCore(profile, opts?: { depletionOverlay?: DepletionOverlay })`, условный SQL `AND id != ALL(${cooldownCoreIds}::text[])`, в JS **до `scored.sort(...)` и `slice(0, CORE_TOP_K)`** считать `effectiveDepletion = Math.min(1, chunk.depletion + (donorPenalty.get(chunk.id) ?? 0))`, отсекать `> DEPLETION_TAU` и передавать `{ ...chunk, depletion: effectiveDepletion }` в `fresh(...)`.
   - **`src/features/retrieval/steps/spices/{fact,swipe,spices}.ts`:** проброс `excludeIds = [...cooldownSpiceIds]` в условный SQL `AND id != ALL(...)` (`selectBest` и `selectAudience` не меняются).
   - **`src/features/retrieval/types/retrieval.types.ts` и `index.ts`:** `depletionOverlay?: DepletionOverlay` в `BundleInput`, проброс в `recallCore` и `collectSpices`.
   - **`src/features/pipeline/types.ts` и `index.ts`:** `depletionOverlay?: DepletionOverlay` в `PipelineDeps`, проброс в `pickAnchor` и `retrieve` (в обычном `/dev` по умолчанию `undefined`).
5. **Восстановление `checkWeeklyAnchorCapacity` (`src/features/depletion/lib/capacity.ts`):**
   - `WEEKLY_PILLARS = ["PROOF", "METHOD", "TRUST", "HUMAN"] as const`, `WEEKLY_REPEATS_NEEDED = 3` (`4 разных пиллара + 3 повтора = 7 постов`).
   - Чистая `evaluateWeeklyAnchorCapacity(byPillar)` + DB-обёртка `checkWeeklyAnchorCapacity(overlay?)` по `Chunk` (`case`/`knowledge`, `depletion <= DEPLETION_TAU`, без активного `cooldownUntil` и с учётом `overlay`).

---

## Этап 6. Встройка расходов и UI: `PipelineRun`, `/dev` и `/studio/stats` (без новых таблиц)

Повторяем существующий паттерн `ValidationRun`: `DepletionRun` остаётся автономной таблицей, на чтении её `costs` и детали приклеиваются к `PipelineRun`.

### 6.1. Общий контракт стоимости (`src/shared/lib/costs.ts`)
- Расширить `MERGED_COST_STEPS` ключом `"depletion"`.
- Расширить `mergePipelineAndValidationCosts(pipelineCosts, validationCosts?, depletionCosts?)` (либо добавить тонкую обёртку), чтобы `depletion` суммировался в общую стоимость прогона **на чтении** без дублирования в `PipelineRun.costs`.

### 6.2. API и Dev Workbench (`/dev`)
- **`src/app/api/pipeline/run/route.ts` (`GET ?id=`):** рядом с `validationRun.findFirst` добавить `depletionRun.findFirst({ where: { pipelineRunId: id }, orderBy: { createdAt: "desc" }, select: { costs: true } })`, включить в `costs` ответа и вернуть отдельным полем `depletionCosts`.
- **`src/features/pipeline-run/server/run-from-db.ts`:** подгружать последний `DepletionRun` + его строки `ChunkDepletionLedger` в `RunFromDbPayload`.
- **SSE (`src/features/pipeline/events.ts` + `src/features/pipeline/index.ts`):** добавить лёгкое событие `DepletionEvent` (`type: "depletion"`, `runId`, `depletionRunId`, `status`, `entriesCount`, `error`) **без `cost`** (по контракту SSE); детали и цены дочитываются `GET`-ом, как для `validation`.
- **UI (`src/features/pipeline-run/`):**
  - добавить `"depletion"` в `StepId`, `STEP_ORDER`, `STEP_LABELS` (`config/index.ts`, `model/types.ts`);
  - создать `ui/blocks/DepletionBlock.tsx` (по образцу `PunctuationBlock.tsx`): статус, `postFacts`, таблица чанков ядра (`role`, `bodySim`, `avgFactSim`, `bodyBonus`, `plannedDelta`, вердикты `none/partial/full`, `cooldownTier/Days`), специи с cooldown и `DepletionRun.costs`;
  - подключить в `RunCard.tsx` и `model/from-db.ts`.

### 6.3. User Studio — Статистика (`/studio/stats`)
- **`src/features/statistics/server/sync.ts` и `lib/rollup-builder.ts`:**
  - по аналогии с `validations` подгружать последний `DepletionRun` (`orderBy: { createdAt: "desc" }, take: 1, select: { costs: true, stepErrors: true, durationMs: true, status: true }`) и включать его в `totalCost` / `goodCost` / `wastedCost` и шаг `"depletion"` (с инкрементом `ROLLUP_SCHEMA_VERSION`).
- **`src/features/statistics/config/statistics.config.ts`:** заменить `FRESH_DEPLETION_THRESHOLD = 0.7` импортом `DEPLETION_TAU` из `src/features/retrieval/config/retrieval.config.ts`.
- **`src/features/statistics/server/snapshots.ts` (`buildInventorySnapshot`) и `InventorySection.tsx`:**
  - в `availableRows` добавить фильтр `OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }]` (для `case`/`knowledge`/`fact`/`swipe`);
  - скрыть `avgDepletion` у неизнашиваемых типов (`fact`/`swipe`/`best`/`audience`);
  - добавить счётчик чанков на активном `cooldown` и сигнал `checkWeeklyAnchorCapacity()`.
- **`src/features/studio/model/stats.types.ts`:** обновить нумерацию этапов в `RESERVED_LEARNING_SLOTS` под `LearningPlan.md` (`Depletion` 3, `Cron` 4, `EditorialWorkspace` 5, `SelfLearningEngine` 6).

---

## Этап 7. Заметка-мост для Этапа 4 (`CronDepletionConnect.md`)

Создать `docs/System/Learning/plan/04-Cron/CronDepletionConnect.md` и внести её в `docs/PROJECT_MAP.md` (актуализируя счётчики). Заметка фиксирует всё, что уже готово после `DepletionAfterPlan` и напрямую подключается в `Cron` (Этап 4) и `EditorialWorkspace` (Этап 5):
- готовые функции `src/features/depletion/`: `getPendingDepletionOverlay`, `commitPendingDepletion`, `revertPendingDepletion`, `recomputeChunkDepletion`, `reconcileChunkDepletion`, `maybeClearExpiredCooldowns`, `checkWeeklyAnchorCapacity`;
- контракт `DepletionOverlay` и проброс в `PipelineDeps.depletionOverlay` / `pickAnchorByPillar` / `retrieveBundle` (`recallCore`, `selectFact`, `selectSwipe`);
- инварианты вызова: `target = "cron"`, `divisor = 3`, `IS DISTINCT FROM` для `NULL`, `softCooldownAnchorIds` после `Reject All` (запрет только как якоря), строгая изоляция `dev`-строк;
- точка вызова `commitPendingDepletion(winnerRunId, postId)` (только 1-е место) vs `revertPendingDepletion([run2, run3])` и откат `recomputeChunkDepletion` при удалении `Post`/`PipelineRun`;
- расходы и UI: `DepletionRun.costs` в `MERGED_COST_STEPS` (`"depletion"`), `DepletionEvent` без `cost`, `DepletionBlock` в `/dev`, учёт в `/studio/stats`;
- CLI `npm run depletion:run` и `manage-depletion.ts` (`commit | revert | recompute | reconcile`).

---

## Проверка по завершении всех 7 этапов

1. `tests/depletion/` удалена, `seed-validation-files.ts --only=...` при повторном запуске выводит `skip unchanged`, ручная миграция `plannedBodyBonus` применена (`prisma validate` / `prisma generate`).
2. `src/features/retrieval/` не содержит импортов `@/features/depletion` или обращений к `ChunkDepletionLedger`.
3. `npm run typecheck`, `npm run test:depletion`, `npm run test:retrieval`, `npm run test:pipeline`, `npm run test:statistics` зелёные (при реализации добавить только минимальную проверку новых чистых функций `mergeFactLevels` / `computeChunkDepletionBalance` / `buildDepletionOverlayFromRows` прямо в существующие тесты, без раздувания сьютов).
4. Smoke: `npm run depletion:run -- --runId=<id> --target=dev` читает промпты из БД и пишет `plannedBodyBonus`; `manage-depletion.ts reconcile` на тестовом `cron`-прогоне проходит без расхождений.
5. Создана и внесена в `docs/PROJECT_MAP.md` заметка `docs/System/Learning/plan/04-Cron/CronDepletionConnect.md`.
