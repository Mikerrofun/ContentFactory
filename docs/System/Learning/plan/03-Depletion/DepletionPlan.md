> **Статус: НЕ РЕАЛИЗОВАНО (актуализирован 28.12.2026 после аудита `BeforeLearning`, `Statistics 2A/2B` и утверждения архитектуры Этапа 3).**
> **Этап 3** в системе [LearningPlan.md](../LearningPlan.md) *(без привязки к Cron — Cron подключается на Этапе 4)*. Актуализирует и заменяет ранний черновик [AccountingPlan.md](../../Accounting/plan/AccountingPlan.md).
> **Сопутствующий план (выполняется совместно / первым шагом):** [EmbeddingCostsReconPlan.md](./EmbeddingCostsReconPlan.md) — вынос `embedBatch` в `src/shared/lib/embed/`, учёт стоимости эмбеддингов и `rerank`, автономный `DepletionRun.costs`.
> **Уже готово в БД и коде:** поля `Chunk.depletion`, `Chunk.facts`, `Chunk.factEmbeddings`, `Chunk.factsUsed`, `Chunk.bundleHits`, `Chunk.useCount`, `Chunk.lastUsedAt`, `Chunk.cooldownUntil`; индексы `Chunk(type, depletion)` и `Chunk(type, isHumanFinal)`; 5 фактов + `factEmbeddings` у ядра (`case` и `knowledge`); строгие контракты `StepCostEntry` (`cost / goodCost / wastedCost`) и `StepErrorEntry` (`code: ErrorCode`); `withDbRetry()`.
> **Граница Этапа 3 (утверждено):** на этом этапе реализуется **полный расчёт износа, автономное хранение (`DepletionRun` + `ChunkDepletionLedger` с `target: dev | cron`) и работа всей системы через кэш/оверлей + жёсткие фильтры в `retrieval`**, **БЕЗ реального списания в таблицу `Chunk`**. Применение к `Chunk` (только для `target = "cron"`) и полный откат при удалении описаны в §7 как задел под Этапы 4–5.

---

# Этап 3. Учёт износа чанков (`Depletion`), кэш-выписка и чистый `retrieval`

**Главная цель Этапа 3:** построить полноценный автономный контур подсчёта износа чанков (как надстройку над `PipelineRun`, по аналогии с `ValidationRun`), чтобы:
1. после каждого завершённого `PipelineRun` (включая `dev` — для тестирования и калибровки) определять реально использованные факты **якоря и всех доноров ядра**, рассчитывать дельты износа и уровни `cooldown`, и фиксировать их в `DepletionRun` + `ChunkDepletionLedger` (`status = "pending"`);
2. полностью встроить в `retrieval` и `pickAnchorByPillar` жёсткое исключение чанков на `cooldown` и выше порога износа **до Top-K**, а также чтение кэша (`depletionOverlay`) без `LEFT JOIN` к `ChunkDepletionLedger`;
3. не портить боевую таблицу `Chunk` на этапе разработки и тестов — реальное снижение `Chunk` остаётся выключенным до запуска `cron`.

---

## 1. Модель износа, шкала и политика по 6 типам чанков

### 1.1. Шкала `depletion` (единое определение для всего кода)

- **`depletion = 0.0`** — абсолютно свежий чанк (износ 0%, свежесть `fresh = 1 - depletion = 1.0`).
- **`depletion = 0.7`** — порог отсечки (`DEPLETION_CUTOFF = 0.7`: износ 70%, остаток свежести 30%). Чанк используется, **пока `depletion <= 0.7`** (`fresh >= 0.3`).
- **`depletion = 1.0`** — полностью исчерпанный чанк (износ 100%, свежесть `0.0`).
- Автоматическое «воскрешение» (`time-decay`) не включается: исчерпаемость ядра за ~2,5–3 месяца — осознанная норма, база пополняется новыми `knowledge` и `case`.

### 1.2. Политика по 6 типам чанков

| Тип чанка | Роль | Как меняется `depletion` | Cooldown |
|---|---|---|---|
| **`case`** | Ядро (история/кейс) | **Честный подсчёт по фактам** — и в роли **якоря**, и в роли **донора** (без хардкода `1.0`!). Якорь обычно отдаёт почти все факты и исчерпывается естественно; в роли донора действует формула с потолком `presencePenalty = 0.35`. | **3-уровневый cooldown** из конфига по `plannedDelta` (§1.4) |
| **`knowledge`** | Ядро (методология/факты) | **Честный подсчёт по фактам** — и в роли якоря, и в роли донора (`factsRatio + presencePenalty`, потолок штрафа `0.35` для донора; для якоря — без искусственных ограничений). | **3-уровневый cooldown** из конфига по `plannedDelta` (§1.4) |
| **`fact`** | Специя (цифра/факт) | **Без `depletion`** (`plannedDelta = 0`; в формуле износа и отсечке по `depletion` не участвует; только `useCount++` / `lastUsedAt`). | Короткий `cooldown` из конфига (для защиты от повторов подряд) |
| **`swipe`** | Специя (приём/структура) | **Без `depletion`** (`plannedDelta = 0`; только `useCount++` / `lastUsedAt`). | Короткий `cooldown` из конфига |
| **`best`** | Золотые эталоны голоса (вкл. `isHumanFinal=true`) | **Без износа** (`depletion` не растёт) | Нет |
| **`audience`** | Банк фраз и страхов аудитории | **Без износа** (`depletion` не растёт) | Нет |

### 1.3. Формула расчёта износа ядра (`case` и `knowledge`)

Единый формат хранения использованных фактов в `Chunk.factsUsed` и `ChunkDepletionLedger.plannedFactsUsed` — **`number[]`** (отсортированный массив уникальных индексов `0 .. facts.length - 1`, синхронно с `src/scripts/chunking/lib/types.ts`).

Для каждого чанка ядра (`role = "anchor"` или `role = "donor"`):

```text
newFactsUsed   = uniqueSorted(existingFactsUsed ∪ newlyMatchedFactIndices)
newBundleHits  = existingBundleHits + 1

factsRatio     = facts.length > 0 ? newFactsUsed.length / facts.length : 0   // guard против деления на 0
presencePenalty = role === "anchor"
  ? ANCHOR_PRESENCE_PENALTY                                                  // без искусственного занижения для якоря (или 0 / базовый шаг — см. конфиг)
  : min(0.35, newBundleHits * 0.03)                                          // для доноров (в т.ч. хабов): потолок поднят до 0.35

nextDepletion  = min(1.0, factsRatio + presencePenalty)
plannedDelta   = max(0, round4(nextDepletion - existingDepletion))           // СТРОГО прирост поверх текущего баланса Chunk.depletion!
```

> **Почему `plannedDelta` — именно прирост (`nextDepletion - existingDepletion`), а не абсолютное значение:**
> В кэше/оверлее `effectiveDepletion(c) = min(1.0, c.depletion + overlayPenalty(c))`. Если записывать абсолютное значение, накопленный `c.depletion` сложился бы дважды. При `bundleHits` на потолке `0.35` и 0 новых фактов `plannedDelta = 0`, но строка с `plannedBundleHit = true` всё равно пишется (для честного `bundleHits` / `useCount` и `soft` cooldown).

### 1.4. 3-уровневый `cooldown` (Tiered Cooldown) — конфиг и работа в кэше

Сейчас в `prisma/schema.prisma` на `Chunk` хранится только дата `cooldownUntil DateTime?`. Чтобы не хардкодить сроки в коде и уметь кэшировать `cooldown` в `ChunkDepletionLedger` до применения к `Chunk`, все уровни выносятся в `src/features/depletion/config/depletion.config.ts`:

| Тир (`CooldownTier`) | Условие для ядра (`case` / `knowledge`) | Смысл | Стартовая длительность (в конфиге) |
|---|---|---|---|
| `none` | `plannedDelta === 0` и нет участия | — | `0` дней |
| `soft` | `0 < plannedDelta ≤ 0.10` (или `bundleHit` без новых фактов) | Лёгкое касание / участие в бандле | напр. `3–7` дней *(тюнится в конфиге)* |
| `medium` | `0.10 < plannedDelta ≤ 0.20` | Взяли ~1 факт из чанка | напр. `14` дней |
| `high` | `plannedDelta > 0.20` | Взяли 2+ фактов / сильная отдача | напр. `30` дней |
| `spice_short` | Специи `fact` / `swipe` (попали в бандл) | Ограничение частоты повторов | напр. `7` дней |

**Как `cooldown` работает в кэше (`ChunkDepletionLedger` → `depletionOverlay`):**
- При записи `pending`-строки в `ChunkDepletionLedger` сразу сохраняются `plannedCooldownTier`, `plannedCooldownDays` и вычисленный `plannedCooldownUntil = now + plannedCooldownDays`.
- В кэше (`getPendingDepletionOverlay`) все активные строки с `plannedCooldownUntil > NOW()` отдают ID чанков в `cooldownCoreIds` / `cooldownSpiceIds` (и `lockedAnchorIds` для якорей).
- Таким образом `retrieval` блокирует чанки на `cooldown` **мгновенно через кэш**, не изменяя поле `Chunk.cooldownUntil` в боевой таблице!

---

## 2. Детектор использованных фактов (отдельный пост-шаг после `PipelineRun`)

`Depletion` строится как **автономная надстройка после завершения `PipelineRun`** (по паттерну автономного `ValidationRun`): если `PipelineRun` упал на любом шаге, `Depletion` просто не запускается и не создаёт мусорных записей.

### 2.1. Пайплайн детектора фактов (`src/features/depletion/`)

Вход: `pipelineRunId`, `target: "dev" | "cron"`, `finalBody` (из `PipelineRun.finalBody`), `RetrievalBundle.chunks` (из БД), опционально `reviewSetId?`.

1. **Загрузка реальных метаданных чанков из `Chunk`:**
   - По ID из `RetrievalBundle.chunks` загружаются строки `Chunk` (`id`, `type`, `text`, `facts`, `factEmbeddings`, `factsUsed`, `bundleHits`, `depletion`).
   - **Важно:** в `RetrievalBundle.chunks[0]` у якоря записано `type: "anchor", role: "anchor"` (`assemble.ts:45`), поэтому реальный `ChunkType` (`case` vs `knowledge`) всегда берётся из таблицы `Chunk`, а `role` (`anchor | donor | spice`) — из `RetrievalBundle.chunks`.
   - `RetrievalBundle.chunks` используется как канонический состав бандла (без обратного парсинга `GeneratedPost.prompt`).
   - Выделяются 2 группы:
     - **Ядро (`case` и `knowledge` — И ЯКОРЬ, И ДОНОРЫ):** идут в сопоставление фактов;
     - **Специи (`fact` и `swipe`):** не проходят детектор фактов, сразу получают запись со следом `role = "spice"`, `plannedDelta = 0`, `plannedCooldownTier = "spice_short"`.
     - `best` и `audience` игнорируются.

2. **Подшаг 1 — Нарезка `finalBody` и векторный поиск (Bi-Encoder Recall):**
   - `finalBody` разбивается на предложения, и для защиты от фактов, размазанных на 2 соседних предложения (стандартный паттерн production fact-verification), строятся **перекрывающиеся окна из 1–2 предложений** (sliding window: `[s_i]` и `[s_i + s_{i+1}]`).
   - Одним батчем вызывается shared-клиент `embedBatch()` (`src/shared/lib/embed/`, модель `qwen/qwen3-embedding-8b`) → получаем векторы и стоимость (`embeddingsCost`).
   - Для каждого чанка ядра (якорь + доноры) и каждого его **ещё неиспользованного** факта (`i ∉ existingFactsUsed`, при наличии `factEmbeddings[i]`) вычисляется `maxSim = max cosine(factEmbeddings[i], windowVecs)` и лучшее совпавшее окно текста.
   - Детерминированное разделение по двум порогам (`DEPLETION_SIM_LOW`, `DEPLETION_SIM_HIGH`):
     - `maxSim ≥ τ_high` → **точно использован** (`decision = "vector"`);
     - `maxSim < τ_low` → **точно не использован** (`decision = "none"`);
     - `τ_low ≤ maxSim < τ_high` → попадает в список **серой зоны**.

3. **Подшаг 2 — LLM-судья серой зоны (Cross-Check Adjudication):**
   - Если в серой зоне 0 фактов → LLM **не вызывается** (`goodCost = 0`).
   - Если есть спорные факты (обычно 2–8 штук на весь пост) → **одним вызовом** дешёвой LLM (отдельный кейс **`depletion_facts`** в `src/config/model-profiles.ts` → `MODEL_CASES`, дешёвая цепочка `base`) отправляется текст поста + нумерованный список спорных фактов → структурированный JSON `{ results: [{ id, used: boolean }] }`.
   - Промпт детектора на этом этапе может жить в `src/features/depletion/config/` (или в реестре промптов — см. заметку о `promptConfigHash` в §4).
   - Ответ валидируется Zod-схемой; ретраи и учёт `cost / goodCost / wastedCost` идут через стандартный `chatWithFallback` + `onCost` (как в `Statistics 2A`).
   - При сбое LLM серой зоны: нефатальный degrade или `status = "failed"` на `DepletionRun` с записью `StepErrorEntry` (`ErrorCode`) — `PipelineRun` при этом **не ломается** (он уже `generated`).

4. **Подшаг 3 — Расчёт дельт и запись в БД:**
   - По итоговому набору совпавших фактов для каждого чанка ядра вычисляются `plannedFactsUsed`, `plannedDelta`, `plannedCooldownTier`, `plannedCooldownDays`, `plannedCooldownUntil`.
   - В одной транзакции (обёрнутой в `withDbRetry`) создаётся 1 строка **`DepletionRun`** (метаданные, `costs`, `stepErrors`, `durationMs`, `pipelineRunId`) и `N` строк **`ChunkDepletionLedger`** (`status = "pending"`, `target = "dev" | "cron"`).
   - **Таблица `Chunk` НЕ изменяется!**

---

## 3. Схема БД: `DepletionRun` + `ChunkDepletionLedger`

Разделение на две связанные таблицы повторяет проверенный паттерн `ValidationRun` из `BeforeLearning`: стоимость, ошибки, модель и длительность расчёта хранятся ровно один раз на `DepletionRun` (без дублирования на каждом чанке и без вмешательства в 7 шагов `PipelineRun.costs`), а `ChunkDepletionLedger` остаётся лёгкой и быстрой выпиской/кэшем по чанкам.

```prisma
enum DepletionTarget {
  dev
  cron
}

enum DepletionRunStatus {
  done
  failed
}

enum DepletionLedgerStatus {
  pending
  committed
  reverted
}

enum DepletionChunkRole {
  anchor
  donor
  spice
}

enum CooldownTier {
  none
  soft
  medium
  high
  spice_short
}
```

### 3.1. `DepletionRun` (автономная запись шага анализа прогона)

| Поле | Тип | Назначение |
|---|---|---|
| `id` | `String @id @default(cuid())` | PK |
| `pipelineRunId` | `String?` | FK → `PipelineRun.id` (`onDelete: SetNull` — см. §7) |
| `target` | `DepletionTarget` (`dev \| cron`) | Контур запуска; на `dev` запускается всегда для тестов, но не применяется к `Chunk` |
| `status` | `DepletionRunStatus` (`done \| failed`) | Итог работы детектора |
| `costs` | `Json?` | Строгий `StepCostsMap<"embeddings" \| "fact_judge">` (`cost / goodCost / wastedCost`, см. [EmbeddingCostsReconPlan.md](./EmbeddingCostsReconPlan.md)) |
| `stepErrors` | `Json?` | Строгий `StepErrorEntry<"embeddings" \| "fact_judge">[]` с обязательным `ErrorCode` |
| `durationMs` | `Int?` | Общее время расчёта детектора |
| `thresholdsSnapshot` | `Json?` | Снимок порогов `{ simLow, simHigh, presenceStep, presenceCap }` для воспроизводимости калибровки |
| `statsJson` | `Json?` | Сводка `{ windowsCount, coreChunksCount, factsChecked, vectorHits, greyZoneCount, llmHits }` |
| `createdAt` | `DateTime @default(now())` | Время расчёта |

Индексы: `(pipelineRunId)`, `(target, createdAt)`.

### 3.2. `ChunkDepletionLedger` (выписка / кэш предварительных списаний)

| Поле | Тип | Назначение |
|---|---|---|
| `id` | `String @id @default(cuid())` | PK |
| `depletionRunId` | `String?` | FK → `DepletionRun.id` (`onDelete: Cascade`) |
| `chunkId` | `String` | FK → `Chunk.id` (`onDelete: Cascade`) |
| `pipelineRunId` | `String?` | FK → `PipelineRun.id` (`onDelete: SetNull`) |
| `reviewSetId` | `String?` | Резерв под Этап 4 `Cron` (на Этапе 3 без FK, `nullable`) |
| `postId` | `String?` | FK → `Post.id` (`onDelete: SetNull`; заполняется только при будущем `commit`) |
| `target` | `DepletionTarget` (`dev \| cron`) | Разделение тестового (`dev`) и боевого (`cron`) кэша в одной таблице |
| `role` | `DepletionChunkRole` (`anchor \| donor \| spice`) | Роль чанка в прогоне |
| `plannedDelta` | `Float` | Прирост износа (`nextDepletion - existingDepletion`); для `fact`/`swipe` = `0` |
| `plannedFactsUsed` | `Json?` | `number[]` — индексы новых совпавших фактов (`0..N-1`) |
| `plannedBundleHit` | `Boolean` | Участие в бандле (`true` → инкремент `bundleHits` при будущем `commit`) |
| `plannedCooldownTier` | `CooldownTier` | Уровень cooldown (`none \| soft \| medium \| high \| spice_short`) |
| `plannedCooldownDays` | `Int?` | Длительность cooldown в днях из конфига |
| `plannedCooldownUntil` | `DateTime?` | Вычисленная дата окончания кэшированного cooldown |
| `factMatches` | `Json?` | Компактная трассировка по фактам чанка (`factIndex`, `maxSim`, `decision`, `matchedWindow`) для отладки и калибровки |
| `status` | `DepletionLedgerStatus` (`pending \| committed \| reverted`) | Статус записи |
| `expiresAt` | `DateTime` | Lease/TTL брони (напр. `createdAt + 21 день`) |
| `createdAt` | `DateTime @default(now())` | Когда создана запись |
| `resolvedAt` | `DateTime?` | Когда переведена в `committed` / `reverted` |

Индексы:
- Partial index (в ручной SQL-миграции): `(target, chunkId, reviewSetId) WHERE status = 'pending'` — мгновенный расчёт `depletionOverlay`;
- `(pipelineRunId, status)`, `(reviewSetId, status)`, `(depletionRunId)`.

---

## 4. Кэш (`depletionOverlay`) и полная встройка в `retrieval` и `pickAnchorByPillar`

### 4.1. Контракт `DepletionOverlay` (чистый JS-объект, без импорта БД в `retrieval`)

`retrieval` и `pickAnchorByPillar` **не импортируют** `ChunkDepletionLedger` и **не делают `LEFT JOIN`**. Оркестратор (`runPipeline` / будущий `Cron` / тесты) вызывает `getPendingDepletionOverlay({ target, excludeReviewSetId?, excludePipelineRunId? })` из `src/features/depletion/` и передаёт чистый объект `depletionOverlay`:

```ts
export interface DepletionOverlay {
  lockedAnchorIds: Set<string>;       // якоря, заблокированные pending-бронью
  softCooldownAnchorIds: Set<string>; // якоря под soft-cooldown (блокируется ТОЛЬКО роль якоря)
  cooldownCoreIds: Set<string>;       // чанки ядра на активном pending-cooldown (plannedCooldownUntil > now)
  cooldownSpiceIds: Set<string>;      // специи fact/swipe на активном pending-cooldown
  donorPenalty: Map<string, number>;  // кэшированная прибавка износа ядра (SUM(plannedDelta) / divisor)
}
```

**Защита от SQL-ловушки `NULL` в `reviewSetId`:**
- На Этапе 3 (без `Cron`) `reviewSetId` будет `NULL`.
- В PostgreSQL `reviewSetId != $excludeReviewSetId` при `NULL` даёт `UNKNOWN` (`false`), и строки с `NULL` потеряются.
- **Правило:** в SQL строго использовать `("reviewSetId" IS DISTINCT FROM $excludeReviewSetId)` (если `excludeReviewSetId` передан) и опционально `("pipelineRunId" IS DISTINCT FROM $excludePipelineRunId)`.
- Фильтр `target` обязателен: боевой режим читает только `target = 'cron'`, тестовый/dev-режим при включении кэша читает `target = 'dev'`.
- `divisor` для `donorPenalty`: в `cron`-режиме (сеты ×3) = `3.0` (Вариант А: `SUM / 3`); для одиночных `dev`-тестов без `reviewSetId` настраивается параметром (по умолчанию `1.0` для `dev`-симуляции одиночных прогонов и `3.0` для сетов).

### 4.2. Жёсткое исключение изношенных и охлаждённых чанков ДО Top-K (фикс несостыковки №1 и №2)

Вместо пост-фильтрации после `LIMIT` (которая способна обнулить бандл) жёсткие отсечки переносятся в самое начало выборки:

1. **`recallCore(profile, overlay?)`** (`src/features/retrieval/steps/recall/recall.ts`):
   - **В SQL `WHERE`:**
     - `type IN ('case', 'knowledge')`
     - `id != ${profile.id}` (сам якорь не занимает 1 из 8 донорских слотов `CORE_TOP_K`)
     - `"chunkEmbedding" IS NOT NULL`
     - `depletion <= ${DONOR_DEPLETION_TAU}` (`0.7`)
     - `("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`
   - **В JS (после `LIMIT RECALL_K`, но СТРОГО ДО `sort` и `slice(0, CORE_TOP_K)`):**
     - отбросить чанки из `overlay.cooldownCoreIds`;
     - вычислить `effectiveDepletion = Math.min(1, chunk.depletion + (overlay?.donorPenalty.get(chunk.id) ?? 0))`;
     - отбросить чанки с `effectiveDepletion > DONOR_DEPLETION_TAU`;
     - считать `fresh()` по `effectiveDepletion`, а не по сырому `chunk.depletion` — то есть чем выше кэшированный износ, тем сильнее падает итоговый `score` (естественный штраф в ранжировании), а при превышении `0.7` чанк вообще не попадает в `CORE_TOP_K`!

2. **`selectFact(profile, overlay?)` и `selectSwipe(profile, overlay?)`** (`src/features/retrieval/steps/spices/{fact,swipe}.ts`):
   - **В SQL `WHERE`:** добавить `AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`.
   - **В JS:** отбросить ID из `overlay?.cooldownSpiceIds`.
   - `selectBest` и `selectAudience` не меняются (у них нет ни `depletion`, ни `cooldown`).

3. **`filterDepletion(cands)`** (`src/features/retrieval/steps/depletion/depletion.ts`):
   - Остаётся как защитный инвариант воронки, но проверяет **строго только ядро** (`c.type !== "case" && c.type !== "knowledge" || c.depletion <= DONOR_DEPLETION_TAU`), больше не затрагивая специи.

4. **`pickAnchorByPillar(pillar, opts?)`** (`src/features/generation/BodyGeneration/lib/pick-anchor.ts`):
   - **В SQL `WHERE`:**
     - `type IN ('case', 'knowledge')`
     - `pillar @> ${JSON.stringify([pillar])}::jsonb`
     - `depletion <= ${ANCHOR_DEPLETION_TAU}` (`0.7`)
     - `("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`
   - **В JS (с учётом `overlay`):**
     - исключить `overlay.lockedAnchorIds`, `overlay.softCooldownAnchorIds` и `overlay.cooldownCoreIds`;
     - посчитать `effectiveDepletion` и отсечь `> ANCHOR_DEPLETION_TAU`;
     - взвешенный выбор по `(1 - effectiveDepletion)^α`.
   - **Без «тихого» мягкого fallback на изношенные чанки (утверждено):** если подходящих свежих якорей по пиллару не осталось — выбрасывается **явная типизированная ошибка** `NoAvailableAnchorError(pillar)` (чтобы проблема никогда не пряталась).
   - **Pre-Flight проверка запаса недели (`checkWeeklyAnchorCapacity`):** чистая функция в `src/features/depletion/`, проверяющая запас свежих якорей по 4 пилларам с учётом недельной схемы `4 разных пиллара + 3 повтора (из пилларов с наибольшим запасом) = 7 постов` — заранее сигнализирует в статистику/лог, что данных на следующий крон не хватит.

5. **Интеграция в `runPipeline` (`src/features/pipeline/index.ts`, `types.ts`):**
   - В `PipelineDeps` добавляется опциональный `depletionOverlay?: DepletionOverlay` (пробрасывается в `pickAnchor` и `retrieve`) и флаг/колбэк пост-шага Depletion.
   - После успешной финализации `PipelineRun` (`status = "generated"`) запускается автономный шаг `runDepletionAnalysis({ pipelineRunId, target: source === "cron" ? "cron" : "dev", finalBody, bundleChunks })` (в т.ч. на `dev` — чтобы сразу тестировать детектор, кэш и цены).
   - При сбое `runDepletionAnalysis` он сам фиксирует `DepletionRun(status = "failed", stepErrors)` и **не откатывает** уже готовый `PipelineRun`.

---

## 5. Синхронизация и устранение конфликтов со Статистикой (`src/features/statistics/`)

В рамках Этапа 3 закрываются все найденные расхождения в статистике:

1. **Единая константа порога износа:** `DEPLETION_CUTOFF = 0.7` (износ ≤ 70% ⇔ остаток свежести ≥ 30%) выносится в общий конфиг (`src/shared/config/depletion.config.ts` или реэкспортируется в `retrieval.config.ts` и `statistics.config.ts`), заменяя разрозненные `DEPLETION_TAU` и `FRESH_DEPLETION_THRESHOLD`.
2. **`buildInventorySnapshot()` (`src/features/statistics/server/snapshots.ts`):**
   - `availableCount` для `case` и `knowledge`: `depletion <= DEPLETION_CUTOFF AND (cooldownUntil IS NULL OR cooldownUntil <= now())`;
   - `availableCount` для `fact` и `swipe`: `cooldownUntil IS NULL OR cooldownUntil <= now()` (без `depletion`);
   - `availableCount` для `best` и `audience`: равно `total`;
   - `avgDepletion` в `ChunkTypeInventoryItem` сделать `number | null` — отдавать число **только для `case` и `knowledge`**, а для остальных 4 типов `null` (и в `InventorySection.tsx` не рисовать бессмысленные `0,0%` износа у `best`/`audience`/`fact`/`swipe`).
3. **`RESERVED_LEARNING_SLOTS` (`src/features/studio/model/stats.types.ts`):** актуализировать нумерацию этапов под утверждённый порядок (`Этап 3: Depletion`, `Этап 4: Cron`, `Этап 5: Editorial`, `Этап 6: SelfLearning`).
4. **Заметка по `PromptRevision` / `promptConfigHash`:** промпт LLM серой зоны `depletion_facts` на Этапе 3 не мешает текущим прогонам; решение о хранении (отдельный файл в `src/features/depletion/` vs 33-й файл в БД) принимается при реализации, чтобы не раздувать и не смешивать версии генерации с детектором фактов.

---

## 6. Тестирование, калибровка и верификация Этапа 3

1. **Калибровка порогов `τ_low` / `τ_high` (read-only CLI):**
   - Скрипт `npm run depletion:calibrate` берёт готовые `PipelineRun` (`finalBody` + `RetrievalBundle`) из БД, прогоняет векторный слой + LLM серой зоны в режиме dry-run (без записи в БД) и выводит распределение `maxSim` по фактам якоря и доноров для точного подбора `τ_low` / `τ_high`.
2. **Тестирование полного контура через `target = "dev"`:**
   - Каждый `dev`-прогон вызывает `runDepletionAnalysis` → пишет `DepletionRun` (с ценами `embeddings` + `fact_judge`) и `ChunkDepletionLedger` (`target = "dev"`, `status = "pending"`).
   - `Chunk` остаётся нетронутым (`0.0`).
   - Отдельный CLI/тест проверяет работу кэша: `getPendingDepletionOverlay({ target: "dev" })` → повторный `retrieveBundle` / `pickAnchorByPillar` подтверждает, что чанки на `pending`-cooldown исключены, а доноры с `donorPenalty` понизились в ранжировании или отсеклись.
   - Перед выходом в прод все тестовые записи чистятся одной командой `DELETE FROM "ChunkDepletionLedger" WHERE target = 'dev'` (и аналогично `DepletionRun`).
3. **Unit-тесты (`npm run test:depletion`, `test:retrieval`, `test:statistics`):**
   - нарезка текста на 1–2-предложенные окна;
   - формула `plannedDelta` (якорь vs донор, потолок `0.35`, guard `facts = []`, 3 тира `cooldown`);
   - `recallCore` с `overlay` (отсечка до `CORE_TOP_K`, исключение якоря `id != profile.id`, пересчёт `fresh`);
   - `selectFact`/`selectSwipe` с `cooldownUntil` и `overlay.cooldownSpiceIds`;
   - `pickAnchorByPillar` (явная ошибка `NoAvailableAnchorError`, без мягкого fallback) и `checkWeeklyAnchorCapacity`;
   - `IS DISTINCT FROM` при `reviewSetId = null`.

---

## 7. На будущее (Этапы 4–5: применение к `Chunk` и откат — на Этапе 3 НЕ реализуем)

Эти механизмы намеренно отложены до подключения `Cron` (Этап 4) и `EditorialWorkspace` (Этап 5), но схема `ChunkDepletionLedger` уже готова под них без переделок:

1. **Фаза 2 — Применение (`commit`) в таблицу `Chunk` (только `target = "cron"`):**
   - При утверждении 1-го места копирайтером в одной транзакции (с `withDbRetry`):
     `UPDATE "ChunkDepletionLedger" SET status = 'committed', "postId" = $postId, "resolvedAt" = NOW() WHERE "pipelineRunId" = $winnerRunId AND target = 'cron' AND status = 'pending' RETURNING ...`
   - По вернувшимся строкам обновляются `Chunk.factsUsed` (merge `number[]`), `Chunk.bundleHits`, `Chunk.useCount`, `Chunk.lastUsedAt`, `Chunk.depletion` (пересчёт по формуле §1.3) и `Chunk.cooldownUntil` (по `plannedCooldownTier` / `plannedCooldownDays`).
   - Опционально: повторный прогон детектора фактов по `Post.final`, если копирайтер существенно переписал текст.
   - 2-е и 3-е места и `Reject All` → перевод `pending → reverted` (без изменения `Chunk.depletion`) + опциональный `soft-cooldown` для роли якоря.
2. **Откат (`rollback`) при удалении `Post` / `PipelineRun`:**
   - При удалении `PipelineRun` или утверждённого `Post`, если по нему уже был выполнен `commit` в `Chunk`, соответствующие `committed`-строки в `ChunkDepletionLedger` должны переводиться в `reverted` (либо удаляться), после чего запускается служебная **`recomputeChunkDepletion(affectedChunkIds)`**, которая пересчитывает `Chunk` (`depletion`, `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `cooldownUntil`) строго из оставшихся `committed`-строк.
   - Поэтому на `ChunkDepletionLedger.pipelineRunId` и `postId` ставится `onDelete: SetNull` (чтобы каскадное удаление `PipelineRun` не стирало историю без пересчёта баланса `Chunk`).
3. **Сверка расхождений (`reconcileChunkDepletion`):** служебная утилита аудита баланса `Chunk` против `committed`-истории `ChunkDepletionLedger` (добавится вместе с Фазой 2).
