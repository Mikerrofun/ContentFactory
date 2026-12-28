---

**Дата:** 28.12.2026
**Теги:** #features #embeddings #rerank #costs #openrouter #retrieval #pipeline #statistics #depletion-prep
**Связанные документы:** [EmbeddingCostsReconPlan.md](../EmbeddingCostsReconPlan.md) · [DepletionPlan.md](../DepletionPlan.md) · [StatisticsPlanBFeature.md](../../02-Statistics/feature/StatisticsPlanBFeature.md)

---

# Централизация `embedding` / `rerank`, честный транспорт и учёт стоимости (подготовка до Этапа 3 `Depletion`)

## 1. Зачем

До этого изменения не-чат вызовы OpenRouter (`/embeddings` и `/rerank`) были «слепой зоной» системы:

- **Потеря стоимости:** `/rerank` в каждом прогоне `runPipeline` отбрасывал `usage.cost`, а `/embeddings` в оффлайн-скриптах чанкинга не возвращал ни цену, ни токены.
- **Разрозненная конфигурация:** `cohere/rerank-5-fast` был захардкожен в `src/features/retrieval/config/models.config.ts`, без `provider`-маршрутов, резервных тарифов и запасной модели.
- **Отсутствие таймаутов и отмены:** оба клиента делали голый `fetch()` без per-attempt `timeoutMs` и без внешнего `AbortSignal`.
- **Невидимая деградация `rerank`:** при отказе реранкера `rerankCore` только писал в `console.error` и молча возвращал MMR-порядок — в `PipelineRun.stepErrors` не было следа.
- **Запертый клиент эмбеддингов:** `embedBatch` жил внутри `src/scripts/chunking/lib/embed/`, что мешало переиспользовать его в рантайме (и в будущих модулях вне скриптов чанкинга).

Реализация закрывает эти пробелы **без создания нового шага пайплайна**, без переназначения чат-кейса `ModelCase = "retrieve"` (занят под LLM-судью EvalKit) и **без подключения `Depletion`** (`DepletionRun`, `ChunkDepletionLedger`, `src/features/depletion/`).

---

## 2. Где/что уже было

Реализация встроена поверх существующих контрактов проекта без дублирования утилит:

- **`src/config/model-profiles.ts` и `src/config/model-profiles-manifest.ts`** — единый источник правды по моделям, `ProviderRoute`, `ModelPricing` и клиентскому манифесту для `RunLauncher.tsx`.
- **`src/shared/lib/costs.ts`** — строгий контракт `StepCostEntry` (`cost / goodCost / wastedCost` + `slots`), `buildStepCostEntry()`, `PIPELINE_COST_STEPS` (7 шагов) и `MERGED_COST_STEPS`.
- **`src/shared/lib/step-errors.ts` и `src/shared/lib/error-codes/`** — `PipelineErrorStep = "bundle"`, `createStepError()`, `classifyStepError()` и `ERROR_CATALOG`.
- **`src/shared/lib/net/with-retry.ts`** — `withRetry()`, `RetryableError`, `isRetryableStatus()`, `RETRY_DEFAULTS`.
- **`src/shared/lib/llm/llm.ts` и `src/shared/lib/llm/openrouter.ts`** — эталонные паттерны вызова `onCost` на каждую попытку (включая сгоревшие), разделения `goodCost`/`wastedCost` и обработки `AbortSignal`.
- **`src/features/statistics/lib/rollup-builder.ts`** — уже умел разворачивать `entry.slots` в Радар моделей, но был ограничен условием `step === "drafts"`.

---

## 3. Архитектура и слои

```text
Config Layer (client-safe, без @/config/env)
├── src/config/model-profiles.ts
│   └── NON_CHAT_MODELS { embedding, rerank } + getNonChatModelSpec()
└── src/config/model-profiles-manifest.ts
    └── NON_CHAT_MODEL_MANIFEST (read-only представление без имён env-ключей)

Shared Transport Layer (без Prisma / features / scripts)
└── src/shared/lib/embed/
    ├── types.ts        — EmbedRequest, EmbedUsage, EmbedBatchOptions, EmbedBatchResult
    ├── openrouter.ts   — embedBatch() + resolveEmbedUsageCost()
    └── index.ts

Offline Chunking Consumers
├── src/scripts/chunking/lib/embed/{types,openrouter}.ts  — тонкие реэкспорты из shared
├── src/scripts/chunking/embed.ts
├── src/scripts/chunking/case/llm-validating/run.ts
└── src/scripts/chunking/knowledge/llm-validating/run.ts

Retrieval Layer
├── src/features/retrieval/config/models.config.ts  — адаптер над NON_CHAT_MODELS.rerank
├── src/features/retrieval/lib/rerank.ts            — rerank() + resolveRerankUsageCost()
├── src/features/retrieval/steps/rerank/rerank.ts   — rerankCore(): цепочка моделей, cost, degrade/abort
├── src/features/retrieval/types/retrieval.types.ts — RerankErrorMeta, BundleInput.signal, BundleResult.rerank{Cost,Error}
└── src/features/retrieval/index.ts                 — проброс signal, возврат rerankCost/rerankError

Pipeline & Statistics Layer (без новых шагов и без правки events.ts / rollup-merger.ts)
├── src/features/pipeline/types.ts                  — retrieve({ anchorId, trace, signal })
├── src/features/pipeline/index.ts                  — ранний slots.rerank, слияние slots.{rerank,judge}, stepErrors[bundle]
├── src/shared/lib/costs.ts                         — обновлён комментарий к StepCostEntry.slots
└── src/features/statistics/lib/rollup-builder.ts   — разбор entry.slots для всех шагов (снято step === "drafts")
```

---

## 4. Ключевые архитектурные решения

### 4.1. Отдельная секция `NON_CHAT_MODELS` вместо расширения `MODEL_CASES`
Конфигурация `embedding` и `rerank` вынесена **вне** `MODEL_CASES` / `BASE_CASES` / `GEMINI_CASES` / `CLAUDEHUB_CASES`:
- чат-кейс `ModelCase = "retrieve"` остаётся закреплён за LLM-судьёй `Eval · EvalKit`;
- профили `gemini` и `claudehub` не пытаются маршрутизировать `/embeddings` и `/rerank` на Google AI Studio или ClaudeHub;
- `model-profiles.ts` и `model-profiles-manifest.ts` **не импортируют `@/config/env`**, поэтому остаются клиент-безопасными для `RunLauncher.tsx`.
- `timeoutMs` заданы явно (`45_000` для `embedding`, `30_000` для `rerank`), без импорта `src/shared/lib/llm/config.ts`, чтобы избежать циклической зависимости (`llm/config.ts` сам импортирует `PROVIDER_MAX_TOKENS_CAP` из `model-profiles.ts`).

### 4.2. Асимметричная fallback-политика
- **`embedding` (`qwen/qwen3-embedding-8b`):** fallback разрешён **только по провайдерам** (`allowModelFallback: false`). Смена модели в рантайме запрещена, иначе новые векторы будут несовместимы с уже проиндексированными `Chunk.chunkEmbedding` / `Chunk.factEmbeddings` (`EMBEDDING_DIM = 4096`). Из трёх endpoint'ов OpenRouter выбраны `["primeintellect/bf16", "deepinfra/us"]` (\$0.01/1M tok); более дорогой `siliconflow/fp8` (\$0.04/1M tok) отсечён через `allow_fallbacks: false`.
- **`rerank` (`cohere/rerank-5-fast` → `cohere/rerank-5-pro`):** безопасен fallback и по провайдерам, и по цепочке моделей (`allowModelFallback: true`). В качестве резервной модели выбрана `cohere/rerank-5-pro` (\$0.05/1M tok, ctx 32 768, endpoint `cohere`) — обе модели тарифицируются за токены и не требуют отдельной ветки per-request биллинга.

### 4.3. Канонические ID моделей в одном формате
В живом ответе OpenRouter `/rerank` возвращает внутренний алиас `"rerank-v5.0-fast"` вместо запрошенного `"cohere/rerank-5-fast"`. Чтобы не дробить метрики в Радаре моделей и сохранять соответствие с `NON_CHAT_MODELS`, транспорт **всегда возвращает канонический ID модели из запроса** (`cohere/rerank-5-fast` / `cohere/rerank-5-pro`) — по всему контуру (конфиг, `RerankResponse.model`, `StepCostEntry.model`, `stepErrors`, `modelsJson`, тесты).

### 4.4. Per-attempt `timeoutMs` + внешний `AbortSignal` (аналог `TTFT` для не-SSE)
`/embeddings` и `/rerank` отдают обычный JSON, а не SSE-стрим, поэтому по-токенного `Idle`-таймаута и детектора циклов там нет. Вместо этого каждая попытка получает локальный `AbortController` с таймером `timeoutMs`, объединённый с внешним `signal` через `AbortSignal.any(...)`:
- **внешняя отмена (`signal.aborted`)** немедленно пробрасывает `AbortError` без повторов и **не** маскируется в `rerankCore` под деградацию на MMR;
- **таймаут попытки** превращается в `RetryableError(..., 408)` и инициирует ретрай / переход на следующую модель в цепочке.

### 4.5. Честный `onCost` до проверки тела ответа
В обоих клиентах (`embedBatch` и `rerank`) разбор `usage` и вызов `onCost(cost)` происходят **сразу после `res.json()`, до проверок `json.error`, длины `data`, пустого `embedding` или пустого `results`**. Невалидные ответы тела (длина `data`, пустой вектор, пустой `results`) выбрасываются как `RetryableError`:
- сгоревшие попытки попадают в `totalCost` (и затем в `wastedCost`);
- принятая попытка возвращается в `EmbedBatchResult.cost` / `RerankResponse.cost` (`goodCost`).

**Расхождение форматов `usage` (подтверждено smoke-прогоном 28.12.2026):**
- `/embeddings` возвращает `usage.prompt_tokens`, `usage.total_tokens` и `usage.cost`;
- `/rerank` возвращает `usage.total_tokens` и `usage.cost` (без `prompt_tokens`).

Поэтому обе функции расчёта (`resolveEmbedUsageCost` / `resolveRerankUsageCost`) берут прямой `usage.cost`, а при его отсутствии считают резервную стоимость по `prompt_tokens ?? total_tokens` и `pricing.inputPricePerMTok`. Внутренний `withRetry` живёт внутри `embedBatch`, поэтому из трёх скриптов чанкинга внешний `withRetry` удалён (иначе вышло бы 3×3 = 9 попыток).

### 4.6. Учёт `rerank` в `PipelineRun.costs.eval.slots` без нового шага
- `PIPELINE_COST_STEPS`, `MERGED_COST_STEPS`, `CostStep` в `events.ts` и `slice(0, 4)` в `rollup-merger.ts` **не менялись** (в пайплайне осталось 7 собственных шагов).
- Сразу после шага `bundle` `runPipeline` записывает в `PipelineRun.costs.eval` объект с `slots: { rerank: bundle.rerankCost }`. Это гарантирует сохранность цены `rerank`, даже если `eval` вернёт `null`, будет отменён или упадёт.
- После `eval`, если судья вернул числовой `cost`, формируется `judgeSlot`:
  - при наличии `bundle.rerankCost` оба слота объединяются в `slots: { rerank, judge }` через `buildStepCostEntry` (строгий инвариант `cost === goodCost + wastedCost`, `durationMs` и `attempts` суммируются, `fallback = judge.fallback || rerank.fallback`, родительский `model` остаётся моделью судьи для читабельности);
  - при выключенном `rerank` (или пустом пуле ядра) `eval` пишется плоской записью судьи, как раньше;
  - при `evaluation === null` или исключении из `eval` повторный `recordCost(runId, "eval", ...)` не вызывается — ранний `slots.rerank` остаётся в БД.
- При полной деградации `rerankCore` возвращает `rerankCost` с `goodCost = 0` и `wastedCost = totalCost` (даже при `totalCost = 0`, чтобы сохранить `attempts` и `durationMs`), а также `rerankError`. `rerankCost` не создаётся только при `enabled === false` или `targets.length === 0`.

### 4.7. Прозрачная деградация в `PipelineRun.stepErrors` и Радаре моделей
- При наличии `bundle.rerankError` `runPipeline` добавляет запись `createStepError({ step: "bundle", error, message, fatal: false, attempts, model })` в `stepErrors`. При штатном успехе (включая внутренние ретраи и fallback на `cohere/rerank-5-pro`) запись в `stepErrors` не создаётся — ретраи и `fallback: true` видны в `eval.slots.rerank`.
- В `rollup-builder.ts` снята проверка `step === "drafts"` при обходе `entry.slots`. Теперь любой шаг со слотами отдаёт каждую модель в `bucket.modelsJson` отдельно — `cohere/rerank-5-fast`, `cohere/rerank-5-pro` и модель судьи EvalKit не смешиваются, а `totalCost / goodCost / wastedCost` не искажаются. `ROLLUP_SCHEMA_VERSION` менять не потребовалось.

---

## 5. Потоки данных

```text
[Offline Chunking]
  embed.ts / {case,knowledge}/llm-validating/run.ts
        │  embedBatch(texts, req, { onCost })
        ▼
  src/shared/lib/embed/openrouter.ts
        │  POST /embeddings (model=req.model, provider=[primeintellect/bf16, deepinfra/us], allow_fallbacks=false)
        │  per-attempt timeoutMs=45s + AbortSignal + withRetry(3)
        │  usage.cost (fallback: prompt_tokens/total_tokens × $0.01/1M) → onCost() ДО валидации тела
        ▼
  EmbedBatchResult { vectors, model, cost, promptTokens, attempts }  +  лог итогового cost USD

[Online Pipeline]
  runPipeline(pillar, deps)
        │  retrieve({ anchorId, trace, signal: deps.signal })
        ▼
  retrieveBundle → rerankCore(profile.text, mmr, { signal })
        │  цепочка: cohere/rerank-5-fast ($0.02/1M) → cohere/rerank-5-pro ($0.05/1M)
        │  на каждую модель: maxAttemptsPerModel=2, timeoutMs=30s, provider=[cohere]
        │  onCost() ДО проверки results; model нормализуется к каноническому ID запроса
        ├── [signal.aborted] → rethrow AbortError
        ├── [ok]             → { chunks, rerankCost (goodCost = res.cost, wastedCost = total - good) }
        └── [all failed]     → { chunks: mmr, rerankCost (goodCost = 0, wastedCost = total), rerankError }
        ▼
  runPipeline после bundle:
        ├── if bundle.rerankError → stepErrors.push(createStepError({ step: "bundle", fatal: false, ... }))
        └── if bundle.rerankCost  → recordCost(runId, "eval", { ...rerankSlot, slots: { rerank } })
        ▼
  runPipeline после eval:
        ├── if evaluation === null / throw → ранний slots.rerank остаётся нетронутым
        └── if typeof evaluation.cost === "number":
              ├── has rerankCost → recordCost(runId, "eval", { sum, slots: { rerank, judge } })
              └── no  rerankCost → recordCost(runId, "eval", judgeSlot)
        ▼
  rollup-builder.ts:
        └── для каждого step ∈ PIPELINE_COST_STEPS: если есть entry.slots → addModelCall() по каждому слоту
```

---

## 6. Проверка и фактические данные OpenRouter

Сверено 28.12.2026 живым smoke-запросом (по 1 на `/embeddings` и `/rerank`) и метаданными `GET /models/.../endpoints`:

| Операция | Модель (канонический ID) | Роль | Endpoint / `provider.order` | Тариф OpenRouter (fallback) | `timeoutMs` | `maxAttemptsPerModel` |
|---|---|---|---|---|---|---|
| `/embeddings` | `qwen/qwen3-embedding-8b` | единственная | `primeintellect/bf16`, `deepinfra/us` (`allow_fallbacks: false`) | \$0.01 / 1M prompt tok | `45_000` | `3` |
| `/rerank` | `cohere/rerank-5-fast` | primary | `cohere` (`allow_fallbacks: false`) | \$0.02 / 1M total tok | `30_000` | `2` |
| `/rerank` | `cohere/rerank-5-pro` | fallback | `cohere` (`allow_fallbacks: false`) | \$0.05 / 1M total tok | `30_000` | `2` |

Покрытие минимальными тестами:
- `src/shared/lib/embed/__tests__/embed.test.ts` — `usage.cost` vs fallback по токенам, сгоревшая попытка через `onCost`, per-attempt `timeoutMs` и мгновенная отмена по `signal.aborted`.
- `src/features/retrieval/__tests__/retrieval.test.ts` — штатный `rerankCost`, fallback на вторую модель (`fallback: true`, сгоревшая цена в `wastedCost`), полная деградация (`goodCost: 0`, `rerankError`), проброс `AbortError`, ранний `onCost` на пустом `results`, нормализация внутреннего алиаса `rerank-v5.0-fast` к каноническому `cohere/rerank-5-fast`.
- `src/features/pipeline/__tests__/pipeline.test.ts` — сохранность `slots.rerank` при падении/`null` на `eval`, объединение `slots: { rerank, judge }` с инвариантом `cost === goodCost + wastedCost`, запись `rerankError` в `stepErrors` (`step: "bundle"`, `fatal: false`).
- `src/features/statistics/__tests__/rollup-builder-merger.test.ts` — раздельная агрегация моделей из `eval.slots` в `modelsJson` без искажения сумм.
