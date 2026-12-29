> **Статус: НЕ РЕАЛИЗОВАНО (план донастройки, калибровки и Фазы 2 после реализации [DepletionPlan.md](./DepletionPlan.md), создан 29.12.2026).**
> **Назначение:** отдельный реестр задач, которые **намеренно вынесены из первой итерации `DepletionPlan.md`**, чтобы не перегружать базовую реализацию и не потерять принятые решения при переходе к тестам, фронту, `Cron` (Этап 4) и `EditorialWorkspace` (Этап 5).

---

# `DepletionAfterPlan`: донастройка, чтение кэша, накопительное применение к `Chunk` и UI

## 1. Калибровка порогов и тестирование (сразу после базовой реализации)

1. **Написание тестов (`npm run test:depletion`):**
   - unit-тесты на двусторонний скоринг (`0.70·factSim + 0.30·bodySim`), 1-кратное кэширование `bodySim` на чанк, `bodyBonus`, потолок `0.35` на `bundleHits` доноров, тиры `cooldown` (`none 0d` / `soft 4d` / `medium 7d` / `high 12d`, специи `soft 4d`);
   - тесты на жёсткие SQL-фильтры в `recallCore` (`id != anchorId`, `depletion <= 0.7`, `cooldownUntil`), `selectFact`, `selectSwipe`, `pickAnchorByPillar` (`NoAvailableAnchorError`); тесты на `checkWeeklyAnchorCapacity` — после его реализации в §3.3.
2. **Калибровка параметров на реальных прогонах:**
   - Прогнать `npm run depletion:run` на 15–30 готовых `PipelineRun` из БД (пока `DEPLETION_PREFILTER_TAU = 0` — в чекер идут все пары);
   - По фактическому распределению `factSim`, `bodySim`, `pairScore` и вердиктов `none | partial | full` подобрать и выставить в `src/features/depletion/config/depletion.config.ts`:
     - реальную границу шума `DEPLETION_PREFILTER_TAU` (вместо `0`);
     - финальные веса `W_FACT / W_BODY` (старт `0.70 / 0.30`);
     - порог и величину бонуса за пересказ тела `BODY_HIGH_TAU / BODY_HIGH_BONUS` (старт `0.78 / 0.10`);
     - веса `partial / full` (`0.5 / 1.0`) и сроки cooldown (`4 / 7 / 12` дн., специи `soft = 4` дн.).

---

## 2. Ревью и перевод промптов в БД (`PromptFiles` / `PromptRevision`)

1. Вычитать и отшлифовать по итогам калибровки оба файла:
   - `docs/Info_ForGeneration/validation/depletion/Depletion_Post_Facts_Prompt.md`
   - `docs/Info_ForGeneration/validation/depletion/Depletion_Fact_Checker_Prompt.md`
2. Запустить сид (`seed-validation-files.ts`), чтобы завести их в `ValidationFiles` и `PromptRevision`.
3. Переключить загрузчик `src/features/depletion/lib/prompts.ts` с чтения с диска на чтение из `ValidationFiles` (через `getValidationFilesMap()` из `src/shared/lib/prompt-cache.ts`).

---

## 3. Подключение чтения кэша (`depletionOverlay`) в `retrieval` и `pickAnchorByPillar`

Делается ради живых тестов кэша и для Этапа 4 (`Cron`):

1. **Ленивое протухание `pending` / `cooldown` (`maybeClearExpiredCooldowns()`) и функция `getPendingDepletionOverlay({ target, excludeReviewSetId?, excludePipelineRunId?, divisor? })`:**
   - **Единый принцип ленивого протухания (TTL без отдельного фонового крона):**
     - если `pending`-запись не была применена (`committed`) или отклонена (`reverted`) за `PENDING_LEASE_DAYS = 21` день (`expiresAt <= NOW()`), она лениво считается протухшей;
     - истёкшие `plannedCooldownUntil <= NOW()` (и позже `Chunk.cooldownUntil <= NOW()` в §4.3) лениво считаются снятыми;
     - при чтении (`getPendingDepletionOverlay`, `checkWeeklyAnchorCapacity`, `/studio/stats`) эти записи сразу отбрасываются условиями `WHERE` (`"expiresAt" > NOW()`, `"cooldownUntil" <= NOW()`), даже если sweep-обновление в БД ещё не выполнилось;
     - **подключить `maybeClearExpiredCooldowns()`** (уже реализована в `src/features/depletion/lib/persist-depletion.ts`, в базовом костяке пока не вызывается) в начале `getPendingDepletionOverlay()` (и при необходимости на входе `retrieveBundle`), чтобы лениво синхронизировать БД (`plannedCooldownUntil = NULL` и `status = 'reverted', resolvedAt = NOW()` при `expiresAt <= NOW()`).
   - Затем одним лёгким `SELECT` читает `ChunkDepletionLedger`:
     - `WHERE status = 'pending' AND target = $target AND "expiresAt" > NOW()`
     - **SQL-защита для `NULL`:** строго `"reviewSetId" IS DISTINCT FROM $excludeReviewSetId` (не `!=`, который при `NULL` даёт `false`).
   - Возвращает чистый JS-объект `DepletionOverlay` (без импорта `ChunkDepletionLedger` внутри `retrieval`):
     - `lockedAnchorIds: Set<string>` — pending-якоря чужих сетов;
     - `softCooldownAnchorIds: Set<string>` — якоря под `soft-cooldown` (блокировка только роли якоря);
     - `cooldownCoreIds: Set<string>` — чанки ядра с `"plannedCooldownUntil" > NOW()`;
     - `cooldownSpiceIds: Set<string>` — специи `fact`/`swipe` с `"plannedCooldownUntil" > NOW()`;
     - `donorPenalty: Map<string, number>` — `SUM(plannedDelta) / divisor` (`3.0` для сетов ×3 в `cron`, `1.0` для одиночных `dev`-тестов).
2. **Встройка `depletionOverlay` в SQL и скоринг:**
   - `pickAnchorByPillar`: добавить `AND id != ALL($excludeIds::text[])` (`locked ∪ softCooldown ∪ cooldownCore`), отсечь `effectiveDepletion > 0.7`, взвешивать по `(1 - effectiveDepletion)^α`.
   - `recallCore`: добавить `AND id != ALL($cooldownCoreIds::text[])` в SQL `WHERE`, а в JS **до `slice(0, CORE_TOP_K)`** считать `effectiveDepletion = min(1, chunk.depletion + donorPenalty)`, отсекать `> 0.7` и пересчитывать `fresh()`.
   - `selectFact` / `selectSwipe`: добавить `AND id != ALL($cooldownSpiceIds::text[])` в SQL `WHERE`.
   - В `PipelineDeps` добавить опциональный `depletionOverlay?: DepletionOverlay` (и флаг `--use-depletion-cache` для CLI-тестов; в обычном `/dev` по умолчанию выключено).
3. **Реализация и подключение проверки недельного запаса якорей (`src/features/depletion/lib/capacity.ts` → `checkWeeklyAnchorCapacity`):**
   - Вынесено из базового костяка (файл удалён до этого этапа), т.к. реальные потребители — `Cron` (Этап 4) и `/studio/stats` (§6.2), а расчёт запаса должен учитывать `depletionOverlay`.
   - Реализовать `checkWeeklyAnchorCapacity(overlay?)` (считает свежие доступные чанки ядра `type IN ('case', 'knowledge')`, `depletion <= DEPLETION_TAU`, без активного `cooldownUntil` и с учётом `depletionOverlay` по 4 пилларам `PROOF`, `METHOD`, `TRUST`, `HUMAN`) и чистую `evaluateWeeklyAnchorCapacity(byPillar)` под недельную схему `4 разных пиллара + 3 повтора (из пилларов с наибольшим запасом) = 7 постов` (`ok`, `byPillar`, `deficitPillars`, `maxWeeklyPosts`).
   - Подключить в `Cron` (проверка перед запуском недельного батча) и в `buildInventorySnapshot` (`/studio/stats`, §6.2).

---

## 4. Накопительная логика `factsUsed` и Фаза 2 — реальное применение к `Chunk` (с Этапами 4–5)

При переходе к боевому `Cron` (Этап 4) и `EditorialWorkspace` (Этап 5) включается накопительный учёт и запись в таблицу `Chunk` (**строго только для `target = "cron"`**):

1. **Накопительный учёт фактов и правило «повторный `partial` сразу убивает факт»:**
   - В `Chunk.factsUsed` хранится массив уровней длины `facts.length` со значениями `0 | 0.5 | 1` (напр. `[1, 0.5, 0, 1, 0]`).
   - В `lib/math.ts` подключается парсер `parseFactLevels(chunk.factsUsed, chunk.facts.length)` (с безопасным выравниванием длины при изменении `facts[]`).
   - На Шаге 4 факты с `existingLevels[i] >= 1.0` **пропускаются** (уже полностью выработаны и в чекер не отправляются).
   - На Шаге 6 и при `commit` используется **накопительное сложение с потолком `1.0`**:
     $$\text{nextLevels}[i] = \min\big(1.0,\ \text{existingLevels}[i] + \text{newLevel}[i]\big)$$
     - `0 + 0.5` → `0.5` (`partial`, может сработать ещё максимум 1 раз);
     - **`0.5 + 0.5` → `1.0`** (второе касание `partial` сразу доводит факт до `1.0` — факт «умирает» и больше не используется);
     - `0.5 + 1.0` → `1.0`; `0 + 1.0` → `1.0`.
   - `plannedDelta` считается как прирост поверх текущего баланса: `Math.max(0, round4(nextDepletion - c.depletion))`.
2. **Атомарный `commitPendingDepletion(winnerRunId, postId)` (только `target = "cron"`):**
   - В одной транзакции (`withDbRetry`):
     `UPDATE "ChunkDepletionLedger" SET status = 'committed', "postId" = $postId, "resolvedAt" = NOW() WHERE "pipelineRunId" = $winnerRunId AND target = 'cron' AND status = 'pending' RETURNING ...`
     (повторный вызов вернёт 0 строк — физическая защита от двойного списания).
   - По реально вернувшимся строкам обновляется таблица `Chunk`:
     - ядро (`case` / `knowledge`): `factsUsed` (накопительный merge `min(1.0, old + new)`), `bundleHits += 1`, `useCount += 1`, `lastUsedAt = NOW()`, `depletion` (пересчёт по формуле), `cooldownUntil = NOW() + plannedCooldownDays` (только если `> 0`);
     - специи (`fact` / `swipe`): `useCount += 1`, `lastUsedAt = NOW()`, `cooldownUntil = NOW() + SPICE_COOLDOWN_DAYS` (`depletion` не меняется).
   - 2-е/3-е места и `Reject All` → перевод `pending → reverted` (без изменения `Chunk.depletion`) + опциональный `soft-cooldown` на роль якоря.
3. **Мягкое обнуление истёкших `Chunk.cooldownUntil`:**
   - В `maybeClearExpiredCooldowns()` добавить `UPDATE "Chunk" SET "cooldownUntil" = NULL WHERE "cooldownUntil" IS NOT NULL AND "cooldownUntil" <= NOW()`.
4. **Очистка тестовых `dev`-данных перед запуском продакшн-крона:**
   - Удалить `dev`-строки из `ChunkDepletionLedger` и `DepletionRun` (`WHERE target = 'dev'`).

---

## 5. Откат при удалении `Post` / `PipelineRun` и сверка (`reconcile`)

1. **Откат (`rollback`) при удалении `Post` или `PipelineRun`:**
   - Если по удаляемому `Post`/`PipelineRun` ранее выполнялся `commit` в `Chunk`, соответствующие `committed`-строки в `ChunkDepletionLedger` переводятся в `reverted` (или удаляются), после чего запускается **`recomputeChunkDepletion(affectedChunkIds)`**, которая пересчитывает `Chunk` (`factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `depletion`, `cooldownUntil`) строго из оставшихся `committed`-строк.
   - Для сохранения истории при удалении `PipelineRun` / `Post` в схеме уже заложен `onDelete: SetNull` на `ChunkDepletionLedger.{pipelineRunId, postId}`.
2. **Сверка (`reconcileChunkDepletion`):** служебная утилита аудита баланса `Chunk` против `committed`-истории `ChunkDepletionLedger`.

---

## 6. Фронтенд и Статистика

1. **Dev Workbench (`/dev`):**
   - добавить SSE-событие / карточку подэтапа `Depletion` с отображением сработавших фактов, `bodySim`, `plannedDelta`, тиров `cooldown` и стоимости `DepletionRun.costs`.
2. **User Studio — Статистика (`/studio/stats`):**
   - в `src/features/statistics/config/statistics.config.ts` заменить `FRESH_DEPLETION_THRESHOLD = 0.7` импортом `DEPLETION_TAU` из `src/features/retrieval/config/retrieval.config.ts`;
   - в `src/features/statistics/server/snapshots.ts` (`buildInventorySnapshot`) и `InventorySection.tsx`: учитывать `cooldownUntil` (с ленивой отсечкой `<= NOW()`) в `availableCount` для `case`/`knowledge`/`fact`/`swipe`, скрыть `avgDepletion` у неизнашиваемых типов (`fact`/`swipe`/`best`/`audience`), вывести метрики по активным `cooldown`, протухшим по 21-дневному lease `pending`-записям и сигнал `checkWeeklyAnchorCapacity()`;
   - подключить отображение автономных расходов `DepletionRun.costs` и обновить нумерацию этапов в `RESERVED_LEARNING_SLOTS` (`src/features/studio/model/stats.types.ts`).
