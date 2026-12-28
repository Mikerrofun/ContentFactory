> **Статус: НЕ РЕАЛИЗОВАНО (план ревизии и внедрения учёта стоимости эмбеддингов, `rerank` и `Depletion`, 28.12.2026).**
> **Связан с:** [DepletionPlan.md](./DepletionPlan.md) (Этап 3), [StatisticsPlanAFeature.md](../02-Statistics/feature/StatisticsPlanAFeature.md) (строгий контракт `StepCostEntry`), [StatisticsPlanBFeature.md](../02-Statistics/feature/StatisticsPlanBFeature.md) (роллапы статистики).

---

# План `EmbeddingCostsRecon`: учёт стоимости эмбеддингов, `rerank` и `Depletion`

**Главная цель:** закрыть «слепые зоны» в FinOps-учёте — найти все места, где система вызывает платные не-чат эндпоинты (`/embeddings` и `/rerank`), вынести клиент эмбеддингов на уровень `src/shared/lib/`, научить его и `rerank` честно возвращать стоимость (`cost / goodCost / wastedCost`) и встроить учёт этих затрат в `PipelineRun` и в автономный `DepletionRun` без смешивания контуров.

---

## 1. Полная ревизия (Recon) текущих вызовов в коде

Аудит `src/**` на 28.12.2026 показал **4 точки** платных не-чат вызовов (векторы и реранкер):

| # | Где вызывается | Эндпоинт и модель | Когда вызывается | Учитывается ли цена сейчас? | Проблема |
|---|---|---|---|---|---|
| 1 | `src/features/retrieval/lib/rerank.ts` → `steps/rerank/rerank.ts` (`rerankCore`) | OpenRouter `/rerank` · `cohere/rerank-5-fast` (`OPENROUTER_API_KEY`) | **На лету в каждом `runPipeline`** (шаг `bundle`) | ❌ **НЕТ** | `rerank()` возвращает только `RerankHit[]`; `usage.cost` игнорируется, в `PipelineRun.costs` не попадает |
| 2 | `src/features/depletion/` *(новый, Этап 3)* | OpenRouter `/embeddings` · `qwen/qwen3-embedding-8b` (`OPENROUTER_API_KEY_EMBEDING`) | **На лету после каждого `runPipeline`** (векторы предложений `finalBody`) | ❌ **НЕТ** (новый шаг) | Нужен автономный учёт `DepletionRun.costs.embeddings` (+ `fact_judge`) |
| 3 | `src/scripts/chunking/embed.ts` | OpenRouter `/embeddings` · `qwen/qwen3-embedding-8b` | Оффлайн при индексации новых чанков (`chunkEmbedding`) | ❌ **НЕТ** | `embedBatch()` живёт внутри `src/scripts/chunking/`, не парсит `usage.cost` |
| 4 | `src/scripts/chunking/{case,knowledge}/llm-validating/run.ts` | OpenRouter `/embeddings` · `qwen/qwen3-embedding-8b` | Оффлайн при генерации 5 фактов чанков ядра (`factEmbeddings`) | ❌ **НЕТ** | Тот же клиент `embedBatch()` без `cost` |

> **Проверка `retrieval` и `eval`:**
> - В `retrieval` (`profile.ts`, `recall.ts`, `spices/*.ts`) эмбеддинги **не вызываются на лету** — читаются готовые `chunkEmbedding` и `factEmbeddings` из БД. Единственный платный вызов на шаге `bundle` — это **`rerank` (`cohere/rerank-5-fast`)**.
> - В `eval` (`src/features/retrieval/eval/index.ts`) сейчас вызывается только LLM-судья (`Eval_Judge_Prompt`), цена которого уже пишется в `PipelineRun.costs.eval`. Если на этапе `eval` или `bundle` появятся дополнительные векторные вызовы на лету, они будут автоматически проходить через единый shared-клиент ниже и суммироваться в `StepCostEntry`.

---

## 2. Архитектура решения (3 независимых блока)

### Блок 1. Единый shared-клиент эмбеддингов (`src/shared/lib/embed/`)

Переносим клиент из `src/scripts/chunking/lib/embed/openrouter.ts` на уровень `src/shared/lib/embed/` (по границам FSD; в `src/scripts/chunking/lib/embed/` остаётся тонкий реэкспорт, чтобы не сломать существующие скрипты чанкинга):

- **Контракт ответа `EmbedBatchResult`:**
  ```ts
  export interface EmbedBatchResult {
    vectors: number[][];
    model: string;
    cost: number;         // фактический USD из OpenRouter usage.cost (или расчёт по fallback-тарифу)
    promptTokens: number; // из usage.prompt_tokens / total_tokens
  }
  ```
- **Честный учёт ретраев (`onCost`):**
  - `embedBatch(texts, req, opts?: { signal?: AbortSignal; onCost?: (cost: number) => void })` принимает `onCost` и `signal` (по аналогии с `src/shared/lib/llm/openrouter.ts`).
  - При каждом ответе OpenRouter, содержащем `usage.cost` (или `usage.prompt_tokens`), `onCost` вызывается до проверок длины ответа — сгоревшие при ретраях вызовы честно уходят в `wastedCost`, принятый ответ — в `goodCost`.
  - Fallback-тариф для `qwen/qwen3-embedding-8b` задаётся в одном месте (на случай, если провайдер вернул `usage.prompt_tokens`, но не вернул `usage.cost`).
- **Оффлайн-скрипты чанкинга (`embed.ts`, `case/knowledge llm-validating`):**
  - Просто суммируют `res.cost` и выводят итоговый расход USD в лог/отчёт запуска.

---

### Блок 2. Учёт `rerank` (и будущих on-the-fly векторов) в `PipelineRun.costs`

Сейчас в `PipelineRun.costs` 7 шагов: `eval`, `cleaned`, `drafts`, `judge`, `regeneration`, `punctuation`, `title` (`src/shared/lib/costs.ts` → `PIPELINE_COST_STEPS`). Затраты `rerank` (`cohere/rerank-5-fast`) на шаге `bundle` нигде не фиксируются.

**Как встраиваем:**
1. В `src/features/retrieval/lib/rerank.ts`:
   - расширить `OpenRouterRerankResponse` полем `usage?: { cost?: number; total_tokens?: number; prompt_tokens?: number }` (и проверкой fallback-тарифа `cohere/rerank-5-fast`);
   - возвращать `RerankResult { hits: RerankHit[]; cost: number; model: string }` (с поддержкой `onCost` при ретраях).
2. В `src/features/retrieval/steps/rerank/rerank.ts` (`rerankCore`):
   - аккумулировать `totalCost` (через `onCost`), `goodCost` (0 при degrade на MMR-порядок, иначе `res.cost`), `attempts`, `durationMs`, `model`, `degraded`.
   - возвращать метаданные наверх в `BundleResult` (`bundle.rerankCost?: StepCostEntry`).
3. **Куда пишем в `PipelineRun.costs`:**
   - **Вариант А (рекомендуемый — суммирование в `eval` или отдельный ключ `bundle`):**
     - **Подвариант А1 (самый чистый, без изменения состава шагов `eval`):** добавить ключ **`"bundle"`** в `PIPELINE_COST_STEPS` (`src/shared/lib/costs.ts`) и `MERGED_COST_STEPS` + подпись в `PIPELINE_STEP_LABELS` (`statistics.config.ts`) + инкремент `ROLLUP_SCHEMA_VERSION` (`3 → 4`). Тогда на шаге 1 `runPipeline` (`bundle`) `recordCost(runId, "bundle", buildStepCostEntry(...))` честно фиксирует `rerank` (и любые будущие векторы шага `bundle`) отдельным шагом в `PipelineRun.costs` и в Статистике!
     - **Подвариант А2 (если не хочется добавлять новый шаг `bundle`):** суммировать `bundle.rerankCost` в `PipelineRun.costs.eval` (как «стоимость отбора и оценки бандла»). Минус: смешивает две разные модели (`cohere/rerank-5-fast` и `DS_1214` судьи) в одном `StepCostEntry.model`, что исказит Радар моделей в Статистике.
   - **Рекомендация:** **Подвариант А1 (`bundle` в `PIPELINE_COST_STEPS`)** — полностью сохраняет чистоту атрибуции моделей в Радаре Статистики (`cohere/rerank-5-fast` видно отдельно, `DS_1214` в `eval` видно отдельно) и готовит место под любые будущие on-the-fly эмбеддинги в `retrieval`/`eval` (если в `eval` добавятся векторы, они суммируются в `eval` через тот же `StepCostEntry` / `slots`).

---

### Блок 3. Автономный учёт стоимости `Depletion` (`DepletionRun.costs`)

По утверждённому решению `Depletion` — **надстройка над `PipelineRun`, а не его часть**, поэтому его расходы **не пишутся в `PipelineRun.costs`** (точно так же, как `ValidationRun.costs` хранится автономно от `PipelineRun.costs`).

- **Контракт в `src/shared/lib/costs.ts`:**
  ```ts
  export const DEPLETION_COST_STEPS = ["embeddings", "fact_judge"] as const;
  export type DepletionCostStep = (typeof DEPLETION_COST_STEPS)[number];
  ```
- **Что пишется в `DepletionRun.costs`:**
  - `embeddings`: `StepCostEntry` (`cost`, `goodCost`, `wastedCost`, `model: "qwen/qwen3-embedding-8b"`, `attempts`, `durationMs`) — стоимость батч-эмбеддинга предложений `finalBody` (+ будущих пересчётов по `Post.final`);
  - `fact_judge`: `StepCostEntry` (`cost`, `goodCost`, `wastedCost`, `model`, `fallback`, `attempts`, `durationMs`) — стоимость вызова LLM серой зоны (`0 / 0 / 0`, если серая зона пуста).
- **Единая совместимость со Статистикой:**
  - `DepletionRun.costs` читается теми же чистыми функциями `normalizeStepCostsMap(raw, DEPLETION_COST_STEPS)` и `sumStepCostBreakdown(raw)` без единого нового парсера.
  - Когда на следующем этапе добавим карточку Depletion в Статистику, расходы Depletion можно будет показывать отдельной строкой рядом с `PipelineRun` + `ValidationRun` — без смешивания и без потери ни одного цента.

---

## 3. Порядок реализации (чек-лист)

1. **`src/shared/lib/embed/`:** перенести `openrouter.ts` + `types.ts` из `src/scripts/chunking/lib/embed/`, добавить парсинг `usage.cost` / `usage.prompt_tokens`, fallback-тариф, `onCost`, `signal` и unit-тесты. Оставить реэкспорт в `chunking/lib/embed/` и вывести суммарную цену в логах скриптов чанкинга.
2. **`src/shared/lib/costs.ts`:** добавить `DEPLETION_COST_STEPS` (и `"bundle"` в `PIPELINE_COST_STEPS` / `MERGED_COST_STEPS` после финального подтверждения Подварианта А1 vs А2).
3. **`src/features/retrieval/` + `src/features/pipeline/`:** добавить чтение `usage.cost` в `rerank.ts`, проброс `rerankCost` из `rerankCore` → `BundleResult` → `recordPipelineRunCost` в `runPipeline`.
4. **`src/features/statistics/`:** добавить подпись `"bundle"` в `PIPELINE_STEP_LABELS` / `ERROR_STEP_LABELS`, обновить `ROLLUP_SCHEMA_VERSION` (`3 → 4`), проверить `rollup-builder` и `test:statistics`.
5. **`src/features/depletion/`:** подключить `embedBatch` (`onCost`) и кейс `depletion_facts` (`onCost`) к записи `DepletionRun.costs` (`embeddings` + `fact_judge`).

---

## 4. Открытые микро-уточнения перед кодом

- Подтвердить для `rerank` в `PipelineRun.costs`: **Подвариант А1** (отдельный шаг `"bundle"` в `PIPELINE_COST_STEPS` + чистый Радар моделей) или **Подвариант А2** (суммирование в `"eval"`).
- Проверить живым 1-запросным smoke-тестом формат поля `usage.cost` в ответах OpenRouter для `qwen/qwen3-embedding-8b` (`/embeddings`) и `cohere/rerank-5-fast` (`/rerank`), чтобы зафиксировать точные fallback-тарифы, если OpenRouter где-то отдаёт только `prompt_tokens`.
