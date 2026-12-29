> **Статус: РЕАЛИЗОВАНО (28.12.2026; подготовительный план ДО Этапа 3 `Depletion`; актуальное описание — [EmbeddingCostsReconFeature.md](./feature/EmbeddingCostsReconFeature.md)).**
> **Граница плана:** этот план относится **строго к изменениям до `Depletion`** — централизация не-чат моделей (`embedding` и `rerank`) в едином конфиге, вынос клиента эмбеддингов в `src/shared/lib/embed/`, таймауты (`timeoutMs` + `signal`) и fallback-транспорт, учёт стоимости `rerank` и его ошибок деградации в существующем контуре (`retrieval`, `PipelineRun.costs.eval`, `PipelineRun.stepErrors`, `statistics`, `chunking`). Всё, что касается `DepletionRun`, расчёта износа и `ChunkDepletionLedger`, живёт отдельно в [DepletionPlan.md](./DepletionPlan.md).

---

# План `EmbeddingCostsRecon`: централизация `embedding` / `rerank`, транспорт и учёт стоимости (до `Depletion`)

**Главная цель:** убрать «слепые зоны» в стоимости не-чат вызовов OpenRouter (`/embeddings` и `/rerank`), собрать конфигурацию этих моделей в едином источнике правды проекта, вынести клиент эмбеддингов в `shared` с честным транспортом (`timeoutMs`, `signal`, `provider`/fallback, `onCost`) и записывать цену `rerank` в существующий шаг `PipelineRun.costs.eval` через `slots` — без создания нового шага в пайплайне и без подключения `Depletion`.

---

## 1. Контекст проекта (что изучить перед началом)

Перед правками исполнителю нужно открыть только перечисленные ниже файлы — они задают фактические контракты и границы проекта:

- **`src/config/model-profiles.ts`**, **`src/config/model-profiles-manifest.ts`**, **`src/config/model-registry.ts`** — единый источник правды по моделям, маршрутам OpenRouter (`ProviderRoute`), резервным тарифам (`ModelPricing`), таймаутам и клиентскому манифесту. **Критично:** чат-кейс `ModelCase = "retrieve"` здесь **уже занят** под LLM-судью EvalKit (`retrieve: "Eval · EvalKit"`), его нельзя переназначать под `rerank`.
- **`src/config/env.ts`** — переменные `OPENROUTER_API_KEY`, `OPENROUTER_API_KEY_EMBEDING`, `OPENROUTER_BASE_URL`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `EMBEDDING_INPUT_TYPE`.
- **`src/shared/lib/llm/config.ts`** и **`src/shared/lib/llm/llm.ts`** — принятые в проекте паттерны таймаутов (`DEFAULT_STREAM_TTFT_MS`), перебора моделей/провайдеров (`MODEL_PROVIDER_MAX_ATTEMPTS`), вызова `onCost` на каждую попытку (включая сгоревшие) и работы с `AbortSignal`.
- **`src/shared/lib/net/with-retry.ts`** — общий `withRetry`, `RetryableError`, `isRetryableStatus`, `isRetryableError`, `RETRY_DEFAULTS`.
- **`src/shared/lib/costs.ts`** — строгий контракт `StepCostEntry` (`cost / goodCost / wastedCost`, уже существующее поле `slots`), `buildStepCostEntry`, `normalizeStepCostEntry`, `PIPELINE_COST_STEPS`, `MERGED_COST_STEPS`. (Примечание: комментарий над полем `slots` сейчас ограничивает его `drafts` — нужно актуализировать.)
- **`src/shared/lib/step-errors.ts`** и **`src/shared/lib/error-codes/`** — строгий контракт `StepErrorEntry` / `PipelineStepError`, существующий `PipelineErrorStep = "bundle"`, `createStepError`, `classifyStepError`, справочник `ERROR_CATALOG`.
- **`src/scripts/chunking/lib/embed/`** (`index.ts`, `types.ts`, `openrouter.ts`, `hash.ts`, `store.ts`) — текущий клиент эмбеддингов, запертый внутри скриптов чанкинга и не возвращающий цену/токены; не имеет `timeoutMs`, `signal` и `onCost`.
- **`src/scripts/chunking/embed.ts`**, **`src/scripts/chunking/case/llm-validating/run.ts`**, **`src/scripts/chunking/knowledge/llm-validating/run.ts`** — единственные текущие вызыватели `embedBatch()`.
- **`src/features/retrieval/config/models.config.ts`**, **`src/features/retrieval/lib/rerank.ts`**, **`src/features/retrieval/lib/retry.ts`**, **`src/features/retrieval/steps/rerank/rerank.ts`**, **`src/features/retrieval/types/retrieval.types.ts`**, **`src/features/retrieval/index.ts`** — текущий `rerank` (`cohere/rerank-5-fast`, захардкожен локально, без `usage.cost`, без `timeoutMs`/`signal`, деградация на MMR сейчас только пишется в `console.error`).
- **`src/features/retrieval/eval/index.ts`** — выход `EvalResult` (`cost`, `goodCost`, `wastedCost`, `judgeModel`, `fallback`, `attempts`, `durationMs`).
- **`src/features/pipeline/index.ts`** и **`src/features/pipeline/lib/pipeline-run.ts`** — вызов `retrieve` → `eval`, запись `recordPipelineRunCost` (атомарный JSONB-merge, перезаписывающий ключ шага целиком), сбор и сохранение `stepErrors` с паттерном `fatal: false` (как на `punctuation`).
- **`src/features/statistics/lib/rollup-builder.ts`** (около строки 494) и **`src/features/statistics/lib/rollup-merger.ts`** (около строки 684) — в `rollup-builder.ts` разбор `entry.slots` для Радара моделей сейчас ограничен условием `step === "drafts"`; в `rollup-merger.ts` захардкожен `slice(0, 4)` для вставки `"validation"`. Так как новый шаг не добавляется, `rollup-merger.ts` остаётся нетронутым.

---

## 2. Ревизия (Recon) текущих вызовов

| # | Где вызывается | Эндпоинт и модель | Когда работает | Текущее состояние |
|---|---|---|---|---|
| 1 | `src/features/retrieval/lib/rerank.ts` → `steps/rerank/rerank.ts` (`rerankCore`) | OpenRouter `/rerank` · `cohere/rerank-5-fast` (`OPENROUTER_API_KEY`) | На лету в каждом `runPipeline` (шаг `bundle`) | `usage.cost` теряется; нет `timeoutMs`, `signal`, `provider`/fallback-цепочки; деградация не попадает в `stepErrors` |
| 2 | `src/scripts/chunking/embed.ts` | OpenRouter `/embeddings` · `qwen/qwen3-embedding-8b` (`OPENROUTER_API_KEY_EMBEDING`) | Оффлайн при индексации `chunkEmbedding` | `embedBatch` внутри `scripts/chunking`, без `cost`, `timeoutMs`, `signal`, `onCost` |
| 3 | `src/scripts/chunking/{case,knowledge}/llm-validating/run.ts` | OpenRouter `/embeddings` · `qwen/qwen3-embedding-8b` (`OPENROUTER_API_KEY_EMBEDING`) | Оффлайн при генерации `factEmbeddings` | Тот же `embedBatch` без цены и таймаутов |
| 4 | `src/features/retrieval/eval/` (`evalRetrieve`) | LLM-судья (`Eval_Judge_Prompt`), кейс `ModelCase = "retrieve"` | На лету в каждом `runPipeline` (шаг `eval`) | Цена LLM уже пишется в `PipelineRun.costs.eval`; эмбеддингов на лету сейчас нет |

В `retrieval` (`profile.ts`, `recall.ts`, `spices/*.ts`, `dedup.ts`, `mmr.ts`, `eval/proxy.ts`) векторы **только читаются из БД** и сравниваются в `pgvector`/JS — API-вызовов там нет.

---

## 3. Архитектурные решения и ограничения

1. **Единый реестр моделей без ломки чат-профилей.**
   Конфигурация `embedding` и `rerank` выносится **в отдельную секцию не-чат моделей внутри `src/config/model-profiles.ts`** (не в `MODEL_CASES` / `BASE_CASES` / `GEMINI_CASES` / `CLAUDEHUB_CASES`). Это сохраняет все существующие границы:
   - чат-кейс `"retrieve"` остаётся за `Eval · EvalKit`;
   - профили `gemini` и `claudehub` не пытаются направлять `/embeddings` и `/rerank` на Google AI Studio или ClaudeHub;
   - переиспользуются существующие типы `ProviderRoute` и `ModelPricing` (для не-чат моделей `outputPricePerMTok` равен `0` или используется только `inputPricePerMTok` — см. §6 про неопределённости).
   - в `src/config/model-profiles-manifest.ts` добавляется read-only представление этой секции (отдельным экспортом рядом с `MODEL_PROFILE_MANIFEST`, не ломая существующие карточки `RunLauncher`).
   - `src/features/retrieval/config/models.config.ts` перестаёт хардкодить `"cohere/rerank-5-fast"` и читает спецификации из `model-profiles.ts` + `env.ts` (либо остаётся тонким адаптером).

2. **Асимметрия fallback-политики для `rerank` и `embedding`.**
   - **`rerank`:** безопасен fallback и по **провайдерам** (`provider: { order, allow_fallbacks }`), и по **цепочке моделей** (`models: [primary, fallback, ...]`). При отказе одной модели или исчерпании попыток транспорт переходит к следующей модели в цепочке.
   - **`embedding`:** fallback безопасен **только по провайдерам** (`provider: { order, allow_fallbacks }`) при фиксированной модели (`config.EMBEDDING_MODEL`, по умолчанию `qwen/qwen3-embedding-8b`). Подмена на другую модель эмбеддингов в рантайме **запрещена**, потому что векторы разных моделей несовместимы с уже проиндексированными `Chunk.chunkEmbedding` / `Chunk.factEmbeddings` (`EMBEDDING_DIM = 4096`).

3. **Честный аналог `TTFT` для не-SSE JSON-эндпоинтов.**
   `/embeddings` и `/rerank` возвращают обычный JSON, а не SSE-стрим токенов, поэтому по-токенного `Idle`-таймаута и `ReasoningLoopDetector` там физически нет. Эквивалентом `TTFT` выступает **per-attempt `timeoutMs`** (объединённый через `AbortSignal` с внешним `signal` вызывающего шага). При таймауте попытка прерывается и трактуется как ретраящаяся / триггер fallback на следующего провайдера/модель, а классификатор переводит ошибку в соответствующий `ErrorCode` (`timeout_step` / `network_error` — переиспользовать `classifyStepError`).

4. **Учёт `rerank` без создания нового шага пайплайна (`eval.slots`).**
   - Список `PIPELINE_COST_STEPS` и `MERGED_COST_STEPS` в `src/shared/lib/costs.ts`, `CostStep` в `src/features/pipeline/events.ts` и `rollup-merger.ts` (`slice(0, 4)`) **не меняются** — в пайплайне остаётся 7 собственных шагов.
   - Цена `rerank` пишется в существующий ключ **`PipelineRun.costs.eval`** через уже имеющееся поле **`StepCostEntry.slots`** с двумя слотами: `"rerank"` (из `bundle`) и `"judge"` (из `eval`).
   - Родительский `eval` всегда хранит сумму слотов с сохранением инварианта `cost === goodCost + wastedCost`.
   - В `src/features/statistics/lib/rollup-builder.ts` снимается ограничение `if (step === "drafts")` при обходе `entry.slots` — любые шаги пайплайна со слотами передают в Радар моделей каждый слот с его фактической моделью (`cohere/rerank-5-fast` и модель судьи EvalKit учитываются отдельно, не смешиваясь).

5. **Ошибки деградации `rerank` в `PipelineRun.stepErrors`.**
   - `rerankCore` по-прежнему **не роняет** пайплайн при отказе реранкера и деградирует на MMR-порядок.
   - Но вместо одного `console.error` он возвращает структурированные сведения об ошибке (`rerankError`), и `runPipeline` добавляет запись `createStepError({ step: "bundle", ..., fatal: false })` в `PipelineRun.stepErrors` (переиспользуя существующие `PipelineErrorStep = "bundle"` и `ERROR_STEP_LABELS.bundle`).
   - Если `rerank` сработал штатно, запись в `stepErrors` не создаётся (даже если были внутренние ретраи — их цена и `attempts` видны в `slots.rerank`).

---

## 4. Описание потоков данных (Flow)

### 4.1. Конфигурация не-чат моделей (`model-profiles.ts` + `model-profiles-manifest.ts`)
1. В `src/config/model-profiles.ts` описывается отдельная секция спецификаций для не-чат операций (`embedding`, `rerank`):
   - `apiKeyEnv` (`OPENROUTER_API_KEY_EMBEDING` для `embedding`, `OPENROUTER_API_KEY` для `rerank`);
   - `baseUrl` (из `config.OPENROUTER_BASE_URL` / env);
   - `models`: для `rerank` — упорядоченный список `[primary, ...fallbacks]` (если запасная модель задана); для `embedding` — модель из `config.EMBEDDING_MODEL` (единая для всего индекса);
   - `modelsMeta` / `pricing` и `provider` (`ProviderRoute: { order, allow_fallbacks }`) на каждую модель (переиспользование `ModelDefinition` или подмножества с `provider` + `pricing`);
   - `timeoutMs` (дефолтный таймаут ожидания ответа на попытку; базовое значение опирается на константы из `src/shared/lib/llm/config.ts` или явную константу не-чат транспорта).
2. В `src/config/model-profiles-manifest.ts` формируется отдельный read-only манифест не-чат моделей (модели, тарифы, `timeoutMs`, без ключей) для единого обзора и будущих UI-экранов.
3. Существующие экспорты `MODEL_PROFILES`, `MODEL_PROFILE_MANIFEST`, `MODEL_REGISTRY` и реэкспорт `src/config/model-registry.ts` продолжают работать без изменения контрактов.

### 4.2. Общий клиент эмбеддингов (`src/shared/lib/embed/`)
1. Из `src/scripts/chunking/lib/embed/` в `src/shared/lib/embed/` переносится только транспортная (не привязанная к чанкам и БД) часть:
   - типы запроса, опций (`signal`, `onCost`, `timeoutMs`) и результата (`vectors`, `model`, `cost`, `promptTokens`, `attempts`);
   - клиент OpenRouter `/embeddings` с отправкой `provider`-маршрута из конфига (если задан), комбинированием внешнего `signal` и per-attempt `timeoutMs`;
   - парсинг `usage`: если `usage.cost` пришёл как конечное неотрицательное число — берём его; иначе вычисляем по `usage.prompt_tokens` (или `total_tokens`) и `pricing` модели из конфига;
   - **честный `onCost`:** колбэк вызывается сразу после чтения JSON-ответа, **до** проверок `json.error` / длины `data` / пустого `embedding`, чтобы сгоревшие попытки при ретраях попадали в `wastedCost`, а принятая попытка — в `goodCost`;
   - ретраи выполняются через существующий `withRetry` (`src/shared/lib/net/with-retry.ts`); таймаут одной попытки и сетевые/5xx/429 ошибки — ретраятся, внешняя отмена (`signal.aborted`) — пробрасывается сразу без повторов.
2. В `src/scripts/chunking/lib/embed/` остаётся тонкий реэкспорт `embedBatch` и типов для обратной совместимости (БД-функции `store.ts` и `hash.ts` остаются в `chunking/lib/embed/`).
3. Три оффлайн-скрипта (`embed.ts`, `case/llm-validating/run.ts`, `knowledge/llm-validating/run.ts`) переводятся на `embedBatch` из `src/shared/lib/embed/`: суммируют `cost` (включая сгоревшие попытки через `onCost`) и печатают итоговый расход USD в отчёт/лог запуска.

### 4.3. Транспорт `rerank` с таймаутами, fallback-цепочкой и учётом цены
1. **`src/features/retrieval/lib/rerank.ts`:**
   - Читает спецификацию `rerank` (модели, `provider`-маршруты, `pricing`, `timeoutMs`, `apiKeyEnv`, `baseUrl`) из `src/config/model-profiles.ts` (через `retrieval/config/models.config.ts`).
   - Расширяет разбор ответа OpenRouter `/rerank` полем `usage` (`cost`, `prompt_tokens`, `total_tokens`).
   - Выполняет запрос с `AbortSignal` (внешний `signal` + per-attempt `timeoutMs`), передаёт `provider` в тело запроса (если задан в конфиге модели).
   - Вызывает `onCost` сразу после получения JSON-ответа (до проверки `results`), используя `usage.cost` либо fallback-расчёт по `pricing`.
   - Возвращает результат с `hits`, `cost`, `model`, `promptTokens` (а на уровне раннера цепочки — ещё `attempts`, `fallback`, `durationMs`).
2. **`src/features/retrieval/steps/rerank/rerank.ts` (`rerankCore`):**
   - Получает опциональный `signal` (прокидывается из `BundleInput` → `retrieveBundle` → `rerankCore`).
   - Проходит по цепочке моделей `[primary, ...fallbacks]` из конфига: на каждую модель выполняет ограниченные попытки через `withRetry` (аналогично `MODEL_PROVIDER_MAX_ATTEMPTS`, чтобы не зациклиться на упавшей модели), аккумулируя `totalCost` через `onCost`, `attempts` и `durationMs`.
   - **Если запрос отменён внешним `signal`:** не деградирует молча, а пробрасывает отмену наверх (чтобы `runPipeline` корректно зафиксировал отмену/таймаут шага).
   - **При успехе:** вычисляет `goodCost = res.cost`, `wastedCost = totalCost - goodCost`, выставляет `fallback = (индекс модели > 0)` и возвращает `rerankCost` (`StepCostEntry`) вместе с отсортированными/ответированными кандидатами.
   - **При полном сбое всех моделей/попыток (degrade):** возвращает исходный MMR-порядок, `rerankCost` с `goodCost = 0` и `wastedCost = totalCost` (если хоть одна попытка вернула `usage`), а также `rerankError` (`error`, `message`, `attempts`, `model`).
   - **Если `rerank` отключён (`enabled === false`) или `targets.length === 0`:** не создаёт фиктивный `rerankCost` и `rerankError`.
3. **`src/features/retrieval/index.ts` и `types/retrieval.types.ts`:**
   - В `BundleInput` добавляется опциональный `signal?: AbortSignal`.
   - В `BundleResult` добавляются опциональные `rerankCost?: StepCostEntry` и `rerankError?: RerankErrorMeta`.

### 4.4. Запись `rerankCost` и `rerankError` в `runPipeline` (поток `bundle → eval → statistics`)
1. **После шага `bundle`:**
   - В `retrieve` передаётся `signal: deps.signal`.
   - Если `bundle.rerankError` присутствует → в `stepErrors` добавляется `createStepError({ step: "bundle", error, message, fatal: false, attempts, model })`.
   - Если `bundle.rerankCost` присутствует → **сразу** вызывается `recordCost(runId, "eval", evalEntryWithRerankOnly)` с `slots: { rerank: bundle.rerankCost }` и суммарной тройкой, равной `rerankCost`. Это гарантирует, что цена `rerank` не потеряется, даже если сам шаг `eval` (или сборка промпта перед ним) упадёт.
2. **После шага `eval`:**
   - Формируется `judgeSlot` (`StepCostEntry`) из результата `evalRetrieve` (как сейчас строится запись `eval`).
   - Если `bundle.rerankCost` был, собирается итоговый `eval` с `slots: { rerank: bundle.rerankCost, judge: judgeSlot }`, где `cost / goodCost / wastedCost` — сумма обоих слотов (пересчитывается через `buildStepCostEntry` для строгого инварианта `cost === goodCost + wastedCost`), `durationMs` — сумма длительностей или `judge.durationMs` (не смешивать, зафиксировать явно: у каждого слота свой `durationMs`, у родителя `eval` — сумма `rerank.durationMs + judge.durationMs`), `model` родителя — модель судьи `EvalKit` (для читабельности), `fallback` — `Boolean(judgeSlot.fallback || rerankSlot.fallback)`, `attempts` — сумма `attempts` слотов.
   - Если `bundle.rerankCost` не было (`rerank` выключен или нечего ранжировать) — в `eval` пишется только плоская запись судьи (как раньше) либо `slots: { judge: judgeSlot }`. Рекомендуется писать плоскую запись, если слот ровно один и это не `rerank`, чтобы не менять привычный вид записи при выключенном `rerank`.
   - Если `evalRetrieve` вернул `null` (EvalKit выключен) или упал с исключением до возврата `cost` — уже записанный после `bundle` `slots.rerank` остаётся в БД нетронутым (мы не перезаписываем `eval` пустым объектом).
3. **Агрегация в Статистике (`src/features/statistics/lib/rollup-builder.ts`):**
   - Убирается проверка `step === "drafts"` при обходе `entry.slots`: для любого шага пайплайна с непустым `entry.slots` каждый слот со своим `model` отдельно попадает в `bucket.modelsJson` через `addModelCall`.
   - `rollup-merger.ts`, `PIPELINE_COST_STEPS`, `MERGED_COST_STEPS`, `PIPELINE_STEP_LABELS` и `events.ts` **не меняются**.
   - `ROLLUP_SCHEMA_VERSION` менять не обязательно (форма `stepsJson` и `modelsJson` не изменяется; исторические прогоны без `eval.slots` продолжат читаться как раньше по `entry.model`).

---

## 5. Организация кода и правила оформления

- **Типы и интерфейсы** размещаются в предназначенных для них файлах:
  - общие типы не-чат спецификаций моделей — в `src/config/model-profiles.ts` (рядом с `ModelDefinition`, `ProviderRoute`, `ModelPricing`);
  - типы клиента эмбеддингов (`EmbedRequest`, `EmbedBatchOptions`, `EmbedBatchResult`, и т.д.) — в `src/shared/lib/embed/types.ts`;
  - расширение `BundleInput`, `BundleResult`, `RerankErrorMeta` — в `src/features/retrieval/types/retrieval.types.ts`;
  - типы ответа/ошибок `rerank` — в `src/features/retrieval/lib/rerank.ts` (или `types/`, как уже принято в `retrieval/lib/`).
- **Конфигурация отдельно от бизнес-логики:** модели, `provider`-маршруты, `pricing`, `apiKeyEnv` и `timeoutMs` живут в `src/config/model-profiles.ts`; транспорт в `src/shared/lib/embed/` и `src/features/retrieval/lib/rerank.ts` не содержит захардкоженных ID моделей, тарифов и таймаутов.
- **Границы FSD:** `src/shared/lib/embed/` не импортирует `prisma`, `src/features/*` или `src/scripts/*`; `src/scripts/chunking/lib/embed/` переиспользует `src/shared/lib/embed/` через реэкспорт; `src/features/retrieval/` не импортирует `src/features/pipeline/` или `src/features/depletion/`.
- **Не дублировать существующие утилиты:** переиспользовать `withRetry` / `RetryableError` / `isRetryableStatus` (`src/shared/lib/net/with-retry.ts`), `buildStepCostEntry` / `roundUsd` (`src/shared/lib/costs.ts`), `createStepError` / `classifyStepError` (`src/shared/lib/step-errors.ts`, `src/shared/lib/error-codes/`), `DEFAULT_STREAM_TTFT_MS` / `MODEL_PROVIDER_MAX_ATTEMPTS` (или рядом объявленный общий дефолт).
- **Комментарии:** писать только для неочевидных инвариантов и решений (например: почему у `embedding` запрещён fallback на другую модель; почему `onCost` вызывается до проверки ответа; почему `rerank` пишется в `eval.slots` до запуска судьи; почему не-SSE запросы используют per-attempt `timeoutMs` вместо `Idle`). Не комментировать очевидный код.

---

## 6. Явные неопределённости (уточнить перед или в начале реализации)

1. **Фактический формат `usage` от OpenRouter** для `qwen/qwen3-embedding-8b` (`/embeddings`) и `cohere/rerank-5-fast` (`/rerank`): приходит ли `usage.cost` напрямую или только `usage.prompt_tokens` / `search_units` / `total_tokens`. Уточняется одним коротким smoke-запросом на каждый эндпоинт перед фиксацией fallback-тарифов в `model-profiles.ts`.
2. **Точный fallback-тариф `cohere/rerank-5-fast` и `qwen/qwen3-embedding-8b`** (и список допустимых OpenRouter `provider.order` для них) — в текущем коде проекта этих значений нет; нельзя выдумывать цифры без сверки с OpenRouter.
3. **Точная запасная модель для `rerank`** — остаётся ли цепочка пока из одной модели `[cohere/rerank-5-fast]` (с fallback только по провайдерам) или добавляется вторая модель-кандидат. Архитектура должна поддерживать массив из 1+ моделей в обоих случаях.
4. **Значения `timeoutMs`** для `embedding` и `rerank`: стартовый ориентир (например, `45_000` мс как `DEFAULT_STREAM_TTFT_MS` для `embedding` и меньше для `rerank`), конкретные пороги стоит проверить на фактической латентности smoke-прогона.

---

## 7. Порядок реализации

1. **Smoke-проверка OpenRouter** (1 запрос `/embeddings` и 1 запрос `/rerank`) — зафиксировать реальный формат `usage`, фактические тарифы и допустимые провайдеры.
2. **`src/config/model-profiles.ts` + `src/config/model-profiles-manifest.ts`:** добавить секцию не-чат моделей (`embedding`, `rerank`) с `apiKeyEnv`, `models`, `provider`, `pricing`, `timeoutMs` и read-only манифестом (не трогая существующий кейс `"retrieve"`).
3. **`src/shared/lib/embed/`:** вынести транспорт эмбеддингов (`types.ts`, `openrouter.ts`, `index.ts`) с `timeoutMs`, `signal`, `provider`, парсингом `usage.cost`/fallback-тарифом и `onCost` на каждую попытку; оставить реэкспорт в `src/scripts/chunking/lib/embed/`.
4. **`src/scripts/chunking/`:** переключить `embed.ts`, `case/llm-validating/run.ts`, `knowledge/llm-validating/run.ts` на общий `embedBatch` и вывести суммарную стоимость в логи.
5. **`src/features/retrieval/`:** подключить конфиг не-чат моделей в `config/models.config.ts` и `lib/rerank.ts`, добавить `timeoutMs`, `signal`, `provider`, парсинг `usage.cost`/fallback и `onCost`; в `steps/rerank/rerank.ts` реализовать проход по цепочке моделей, учёт `goodCost`/`wastedCost`, проброс `rerankCost` и `rerankError` (и проброс отмены `signal`) через `BundleInput` / `BundleResult`.
6. **`src/features/pipeline/index.ts`:** передавать `deps.signal` в `retrieve`, записывать `bundle.rerankError` в `stepErrors` (`step: "bundle"`, `fatal: false`), сохранять `slots.rerank` в `PipelineRun.costs.eval` сразу после `bundle` и объединять с `slots.judge` после `eval` без затирания при `eval === null` / сбое.
7. **`src/shared/lib/costs.ts` и `src/features/statistics/lib/rollup-builder.ts`:** актуализировать комментарий у `StepCostEntry.slots` и снять ограничение `step === "drafts"` при агрегации слотов в `modelsJson`.

---

## 8. Минимальное тестирование (в конце реализации)

Ограничиться точечными unit-проверками основного сценария и критических граничных случаев (без новой тестовой инфраструктуры):

1. **`src/shared/lib/embed/` (unit):**
   - парсинг прямого `usage.cost` vs fallback по `prompt_tokens` и `pricing`;
   - сгоревшая попытка при ретрае (напр. невалидная длина ответа / 5xx) учитывается через `onCost`, успешная — возвращается в `EmbedBatchResult.cost`;
   - прерывание по `timeoutMs` (как ретраящаяся ошибка) и немедленная остановка при внешнем `signal.aborted`.
2. **`rerankCore` / `rerank` (unit):**
   - штатный проход возвращает `rerankCost` (`goodCost === cost`, `wastedCost === 0`, `fallback: false`);
   - переход на вторую модель в цепочке помечает `fallback: true`, а сгоревшая стоимость первой модели попадает в `wastedCost`;
   - полный отказ всех моделей даёт degrade на MMR-порядок, `goodCost === 0`, заполненный `rerankError`;
   - внешний `signal.aborted` пробрасывается, а не маскируется под degrade.
3. **`runPipeline` (расширение существующих тестов pipeline):**
   - запись `slots.rerank` сразу после `bundle` сохраняется, если `eval` упал или вернул `null`;
   - при успешных `bundle` и `eval` итоговый `PipelineRun.costs.eval` содержит оба слота (`rerank` и `judge`) с точным инвариантом `cost === goodCost + wastedCost`;
   - при `bundle.rerankError` в `stepErrors` появляется запись `step: "bundle"`, `fatal: false` с валидным `ErrorCode`.
4. **`rollup-builder` (расширение существующих тестов statistics):**
   - `PipelineRun.costs.eval` с `slots: { rerank, judge }` агрегирует обе модели отдельно в `modelsJson` и не искажает `totalCost` / `goodCost` / `wastedCost`.
5. **Команды проверки:** `npm run typecheck`, `npm run test:retrieval`, `npm run test:pipeline`, `npm run test:statistics`.
