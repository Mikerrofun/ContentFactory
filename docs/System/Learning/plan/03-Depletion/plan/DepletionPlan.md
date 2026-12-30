> **Статус: НЕ РЕАЛИЗОВАНО (план реализации Этапа 3 для агента-разработчика, утверждён 29.12.2026).**
> **Граница итерации:** реализуется бэкенд автономного контура `Depletion` — схема БД (`DepletionRun` + `ChunkDepletionLedger`), расчёт износа за текущий прогон и запись в кэш `pending` без изменения таблицы `Chunk`, жёсткая SQL-отсечка по `Chunk.depletion`/`Chunk.cooldownUntil` в `retrieval` и `pickAnchorByPillar`, мягкое обнуление истёкших `plannedCooldownUntil`, встройка в `runPipeline` и CLI-раннер. Все последующие шаги вынесены отдельно в [DepletionAfterPlan.md](./DepletionAfterPlan.md).

---

# План реализации Этапа 3: Контур расчёта износа чанков (`Depletion`)

## 1. Контекст проекта (что изучить перед стартом)

Перед началом работы изучи строго следующие файлы:

- **Схема БД и миграции:**
  - `prisma/schema.prisma` — модели `Chunk` (уже есть `depletion`, `bundleHits`, `useCount`, `lastUsedAt`, `facts`, `factEmbeddings`, `factsUsed`, `cooldownUntil`, `chunkEmbedding`), `PipelineRun`, `RetrievalBundle`, `Post`, `ValidationRun` (образец автономного контура с `costs` и `stepErrors`), `RunSource`.
  - `docs/DB_MIGRATIONS.md` — обязательный ручной протокол миграций (через Supabase pooler `:6543` Prisma CLI зависает; миграции применяются SQL через `pg` и регистрируются в `_prisma_migrations`).
- **Общие контракты и транспорт (переиспользуем, не дублируем):**
  - `src/shared/lib/embed/openrouter.ts` и `src/shared/lib/embed/types.ts` — готовый клиент `embedBatch(texts, req, opts)` с `onCost`, `signal`, `timeoutMs` и возвратом `{ vectors, model, cost, promptTokens, attempts }`.
  - `src/shared/lib/llm/llm.ts` — оркестратор `chatWithFallback` с `onCost`, `signal`, `responseFormat` и цепочками провайдеров.
  - `src/config/model-profiles.ts` — реестр `MODEL_CASES`, `BASE_CASES`, `NON_CHAT_MODELS` (`embedding`).
  - `src/config/env.ts` — параметры `config.EMBEDDING_MODEL`, `config.EMBEDDING_DIM`, `config.EMBEDDING_INPUT_TYPE` (`"search_document"`).
  - `src/shared/lib/costs.ts` — строгий контракт `StepCostEntry` (`cost`, `goodCost`, `wastedCost`), `buildStepCostEntry()`, `StepCostsMap`, `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS`.
  - `src/shared/lib/step-errors.ts` — строгий контракт `StepErrorEntry<S>`, `createStepError()` и классификация в `ErrorCode` (`src/shared/lib/error-codes/`).
  - `src/shared/lib/net/db-retry.ts` и `src/db/prisma.ts` — `withDbRetry()` (для оборачивания интерактивных транзакций и raw-апдейтов целиком; внутри `$transaction` per-query ретраи отключены).
  - `src/shared/lib/parse.ts` и `src/shared/lib/extract-json.ts` — `parseVector()`, `parseFactEmbeddings()`, `strArray()`, `extractJsonObject()`.
  - `src/features/retrieval/lib/matching.ts` — функция `cosine(a, b)`.
- **Ориентиры стиля извлечения фактов и реестра промптов:**
  - `src/scripts/chunking/case/llm-validating/config.ts` и `src/scripts/chunking/knowledge/llm-validating/config.ts` — формулировки системных промптов для атомарных фактов чанков (промпт извлечения фактов поста должен совпадать по стилю для высокого векторного сходства).
  - `src/features/prompts/config/prompt-files.config.ts` — реестр `VALIDATION_ENTRIES` (`docs/Info_ForGeneration/validation/...`).
- **Точки интеграции в пайплайн и retrieval:**
  - `src/features/pipeline/index.ts` и `src/features/pipeline/types.ts` — `executePipeline()`, формирование `finalBody`, `updateRun(runId, { status: "generated", ... })`, `emit({ type: "done" })`, `PipelineDeps`.
  - `src/features/pipeline/lib/zombie-guard.ts` — образец троттлированной фоновой SQL-очистки (`maybeSweepStaleRuns`).
  - `src/features/retrieval/config/retrieval.config.ts` — константа `DEPLETION_TAU = 0.7` (остаётся здесь, в `depletion` не переносится).
  - `src/features/retrieval/steps/recall/recall.ts`, `steps/depletion/depletion.ts`, `steps/spices/fact.ts`, `steps/spices/swipe.ts`, `steps/assemble/assemble.ts` (строка 45: у якоря в `RetrievalBundle.chunks` записан `type: "anchor", role: "anchor"`).
  - `src/features/generation/BodyGeneration/lib/pick-anchor.ts` — `pickAnchorByPillar()`.

---

## 2. Схема БД (ручная миграция по `docs/DB_MIGRATIONS.md`)

Добавить 5 enum-типов и 2 связанные модели в `prisma/schema.prisma` (по паттерну автономного `ValidationRun`: стоимость и ошибки хранятся на `DepletionRun` 1 раз на прогон, без дублирования на каждом чанке и без вмешательства в `PipelineRun.costs`):

- **Enum-типы:**
  - `DepletionTarget`: `dev | cron`
  - `DepletionRunStatus`: `done | failed`
  - `DepletionLedgerStatus`: `pending | committed | reverted`
  - `DepletionChunkRole`: `anchor | donor | spice`
  - `CooldownTier`: `none | soft | medium | high`

- **Модель `DepletionRun`** (1 строка на один запуск анализа; `pipelineRunId` **НЕ `@unique`**, чтобы поддерживать повторные перепрогоны):
  - `id String @id @default(cuid())`
  - `pipelineRunId String?` → FK на `PipelineRun.id` (`onDelete: SetNull`)
  - `target DepletionTarget` (`dev | cron`)
  - `status DepletionRunStatus` (`done | failed`)
  - `costs Json?` — строгий `StepCostsMap<"post_facts" | "embeddings" | "fact_judge">`
  - `stepErrors Json?` — строгий `StepErrorEntry<"post_facts" | "embeddings" | "fact_judge">[]`
  - `durationMs Int?`
  - `postFacts Json?` — `string[]` (извлечённые 5–12 фактов финального поста для аудита и калибровки)
  - `thresholdsSnapshot Json?` — снимок коэффициентов из `depletion.config.ts` на момент расчёта
  - `statsJson Json?` — `{ postFactsCount, coreChunksCount, spiceChunksCount, factsChecked, vectorRejected, sentToLlm, fullHits, partialHits }`
  - `createdAt DateTime @default(now())`
  - Связь: `ledgerEntries ChunkDepletionLedger[]`
  - Индексы: `@@index([pipelineRunId])`, `@@index([target, createdAt])`.

- **Модель `ChunkDepletionLedger`** (кэш-выписка предварительных списаний по чанкам):
  - `id String @id @default(cuid())`
  - `depletionRunId String?` → FK на `DepletionRun.id` (`onDelete: Cascade`)
  - `chunkId String` → FK на `Chunk.id` (`onDelete: Cascade`)
  - `pipelineRunId String?` → FK на `PipelineRun.id` (`onDelete: SetNull`)
  - `reviewSetId String?` — резерв под будущий Cron (без FK, `nullable`)
  - `postId String?` → FK на `Post.id` (`onDelete: SetNull`)
  - `target DepletionTarget` (`dev | cron`)
  - `role DepletionChunkRole` (`anchor | donor | spice`)
  - `plannedDelta Float` — рассчитанный износ чанка за этот прогон (`0` для `fact`/`swipe`)
  - `plannedFactsUsed Json?` — уровни фактов, сработавших в этом прогоне: `Record<string, 0.5 | 1>` (ключ — индекс факта `"0".."N-1"`, значение — `0.5` для `partial` или `1` для `full`; `null` для специй)
  - `plannedBundleHit Boolean`
  - `plannedCooldownTier CooldownTier` (`none | soft | medium | high`)
  - `plannedCooldownDays Int?` (`0 / 4 / 7 / 12` из конфига; `null` или `0` для `none`)
  - `plannedCooldownUntil DateTime?` (`null` для `none`)
  - `factMatches Json?` — диагностика по чанку: `{ bodySim, avgFactSim, bodyBonus, facts: [{ index, factSim, pairScore, bestPostFact, level, decision }] }`
  - `status DepletionLedgerStatus @default(pending)`
  - `expiresAt DateTime` (`createdAt + PENDING_LEASE_DAYS`)
  - `createdAt DateTime @default(now())`
  - `resolvedAt DateTime?`
  - Индексы: `@@index([pipelineRunId, status])`, `@@index([reviewSetId, status])`, `@@index([depletionRunId])` + в ручной SQL-миграции добавить partial index `(target, chunkId, reviewSetId) WHERE status = 'pending'`.

- **Обратные связи** добавить на `PipelineRun` (`depletionRuns`, `depletionLedger`), `Chunk` (`depletionLedger`) и `Post` (`depletionLedger`).

---

## 3. Архитектура, FSD и организация кода

### 3.1. Структура модуля `src/features/depletion/`

Создать изолированную FSD-фичу `src/features/depletion/` со строгим разделением ответственности:
- `config/depletion.config.ts` — все числовые коэффициенты, пороги, тиры cooldown и пути к `.md`-промптам (никаких магических чисел в логике):
  - `POST_FACTS_MIN = 5`, `POST_FACTS_MAX = 12`;
  - `W_FACT = 0.70`, `W_BODY = 0.30`;
  - `DEPLETION_PREFILTER_TAU = 0` *(порог шума стартово выключен `0`, чтобы при калибровке в чекер проходили все пары; сам фильтр в коде работает и включается сменой значения)*;
  - `MAX_CHECKER_CANDIDATES = 25`;
  - `FACT_LEVEL_WEIGHTS = { none: 0, partial: 0.5, full: 1.0 }`;
  - `PRESENCE_PENALTY_STEP = 0.03`, `DONOR_PRESENCE_PENALTY_CAP = 0.35`;
  - `BODY_HIGH_TAU = 0.78`, `BODY_HIGH_BONUS = 0.10`;
  - `COOLDOWN_TIERS` для ядра: `none` (`< 0.18` → `0` дн.), `soft` (`0.18..0.30` → `4` дн.), `medium` (`0.30..0.40` → `7` дн.), `high` (`≥ 0.40` → `12` дн.);
  - `SPICE_COOLDOWN_TIER = "soft"`, `SPICE_COOLDOWN_DAYS = 7`;
  - `PENDING_LEASE_DAYS = 21`, `EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS = 60_000`.
- `types/depletion.types.ts` — все типы и интерфейсы модуля (`DepletionTarget`, `FactUsageLevel`, `DepletionInput`, `DepletionDeps`, `DepletionOutput`, `CoreChunkForDepletion`, `ScoredFactCandidate`, `FactCheckVerdict`, `ChunkDepletionPlan`, `WeeklyCapacityReport`, `DepletionErrorStep`).
- `lib/`:
  - `prompts.ts` — чтение `.md`-файлов промптов напрямую с диска (`docs/Info_ForGeneration/validation/depletion/...`, без обращения к БД).
  - `math.ts` — чистые функции без БД/сети: двусторонний скоринг с однократным кэшированием `bodySim` на чанк, расчёт `factsRatio`, `presencePenalty`, `bodyBonus`, `plannedDelta`, выбор `cooldownTier` и расчёт `plannedCooldownUntil`.
  - `persist-depletion.ts` — транзакционная запись `DepletionRun` + `ChunkDepletionLedger` (`withDbRetry`), атомарный перевод предыдущих `pending`-строк того же `(pipelineRunId, target)` в `reverted`, а также `maybeClearExpiredCooldowns()`.
  - `capacity.ts` — чистая + DB-обёртка `checkWeeklyAnchorCapacity()` под недельную схему `4 разных пиллара + 3 повтора (из пилларов с наибольшим запасом) = 7 постов`.
- `steps/`:
  - `extract-post-facts.ts` — Шаг 2 (LLM-извлечение `5–12` фактов поста + Zod-валидация + честный `onCost`).
  - `embed-post.ts` — Шаг 3 (1 батч `embedBatch([finalBody, ...postFacts])` через `src/shared/lib/embed/` с `inputType = config.EMBEDDING_INPUT_TYPE` `"search_document"` и `onCost`).
  - `check-facts.ts` — Шаг 5 (слепой LLM-чекер пар с ответом `none | partial | full` + Zod-валидация + `onCost`).
- `index.ts` — оркестратор `runDepletionAnalysis(input, deps?)` + публичные экспорты.
- `scripts/run-depletion.ts` — CLI-точка входа `npm run depletion:run -- --runId=<id> [--target=dev|cron]` для ручного запуска / повторного перепрогона анализа по любому готовому `PipelineRun` из БД.

### 3.2. Изменения в существующих shared/config файлах

- `src/config/model-profiles.ts`: добавить новый кейс `"depletion_facts"` в `ModelCase`, `MODEL_CASES` и `BASE_CASES` (цепочка `[DS_1214, MISTRAL_NANO]`). В `GEMINI_CASES` и `CLAUDEHUB_CASES` не добавлять — кейс всегда идёт по дешёвой цепочке `base` независимо от `ModelProfile`.
- `src/shared/lib/costs.ts`: добавить `DEPLETION_COST_STEPS = ["post_facts", "embeddings", "fact_judge"] as const` и тип `DepletionCostStep`. Контракты `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS` и `MERGED_COST_STEPS` не менять.
- `src/shared/lib/step-errors.ts`: добавить `DepletionErrorStep = "post_facts" | "embeddings" | "fact_judge"` и `DepletionStepError = StepErrorEntry<DepletionErrorStep>`.
- `src/features/prompts/config/prompt-files.config.ts`: добавить в `VALIDATION_ENTRIES` 2 новых описания (`Depletion_Post_Facts_Prompt` и `Depletion_Fact_Checker_Prompt`, пути `docs/Info_ForGeneration/validation/depletion/...`). **Сид-скрипт `seed-validation-files.ts` НЕ запускать.**
- Создать 2 `.md`-файла промптов в `docs/Info_ForGeneration/validation/depletion/`:
  - `Depletion_Post_Facts_Prompt.md` — извлечение `5–12` атомарных фактов из `finalBody` в стиле `src/scripts/chunking/{case,knowledge}/llm-validating/config.ts` (строгий JSON `{ "facts": string[] }`, без воды и дублей, не выдумывать факты вне текста).
  - `Depletion_Fact_Checker_Prompt.md` — слепая проверка списка пар `P1..Pn` (`chunkFact` ↔ `bestPostFact`) с контекстом `finalBody`, ответ строгий JSON `{ "results": [{ "id": "P1", "level": "none" | "partial" | "full" }] }` с чёткими критериями отличия `none` (тема совпала, но факт другой или отрицание), `partial` (упомянут вскользь без деталей) и `full` (факт раскрыт с сутью/цифрами).
- `cosine(a, b)`: переиспользовать существующую реализацию (вынести в `src/shared/lib/math.ts` или `src/shared/lib/vector.ts` с реэкспортом из `src/features/retrieval/lib/matching.ts`, чтобы не нарушать границы FSD импортом `retrieval` из `depletion`).

### 3.3. Требования к комментариям
Комментировать **только** неочевидные инварианты и важные решения (например: почему реальный тип якоря читается из `Chunk`, а не из `RetrievalBundle.chunks`; почему `bodySim` вычисляется 1 раз на чанк; почему `DepletionRun` не откатывает `PipelineRun`). Не комментировать очевидные операции.

---

## 4. Подробный flow расчёта `runDepletionAnalysis`

### Вход и выход
- **Вход (`DepletionInput`):** `{ pipelineRunId: string; target: DepletionTarget; finalBody: string; bundleChunks?: ContextChunk[]; reviewSetId?: string | null }`. Если `bundleChunks` не передан (например, при вызове из CLI), функция читает `RetrievalBundle.chunks` (и при отсутствии `finalBody` — `PipelineRun.finalBody`) из БД по `pipelineRunId`.
- **Выход (`DepletionOutput`):** `{ depletionRunId, status: "done" | "failed", target, entriesCount, costs, stepErrors, durationMs }`.

### Пошаговое выполнение

1. **Загрузка и разбиение чанков бандла:**
   - Из `RetrievalBundle.chunks` извлекаем уникальные пары `(id, role)`.
   - Одним raw-запросом (или Prisma + raw для `chunkEmbedding::text`) загружаем из `Chunk` поля `id`, `type`, `facts`, `factEmbeddings`, `chunkEmbedding::text`, `bundleHits`, `depletion`.
   - **Инвариант типа якоря:** в `RetrievalBundle.chunks` у якоря `type = "anchor"`, поэтому реальный `ChunkType` (`case` | `knowledge`) всегда берётся из строки `Chunk`, а роль (`anchor` | `donor` | `spice`) — из `RetrievalBundle.chunks`.
   - Делим загруженные чанки на 3 группы:
     - **`coreChunks`**: `type ∈ { "case", "knowledge" }` (и якорь, и все доноры);
     - **`spiceChunks`**: `type ∈ { "fact", "swipe" }` — для них сразу формируется запись кэша: `role = "spice"`, `plannedDelta = 0`, `plannedFactsUsed = null`, `plannedBundleHit = true`, `plannedCooldownTier = "soft"`, `plannedCooldownDays = SPICE_COOLDOWN_DAYS`, `plannedCooldownUntil = now + SPICE_COOLDOWN_DAYS`;
     - **`best` / `audience`**: игнорируются, в `ChunkDepletionLedger` не попадают.
   - Если `coreChunks` пуст (краевой случай), шаги 2–5 пропускаются, пишутся только `spiceChunks` и `DepletionRun(status = "done")`.

2. **Шаг 2 — Извлечение атомарных фактов поста (`extract-post-facts.ts`):**
   - Читает `Depletion_Post_Facts_Prompt.md` с диска.
   - Вызывает `chatWithFallback` с `case: "depletion_facts"`, `responseFormat: "json"`, `temperature: 0`, `signal`, `onCost`.
   - Цикл до `RETRY_DEFAULTS.validateAttempts`: парсит JSON через `extractJsonObject()`, валидирует Zod-схемой (массив непустых уникальных строк длиной `POST_FACTS_MIN..POST_FACTS_MAX`, при >12 допустимо обрезать или просить повтор; при <1 — повтор).
   - Собирает `StepCostEntry` через `buildStepCostEntry({ totalCost, goodCost, model, fallback, attempts, durationMs })` для ключа `costs.post_facts`.

3. **Шаг 3 — Один батч-эмбеддинг поста и его фактов (`embed-post.ts`):**
   - Формирует массив `[finalBody, ...postFacts]`.
   - Вызывает `embedBatch(inputs, { model: config.EMBEDDING_MODEL, inputType: config.EMBEDDING_INPUT_TYPE, dims: config.EMBEDDING_DIM }, { signal, onCost })` (`inputType` строго `"search_document"`).
   - Разделяет результат: `postVec = vectors[0]`, `postFactVecs = vectors.slice(1)`.
   - Собирает `StepCostEntry` для ключа `costs.embeddings`.

4. **Шаг 4 — Двусторонняя векторная оценка в памяти (`lib/math.ts`):**
   - Внешний цикл по `c ∈ coreChunks`:
     - **Один раз на чанк** вычисляется `bodySim = c.chunkEmbedding ? cosine(postVec, c.chunkEmbedding) : null` и кэшируется для всех фактов этого чанка; пересчитывается только при переходе к следующему чанку.
     - Внутренний цикл по `i ∈ 0 .. c.facts.length - 1`:
       - если у факта нет вектора `c.factEmbeddings?.[i]` → пропускаем векторный скор (при наличии текста факта можно сразу добавить в кандидаты);
       - вычисляем `factSim = max_j cosine(c.factEmbeddings[i], postFactVecs[j])` по всем `5–12` фактам поста (без усреднения) и запоминаем `bestPostFact = postFacts[j*]`;
       - вычисляем двусторонний скор: `pairScore = bodySim !== null ? W_FACT * factSim + W_BODY * bodySim : factSim`;
       - если `pairScore < DEPLETION_PREFILTER_TAU` → помечаем как `vector_reject` (`level = "none"`), иначе добавляем в `candidates[]`.
     - Для диагностики считаем `avgFactSim` по проверенным фактам чанка (сохраняется вместе с `bodySim` в `factMatches`).
   - Сортируем `candidates[]` по `pairScore desc` и при превышении ограничиваем `MAX_CHECKER_CANDIDATES` (`25`).

5. **Шаг 5 — Слепой LLM-чекер уровней (`check-facts.ts`):**
   - Если `candidates.length === 0` → LLM не вызывается, `costs.fact_judge = buildStepCostEntry({ totalCost: 0, goodCost: 0, attempts: 0 })`.
   - Иначе читает `Depletion_Fact_Checker_Prompt.md` с диска и в одном вызове `chatWithFallback` (`case: "depletion_facts"`, `responseFormat: "json"`, `temperature: 0`, `signal`, `onCost`) передаёт:
     - `finalBody` (контекст для проверки перефразов и отрицаний);
     - слепой список пар `P1..Pn`: `{ id, chunkFact, postFact }` (без полных текстов чанков и без указания роли `anchor`/`donor`).
   - В цикле до `RETRY_DEFAULTS.validateAttempts` валидирует Zod-ответом наличие всех `P1..Pn` и допустимость `level ∈ { "none", "partial", "full" }`.
   - Пересечения разрешены: подтверждение факта для одного чанка не мешает подтвердить похожий факт у другого чанка.
   - Собирает `StepCostEntry` для ключа `costs.fact_judge`.

6. **Шаг 6 — Детерминированный расчёт `plannedFactsUsed`, `plannedDelta` и `cooldown` (`lib/math.ts`):**
   Для каждого `c ∈ coreChunks` (чистый расчёт за текущий прогон, без накопительного сложения с `Chunk.factsUsed`):
   - Для каждого факта `i`: `weight = FACT_LEVEL_WEIGHTS[level]` (`0 | 0.5 | 1.0`).
   - В `plannedFactsUsed` записываются только индексы с `weight > 0` (`Record<string, 0.5 | 1>`).
   - `factsRatio = c.facts.length > 0 ? sum(weights) / c.facts.length : 0` (guard от деления на `0`).
   - `presencePenalty`: для `role === "anchor"` → `PRESENCE_PENALTY_STEP` (`0.03`); для `role === "donor"` → `Math.min(DONOR_PRESENCE_PENALTY_CAP, (c.bundleHits + 1) * PRESENCE_PENALTY_STEP)` (потолок `0.35` ограничивает **только** штраф за `bundleHits`).
   - `bodyBonus`: если `bodySim !== null && bodySim >= BODY_HIGH_TAU` → `BODY_HIGH_BONUS` (`0.10`), иначе `0`. Начисляется **даже при 0 подтверждённых фактов** и добавляется поверх `presencePenalty`.
   - `plannedDelta = Math.min(1.0, round4(factsRatio + presencePenalty + bodyBonus))`.
   - Выбор `plannedCooldownTier` и `plannedCooldownDays` по `plannedDelta`:
     - `< 0.18` → `"none"`, `0` дн., `plannedCooldownUntil = null`;
     - `0.18 .. < 0.30` → `"soft"`, `4` дн.;
     - `0.30 .. < 0.40` → `"medium"`, `7` дн.;
     - `≥ 0.40` → `"high"`, `12` дн.

7. **Шаг 7 — Атомарная запись в БД и обработка сбоев (`lib/persist-depletion.ts`):**
   - **При успехе:** в одной транзакции (`withDbRetry(() => prisma.$transaction(...))`):
     1. перевести старые `pending`-строки `ChunkDepletionLedger` для того же `(pipelineRunId, target)` в `status = "reverted"`, `resolvedAt = now` (защита от дублей при повторном перепрогоне);
     2. создать `DepletionRun` (`status = "done"`, `costs`, `stepErrors`, `postFacts`, `thresholdsSnapshot`, `statsJson`, `durationMs`);
     3. создать все строки `ChunkDepletionLedger` (`status = "pending"`, `target`, `expiresAt = now + PENDING_LEASE_DAYS`).
     4. **Таблица `Chunk` не изменяется.**
   - **При падении Шага 2, 3 или 5:** перехватываем ошибку, фиксируем `StepErrorEntry` через `createStepError({ step, error, fatal: true, attempts, model })`, сохраняем `DepletionRun(status = "failed", costs, stepErrors, durationMs)`, **в `ChunkDepletionLedger` ничего не пишем** и возвращаем `{ status: "failed", ... }` без падения `PipelineRun`.

---

## 5. Изменения в `retrieval`, `pickAnchorByPillar` и `maybeClearExpiredCooldowns`

В этой итерации `retrieval` и `pickAnchorByPillar` **не читают `ChunkDepletionLedger`** (чтение кэша `depletionOverlay` будет подключено позже), но приводятся в порядок жёсткие SQL-фильтры по таблице `Chunk`:

1. **Мягкое обнуление истёкших `cooldown` (`lib/persist-depletion.ts` → `maybeClearExpiredCooldowns()`):**
   - Троттлированная функция (аналог `maybeSweepStaleRuns()` в `zombie-guard.ts`, cooldown `60_000` мс), обёрнутая в `withDbRetry`, не роняющая вызывающий код при ошибке (`console.warn`):
     - в `ChunkDepletionLedger`: обнуляет `"plannedCooldownUntil" = NULL` там, где `status = 'pending' AND "plannedCooldownUntil" IS NOT NULL AND "plannedCooldownUntil" <= NOW()`, и переводит в `reverted` записи с `status = 'pending' AND "expiresAt" <= NOW()`.
2. **`recallCore` (`src/features/retrieval/steps/recall/recall.ts`):**
   - Вынести жёсткие фильтры прямо в SQL `WHERE` **до `LIMIT RECALL_K` и до `CORE_TOP_K = 8`**:
     - `id != ${profile.id}` (якорь не занимает слот среди 8 доноров);
     - `depletion <= ${DEPLETION_TAU}`;
     - `("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`.
3. **`selectFact` и `selectSwipe` (`src/features/retrieval/steps/spices/{fact,swipe}.ts`):**
   - Добавить в SQL `WHERE`: `AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`.
   - `selectBest` и `selectAudience` не менять.
4. **`filterDepletion` (`src/features/retrieval/steps/depletion/depletion.ts`):**
   - Ограничить проверку строго ядром: отсекать по `DEPLETION_TAU` только `case` и `knowledge`, остальные типы пропускать без проверки.
5. **`pickAnchorByPillar` (`src/features/generation/BodyGeneration/lib/pick-anchor.ts`):**
   - Добавить в SQL `WHERE`: `AND depletion <= ${DEPLETION_TAU}` и `AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`.
   - Убрать тихий fallback на исчерпанные чанки: если подходящих свежих строк `0` — выбрасывать типизированную ошибку `NoAvailableAnchorError(pillar)`.
   - Поведение при ручном `anchorOverride` в `runPipeline`: `pickAnchorByPillar` не вызывается, выбранный якорь используется независимо от его `depletion`/`cooldownUntil`, а доноры и специи отбираются по общим правилам `retrieval`.
6. **Проверка запаса недели (`src/features/depletion/lib/capacity.ts` → `checkWeeklyAnchorCapacity()`):**
   - Читает число свежих доступных чанков ядра (`depletion <= DEPLETION_TAU` и без активного `cooldownUntil`) по 4 пилларам и проверяет, хватает ли запаса на недельную схему `4 разных пиллара + 3 повтора (из пилларов с наибольшим запасом) = 7 постов`; возвращает структурированный отчёт `{ ok, byPillar, deficitPillars, maxWeeklyPosts }`.

---

## 6. Встройка в `runPipeline` (`src/features/pipeline/`)

- В `src/features/pipeline/types.ts`: добавить в `PipelineDeps` опциональный DI-хук `runDepletion?: typeof runDepletionAnalysis` (для изоляции существующих unit-тестов пайплайна без БД/LLM; по аналогии с `warmupPromptCache`: если передан мок `deps.createRun` без `deps.runDepletion`, пост-шаг Depletion пропускается).
- В `src/features/pipeline/index.ts` (`executePipeline`):
  - Сразу после успешного `updateRun(runId, { status: "generated", finalTitle, finalBody, ... })` и **ДО `emit({ type: "done", ... })`** (до закрытия HTTP-потока) вызвать `runDepletionAnalysis({ pipelineRunId: runId, target: source === "cron" ? "cron" : "dev", finalBody, bundleChunks: bundle.chunks }, { signal: deps.signal })` внутри `try/catch` (чтобы любая непредвиденная ошибка не сорвала уже успешный `PipelineRun` и не заблокировала `done`).
  - Если `PipelineRun` упал на любом предыдущем шаге — `runDepletionAnalysis` не вызывается.
  - Фронтенд и SSE-контракт `/dev` в этой итерации не изменяются.

---

## 7. Верификация реализации (минимум для агента)

**В этой итерации агент НЕ пишет тестовый сьют для `Depletion` и НЕ запускает калибровку порогов.** Обязательный минимум проверок после написания кода:
1. Применить ручную миграцию БД по `docs/DB_MIGRATIONS.md`, выполнить `prisma format`, `prisma validate`, `prisma generate`, проверить таблицы `DepletionRun` и `ChunkDepletionLedger` и partial index в БД.
2. Убедиться, что сид `ValidationFiles` **не** запускался, а оба `.md`-файла лежат в `docs/Info_ForGeneration/validation/depletion/` и читаются с диска.
3. Прогнать `npm run typecheck` и существующие тесты затронутых модулей (`npm run test:retrieval`, `npm run test:pipeline`), убедившись, что ничего не сломано (при необходимости поправить только сломанные моки/контракты существующих тестов).
