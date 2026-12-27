---

**Дата:** 27.12.2026
**Теги:** #features #statistics #telemetry #costs #error-codes

---

## 1. Зачем

До реализации Подэтапа 2A (`StatisticsPlanA`) телеметрия прогонов фиксировала только суммарную стоимость шага (`StepCostEntry.cost`) и свободный текст ошибки (`StepErrorEntry.message`), а прогоны не имели компактного хэша конфигурации промптов. Из-за этого для системы статистики (Подэтап 2B) невозможно было:

- отделить полезные расходы (`goodCost`) от потерь на ретраи, обрезки, провалы гвардов и упавшие шаги (`wastedCost`);
- надёжно группировать сбои пайплайна и валидации по машинным кодам ошибок без парсинга свободного текста на лету;
- агрегировать качество и бюджет прогонов по конкретному набору версий всех 32 промпт-файлов (`promptConfigHash`);
- опираться на строгие контракты БД без наслоения адаптеров обратной совместимости для исторических прогонов.

Функциональность переводит телеметрию `PipelineRun` и `ValidationRun` на строгие контракты: единый справочник из 17 кодов ошибок (`ErrorCode` / `ERROR_CATALOG`), обязательный `StepErrorEntry.code`, обязательную тройку стоимости `cost / goodCost / wastedCost` на всех 14 платных шагах (7 шагов пайплайна + 7 подэтапов валидации), индексируемую колонку `PipelineRun.promptConfigHash` и удаление legacy-адаптеров чтения старых форматов.

## 2. Где/что уже было

Реализация опирается на инфраструктуру, заложенную в `BeforeLearning` (Этап 0):

- **Транспорт LLM (`src/shared/lib/llm/llm.ts`, `openrouter.ts`, `reasoning-loop.ts`)** — `chatWithFallback` уже вызывает `onCost` ровно один раз на каждую потраченную попытку (включая сгоревшие провайдерные ретраи, пустые ответы и обрезки `finish_reason="length"`), а в возвращаемом `ChatResult.cost` отдаёт стоимость только одного победившего вызова. Класс `ReasoningLoopError` уже различает фазу зацикливания через поле `phase: "reasoning" | "content"`.
- **Классификатор транзиентных ошибок БД (`src/shared/lib/net/db-retry.ts`)** — переиспользуется существующая функция `isTransientDbError()`; повторная реализация проверки Prisma/Postgres-кодов не потребовалась.
- **Run-scoped кэш промптов (`src/shared/lib/prompt-cache.ts`)** — `warmupPromptCacheAndSnapshot()` уже собирает `PromptSnapshot` (`{ generation, validation }`) до старта шагов пайплайна.
- **Разделение хранения `PipelineRun` и `ValidationRun`** — цены и ошибки 7 собственных шагов пайплайна пишутся атомарным JSONB-merge в `PipelineRun.{costs, stepErrors}`, а 7 плоских подэтапов валидации — автономно в `ValidationRun.{costs, stepErrors}`.
- **Слой чтения прогонов (`run-from-db.ts`, `from-db.ts`, `store.ts`, `aggregations.ts`)** — уже существовали точки сведения `PipelineRun` + `ValidationRun` для Dev Workbench и аналитики.

## 3. Архитектура

Функциональность состоит из четырёх слоёв в границах FSD: чистые контракты и классификатор в `src/shared/lib/`, запись телеметрии в оркестраторах этапов, колонка хэша в `PipelineRun` и строгие читатели в `pipeline-run` и `analytics`.

```
Telemetry Foundation (2A)
├── Error Classification (src/shared/lib/error-codes/)
│   ├── types.ts        — ErrorCode (17 кодов), ErrorGroup (6 групп), ErrorTone, ErrorCatalogItem
│   ├── catalog.ts      — ERROR_CATALOG, ERROR_CODES, isValidErrorCode(), getErrorMeta()
│   └── classify.ts     — classifyStepError() + formatErrorMessage()
├── Strict Contracts (src/shared/lib/)
│   ├── step-errors.ts  — StepErrorEntry<S> (обязательный code), createStepError(), normalizeStepErrors()
│   ├── costs.ts        — StepCostEntry (cost / goodCost / wastedCost), buildStepCostEntry(),
│   │                     sumStepCostBreakdown(), строгие DB-парсеры и отдельные FlatStepCosts-хелперы
│   └── prompt-cache.ts — computePromptConfigHash(snapshot) → 12-hex SHA-256
├── Step Producers (14 платных шагов + error writers)
│   ├── Pipeline        — eval, regeneration, punctuation, title, zombie-guard, createPipelineRun()
│   ├── Generation      — cleaned, drafts (слоты "1"|"2"|"3"), judge (2 попарных вызова)
│   └── Validation      — analyst, 5 x2-чекеров (плоский StepCostEntry), synthesizer
└── Strict Consumers
    ├── pipeline-run    — чтение PipelineRun.finalTitle/finalBody и FlatStepCosts без legacy-реконструкции
    └── analytics       — агрегации по PIPELINE_COST_STEPS и VALIDATION_COST_STEPS без fallback на validation
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `classifyStepError` | Детерминированная классификация ошибки в `ErrorCode` | `unknown` → `ErrorCode` | `ReasoningLoopError`, `isTransientDbError()` |
| `createStepError` | Фабрика строгого `StepErrorEntry<S>` | `CreateStepErrorInput<S>` → `StepErrorEntry<S>` | `classifyStepError()`, `formatErrorMessage()` |
| `normalizeStepErrors` | Строгий парсер `stepErrors` из БД | `unknown` → `StepErrorEntry<S>[]` | `isValidErrorCode()` |
| `buildStepCostEntry` | Сборка `StepCostEntry` с инвариантом тройки | `BuildStepCostEntryInput` → `StepCostEntry` | `roundUsd()` |
| `sumStepCostBreakdown` | Суммирование тройки по карте `StepCostsMap` | `unknown` → `{ cost, goodCost, wastedCost }` | `normalizeStepCostEntry()`, `roundUsd()` |
| `mergePipelineAndValidationCosts` | Слияние 7 шагов `PipelineRun` + суммы 7 подэтапов `ValidationRun` | `(pipelineCosts, validationCosts?)` → `FlatStepCosts<MergedCostStep>` | `flattenStepCosts()`, `normalizeStepCostsMap()`, `sumStepCosts()` |
| `normalizeFlatStepCosts` / `sumFlatStepCosts` | Парсинг и сумма уже сведённой плоской карты для Dev UI | `unknown` → `FlatStepCosts<K>` / `number` | `pipeline-run/{api,model,config,server}` |
| `computePromptConfigHash` | Канонический хэш версий промптов | `PromptSnapshot` → `string` (12 hex) | `node:crypto` (`createHash("sha256")`), `createPipelineRun()` |

## 4. Реализация

### 4.1. Единый классификатор ошибок (`src/shared/lib/error-codes/`)

Справочник `ERROR_CATALOG` в `src/shared/lib/error-codes/catalog.ts` фиксирует 17 машинных кодов, сгруппированных в 6 категорий:

| Группа (`ErrorGroup`) | Коды (`ErrorCode`) |
|---|---|
| `provider` | `provider_rate_limit`, `provider_http_5xx`, `network_error` |
| `timeout` | `timeout_ttft`, `timeout_idle`, `timeout_step`, `timeout_zombie` |
| `model` | `reasoning_loop`, `content_loop`, `output_truncated`, `empty_response` |
| `parser_guard` | `parse_schema_error`, `guard_rejected`, `synthesizer_degraded` |
| `db` | `db_transient`, `db_error` |
| `other` | `unknown` |

```ts
// src/shared/lib/error-codes/classify.ts
export function classifyStepError(errorOrMessage: unknown): ErrorCode {
  if (errorOrMessage instanceof ReasoningLoopError) {
    return errorOrMessage.phase === "content" ? "content_loop" : "reasoning_loop";
  }

  if (isAbortError(errorOrMessage)) {
    return "timeout_step";
  }

  const message = extractRawMessage(errorOrMessage);

  // Для Error-объектов проверяем транзиентную БД-ошибку через shared db-retry,
  // но исключаем HTTP/LLM fetch-обрывы, чтобы ECONNRESET из fetch ушёл в network_error.
  if (
    errorOrMessage &&
    typeof errorOrMessage === "object" &&
    !HTTP_FETCH_SIGNAL_RE.test(message) &&
    isTransientDbError(errorOrMessage)
  ) {
    return "db_transient";
  }

  for (const rule of CLASSIFICATION_RULES) {
    if (rule.patterns.some((re) => re.test(message))) {
      return rule.code;
    }
  }

  if (isPrismaOrPgObjectError(errorOrMessage)) {
    return "db_error";
  }

  return "unknown";
}
```

Ключевые правила сопоставления в `CLASSIFICATION_RULES`:

- HTTP-коды `429` и `500/502/503/504/404` матчатся только при наличии провайдерного или HTTP-контекста (`OpenRouter`, `Gemini`, `ClaudeHub`, `HTTP`, `status`, `error`, `code` или стандартного HTTP-текста), чтобы числа в сообщениях гвардов (`Number-Lock`, отклонение длины текста) не классифицировались как ошибки провайдера.
- Явные дедлайны шагов (`превышен дедлайн шага`, `превышен общий таймаут`, `AbortError`, `step deadline`) проверяются наверху как `timeout_step`, а широкий паттерн `/\btimeout\b/i` вынесен в самый конец таблицы — ниже `network_error` (`connect timeout`, `socket timeout`) и `db_transient` (`database timeout`, `query timeout`, `P1002`).
- `formatErrorMessage(raw, maxLen = 300)` схлопывает переносы/пробелы и обрезает техническое сообщение до 300 символов с символом `…`.

### 4.2. Строгий контракт `StepErrorEntry` (`src/shared/lib/step-errors.ts`)

```ts
// src/shared/lib/step-errors.ts
export interface StepErrorEntry<S extends string = string> {
  step: S;
  code: ErrorCode;
  message: string;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at: string;
}
```

- **`createStepError(input)`** выставляет `code = input.code ?? classifyStepError(input.error ?? input.message ?? "")`, форматирует `message` через `formatErrorMessage()`, заполняет `at` (ISO-строка), опциональные `attempts` и `model`.
- **`normalizeStepErrors(raw)`** строго требует непустую строку `step`, валидный `code` (через `isValidErrorCode`) и непустую строку `message`; элементы в старых форматах (`subStep`, `attempt`, без `code` или с неизвестным `code`) отбрасываются.
- Точки записи кодов:
  - `zombie-guard.ts` (`markActiveRunsInterrupted`, `sweepStaleRuns`) → явный `timeout_zombie`;
  - `pipeline/index.ts` → `timeout_step` при `deps.signal?.aborted`, классификация `createStepError` для `regeneration`, `punctuation` и финального `catch`;
  - `Generation/index.ts` → при `cleaned.ok === false` код вычисляется через `cleaned.error ? classifyStepError(cleaned.error) : "guard_rejected"`;
  - `analyst/index.ts` → `parse_schema_error` на отсутствие/битый JSON и невалидную схему паспорта, `guard_rejected` на тонкий паспорт (< 90% абзацев);
  - `checkers/run-checker.ts` → `classifyStepError(e)` на исключение `chat` и `parse_schema_error` на JSON/валидацию заключения;
  - `Validation/index.ts` → `classifyStepError(e)` при падении `analyst`, `unknown` при отсутствии `bundleContext` для `groundedness`, `synthesizer_degraded` при `summary.degraded === true`.

### 4.3. Строгий контракт тройной стоимости (`src/shared/lib/costs.ts`)

```ts
// src/shared/lib/costs.ts
export interface StepCostEntry {
  cost: number;
  goodCost: number;
  wastedCost: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
  // Используется исключительно в PipelineRun.costs.drafts (слоты "1" | "2" | "3").
  slots?: Record<string, StepCostEntry>;
}

export function buildStepCostEntry(input: BuildStepCostEntryInput): StepCostEntry {
  const safeTotal = asNonNegNumber(input.totalCost) ?? 0;
  const rawGood = asNonNegNumber(input.goodCost) ?? 0;
  const clampedGood = Math.min(safeTotal, rawGood);
  const goodCost = roundUsd(clampedGood);
  const wastedCost = roundUsd(Math.max(0, safeTotal - clampedGood));
  const cost = roundUsd(goodCost + wastedCost);
  /* ... */
}
```

Разделены три списка шагов и два уровня парсеров:

- `PIPELINE_COST_STEPS` (7 шагов `PipelineRun.costs`), `VALIDATION_COST_STEPS` (7 подэтапов `ValidationRun.costs`), `MERGED_COST_STEPS` (7 шагов + вычисляемый `validation` строго для API/UI-сводки).
- **Строгие DB-парсеры** (`normalizeStepCostEntry`, `extractEntryCost`, `normalizeStepCostsMap`, `flattenStepCosts`, `sumStepCostBreakdown`, `sumStepCosts`, `mergePipelineAndValidationCosts`): принимают только объекты с валидной неотрицательной тройкой `cost / goodCost / wastedCost`; плоские числа и неполные объекты отбрасываются. В `mergePipelineAndValidationCosts(pipelineCosts, validationCosts)` ключ `validation` формируется исключительно из `validationCosts` (fallback на `PipelineRun.costs.validation` отсутствует).
- **Парсеры уже сведённой плоской карты `FlatStepCosts`** (`normalizeFlatStepCosts`, `sumFlatStepCosts`): принимают только неотрицательные конечные числа и используются в Dev UI (`pipeline-run/api/costs.ts`, `model/from-db.ts`, `model/store.ts`, `config/index.ts`, `server/run-from-db.ts`) для чтения плоской сводки от `/api/pipeline/run` и `/api/runs/[id]`.
- Сигнатуры `recordCost` в `PipelineDeps`, `GenerationDeps`, `ValidationDeps` и `recordPipelineRunCost()` принимают только строгий `StepCostEntry`.

### 4.4. Расчёт `goodCost` и `wastedCost` на 14 платных шагах

Общий инвариант без двойного сложения: `onCost` копит `totalCost` всех реально оплаченных попыток шага (включая сгоревшие транспортные ретраи), а `goodCost` формируется из `llm.cost` только принятого(ых) ответа(ов); `wastedCost = roundUsd(totalCost - goodCost)`.

| Шаг | Источник `totalCost` | Правило расчёта `goodCost` | При откате / сбое |
|---|---|---|---|
| `eval` | `evalChatJSONWithFallback` (`trackCost`) + цикл Zod-валидации в `judgeBundle` | `goodCost` финальной попытки, прошедшей `judgeAnswerSchema` | `goodCost = 0` (`EvalResult.ok === false`) |
| `cleaned` | `partialCosts.cleaned` (`onCost` / DI `chatCleaner`) | Сумма `llm.cost` раундов, применивших валидные diff-блоки при stateful-ретрае, плюс финальный принятый раунд (`guard.ok`) | `goodCost = 0` (`cleaned.ok === false` или `catch`) |
| `drafts` | `partialCosts.drafts` и `slotTotalCost` по слотам `"1"|"2"|"3"` | По каждому слоту `r.cost` принятого ответа; в родителе сумма `goodCost` слотов | В `catch`: `goodCost = 0` и у родителя `costs.drafts`, и у всех слотов в `slots` |
| `judge` | `Math.max(partialCosts.judge, judged.cost)` | Сумма `goodCost` **обоих** независимых попарных вызовов (`step1` + `step2`); невалидные JSON-попытки внутри шагов остаются в `wastedCost` | В `catch`: `goodCost = 0` |
| `analyst` | `Math.max(analystCost, analyst.cost)` | `llm.cost` последней принятой попытки паспорта (попытки с битым JSON и тонким паспортом уходят в `wastedCost`) | В `catch`: `goodCost = 0` |
| 5 чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) | `Math.max(totalCost, result.cost)` по слотам A+B | `resA.goodCost + resB.goodCost` (финальная валидная попытка каждого слота); пишется плоским `StepCostEntry` без `slots` | При `result === null`: `goodCost = 0` |
| `synthesizer` | `Math.max(synthesizerCost, summary.cost)` | Fast-path (0/1 замечание): `0/0/0`; успех LLM: `llm.cost` принятой попытки | При `summary.degraded === true`: `goodCost = 0` |
| `regeneration` | `totalCost` через `onCost` / DI `chat` | `status === "skipped"`: `0/0/0`; `status === "done"`: `winningCallCost` (попытка, прошедшая XML-парсер и 4 Pre-Flight гварда) | `status === "failed"` / `catch`: `goodCost = 0` |
| `punctuation` | `totalCost` через `onCost` / DI `chat` | Stateful-раунды: `llm.cost` каждого раунда, где `appliedEdits.length > 0` или `rejectedRatio < 0.3` | `status === "failed"` / `catch`: `goodCost = 0` |
| `title` | `Math.max(trackedTitleCost, titleOut.cost)` | `llm.cost` финальной попытки, прошедшей `validateTitle` (≤ 60 символов) | В `catch`: `goodCost = 0` |

В `persist-validation.ts` функция `summaryForDb()` удаляет из `ValidationRun.summary` оба стоимостных поля (`cost` и `goodCost`), оставляя стоимость синтезатора строго в `ValidationRun.costs.synthesizer`.

### 4.5. Хэш конфигурации промптов и изменения схемы БД

```ts
// src/shared/lib/prompt-cache.ts
export function computePromptConfigHash(snapshot: PromptSnapshot): string {
  const canonical = JSON.stringify({
    generation: sortRecordKeys(snapshot.generation),
    validation: sortRecordKeys(snapshot.validation),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 12);
}
```

Изменение схемы в `prisma/schema.prisma` (миграция `prisma/migrations/20261227221500_add_prompt_config_hash/migration.sql`):

```prisma
model PipelineRun {
  /* ... */
  costs            Json?
  promptSnapshot   Json?
  promptConfigHash String?
  /* ... */
  @@index([promptConfigHash])
}
```

`executePipeline()` вычисляет `promptConfigHash` сразу после `warmupPromptCacheAndSnapshot()` и передаёт его в `createRun()`. Дополнительно `createPipelineRun()` сам вычисляет `promptConfigHash` из `meta.promptSnapshot`, если поле не было передано явно.

### 4.6. Чистка legacy-адаптеров

После очистки старых записей `PipelineRun` удалены остаточные адаптеры обратной совместимости:

- в `src/features/pipeline-run/server/run-from-db.ts` и `src/features/pipeline-run/model/from-db.ts` удалена реконструкция `finalTitle`/`finalBody` из `GeneratedPost` и `applyPunctuationEdits` — финал читается строго из `PipelineRun.finalTitle` и `PipelineRun.finalBody`;
- в `src/features/pipeline-run/api/validation.ts` (`normalizeEntry`) удалены fallback-чтения `entry?.checks`, `entry?.summary`, `entry?.verdict` из вложенного `analysis`;
- в `src/features/analytics/server/aggregations.ts` удалена ветка `LEGACY_ALL_COST_STEPS` и пропуск дубля `step === "validation"` из `PipelineRun.costs`;
- удалён неиспользуемый legacy-реэкспорт `src/config/claudehub-registry.ts` и блок `CLAUDEHUB_MODELS` / `CLAUDEHUB_EXCLUDED_CASES` / `getClaudeHubChain` в `src/config/model-profiles.ts`.

## 5. Потоки данных

### Старт прогона и запись телеметрии

```
runPipeline(pillar, deps, anchorOverride)
    ↓ runWithPromptCache()
warmupPromptCacheAndSnapshot() → promptSnapshot { generation, validation }
    ↓
computePromptConfigHash(promptSnapshot) → 12-hex string
    ↓
createPipelineRun({ ..., promptSnapshot, promptConfigHash }) → INSERT PipelineRun
    ↓
Шаги пайплайна (eval → cleaned → drafts → judge → regeneration → punctuation → title)
    ├── каждый LLM-вызов через chatWithFallback / evalChatJSONWithFallback
    │       ├── onCost(c) накапливает totalCost (включая сгоревшие попытки)
    │       └── принятый ответ(ы) фиксируют goodCost
    ├── buildStepCostEntry({ totalCost, goodCost, ... }) → StepCostEntry { cost, goodCost, wastedCost }
    │       └── recordPipelineRunCost() → атомарный JSONB-merge в PipelineRun.costs
    └── сбой / откат шага → createStepError({ step, error, code?, fatal }) → PipelineRun.stepErrors
    ↓
runValidation(input, deps) (автономный контур)
    ├── analyst → 5 x2-чекеров (Promise.all) → synthesizer
    ├── buildStepCostEntry(...) → recordValidationRunCost() → JSONB-merge в ValidationRun.costs (плоский)
    └── createStepError(...) → ValidationRun.stepErrors (без дублирования в PipelineRun)
    ↓
updatePipelineRun(runId, { status: "generated" | "failed", finalTitle, finalBody, stepErrors, durationMs })
```

### Чтение и сведение прогона

```
GET /api/pipeline/run?id=  или  getRunFromDb(id)  или  listPipelineRuns()
    ↓
PipelineRun.costs (StepCostsMap, 7 шагов) + ValidationRun.costs (StepCostsMap, 7 подэтапов, targetKind="generated")
    ↓
mergePipelineAndValidationCosts(pipelineCosts, validationCosts)
    ├── flattenStepCosts(pipelineCosts, PIPELINE_COST_STEPS)
    └── sumStepCosts(normalizeStepCostsMap(validationCosts, VALIDATION_COST_STEPS)) → flat.validation
    ↓ FlatStepCosts<MergedCostStep>
Dev UI (from-db.ts / store.ts / api/costs.ts)
    ├── normalizeFlatStepCosts(raw, MERGED_COST_STEPS)
    ├── sumFlatStepCosts(costs)
    └── normalizeStepErrors(raw) (строго с валидным ErrorCode)
```

## 6. Граничные случаи и обработка ошибок

- **Падение шага `drafts` после завершения части слотов:** при исключении в `Promise.all` (например, слот 1 успел завершиться, а слот 2 упал) `catch` в `runGeneration()` записывает `costs.drafts` с `goodCost: 0` и `wastedCost: totalCost`, одновременно обнуляя `goodCost` во всех слотах внутри `slots`. Родитель и слоты всегда согласованы, а сгоревшие деньги не теряются.
- **Откат `cleaner` (`ok = false`) и деградация `synthesizer` (`degraded = true`):** шаг не роняет пайплайн, но вся потраченная сумма переносится в `wastedCost` (`goodCost = 0`), а в `stepErrors` пишется нефатальная запись (`guard_rejected` / `classifyStepError(error)` для `cleaner`, `synthesizer_degraded` для синтезатора).
- **Stateful-раунды `cleaner` и `punctuation`:** раунд, в котором часть правок была отклонена, но хотя бы одна валидная правка применилась к рабочему тексту, добавляет свой `llm.cost` в `goodCost`; полностью отклонённый или нераспарсенный раунд уходит в `wastedCost`. При итоговом откате (`cleaner ok = false` или `punctuation status = "failed"`) весь накопленный `goodCost` обнуляется.
- **Защита от плавающей точки и зажатия `goodCost`:** `buildStepCostEntry()` зажимает `goodCost` в `[0, totalCost]` и округляет `goodCost`, `wastedCost`, `cost = goodCost + wastedCost` до 9 знаков (`roundUsd`), исключая отрицательные значения и артефакты float (`0.3 - 0.1`).
- **Сетевые ошибки `fetch` vs транзиентные ошибки БД:** если `Error`-объект содержит `ECONNRESET`/`ETIMEDOUT` внутри `fetch failed` или `OpenRouter`, классификатор не передаёт его в `isTransientDbError()` и относит к `network_error`; те же коды в контексте `pg`/`Prisma` классифицируются как `db_transient`.
- **Числа `429`/`500..504` в тексте гвардов:** сообщения вроде `Number-Lock: [429, 500]` или `длина текста ... стало 500` не срабатывают на `provider_rate_limit`/`provider_http_5xx` из-за требования явного HTTP/провайдерного контекста и классифицируются как `guard_rejected`.
- **Зомби-прогоны и таймауты:** при `SIGTERM`/`SIGINT` и в `sweepStaleRuns()` в `PipelineRun.stepErrors` пишется явный `code: "timeout_zombie"`; при срабатывании `deps.signal` (общий таймаут прогона) — явный `code: "timeout_step"`.
- **Незавершённый прогон без `finalTitle`/`finalBody`:** при загрузке из БД в Dev Workbench (`from-db.ts`, `run-from-db.ts`) шаги `title` и `final` остаются `pending` без реконструкции из `GeneratedPost`.
