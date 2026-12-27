> **Статус: РЕАЛИЗОВАНО (27.12.2026 — описание фактической реализации в [StatisticsPlanAFeature.md](./StatisticsPlanAFeature.md)).**
> **Подэтап 2A** в системе [StatisticsPlan.md](./StatisticsPlan.md) / [LearningPlan.md](../LearningPlan.md).
> **Назначение:** подготовить чистую, строгую телеметрию прогонов без legacy-адаптеров — единый справочник кодов ошибок, строгий `StepErrorEntry.code`, тройную стоимость `cost / goodCost / wastedCost` на каждом шаге пайплайна и каждом из 7 подэтапов валидации, а также хэш конфигурации промптов `PipelineRun.promptConfigHash`.
> **Важное условие среды:** перед запуском 2A старые записи `PipelineRun` из БД очищаются, поэтому **все адаптеры обратной совместимости со старыми форматами `costs` и `stepErrors` должны быть удалены**, а новые контракты должны работать строго.

---

# План реализации 2A — Фундамент телеметрии (`ErrorCode`, тройная стоимость, `promptConfigHash`, чистка legacy)

## 1. Контекст проекта (что изучить перед началом)

Перед внесением изменений необходимо изучить следующие файлы — на них опирается вся реализация:

### Общие контракты и инфраструктура
- `prisma/schema.prisma` — актуальная схема `PipelineRun` (колонки `costs`, `stepErrors`, `promptSnapshot`, индексы) и `ValidationRun` (`costs`, `stepErrors`, `targetKind`).
- `docs/DB_MIGRATIONS.md` — **обязательный** ручной протокол применения миграций (Prisma CLI висит на пулере `:6543`; применять через `migrate diff` → `pg`-транзакцию → `_prisma_migrations` → `prisma generate`).
- `src/shared/lib/costs.ts` — текущий контракт `StepCostEntry`, `StepCostsMap`, `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS`, а также legacy-константа `LEGACY_ALL_COST_STEPS` и fallback-ветки на плоские числа / старые `slots` валидации / исторический `PipelineRun.costs.validation`, подлежащие удалению.
- `src/shared/lib/step-errors.ts` — текущий контракт `StepErrorEntry<S>`, `PipelineStepError`, `ValidationStepError` и функция `normalizeStepErrors` с legacy-ветками на `subStep` / `attempt`, подлежащими удалению.
- `src/shared/lib/prompt-cache.ts` — `warmupPromptCacheAndSnapshot()` и тип `PromptSnapshot`, куда встраивается расчёт `promptConfigHash`.
- `src/shared/lib/llm/llm.ts`, `src/shared/lib/llm/openrouter.ts`, `src/shared/lib/llm/reasoning-loop.ts`, `src/shared/lib/llm/types.ts` — транспорт LLM, колбэк `onCost`, `ReasoningLoopError`, `finish_reason="length"`, таймауты TTFT/Idle. Именно здесь происходит накопление сгоревших попыток внутри одного вызова `chatWithFallback`.
- `src/shared/lib/net/db-retry.ts` — `isTransientDbError()`, классификатор транзиентных ошибок БД (переиспользовать в классификаторе ошибок, не дублировать логику).

### Оркестраторы и точки записи `costs` / `stepErrors`
- `src/features/pipeline/index.ts`, `src/features/pipeline/lib/pipeline-run.ts`, `src/features/pipeline/lib/zombie-guard.ts`, `src/features/pipeline/types.ts` — создание `PipelineRun`, запись `costs` (`recordPipelineRunCost`), формирование `stepErrors` (`regeneration`, `punctuation`, `timeout`, общий `catch`), закрытие зависших прогонов (`markActiveRunsInterrupted`, `sweepStaleRuns`), шаг `title`.
- `src/features/retrieval/eval/index.ts`, `src/features/retrieval/eval/judge.ts`, `src/features/retrieval/eval/llm.ts`, `src/features/retrieval/eval/types.ts` — отдельный клиент `evalChatJSONWithFallback`, возврат стоимости `EvalResult`.
- `src/features/generation/Generation/index.ts`, `src/features/generation/Generation/steps/cleaner/index.ts`, `src/features/generation/Generation/steps/multi/index.ts`, `src/features/generation/Generation/steps/judge/index.ts` — шаги `cleaned`, `drafts` (слоты `"1"|"2"|"3"`), `judge` (**важно:** судья делает 2 попарных вызова LLM — оба успешных вызова относятся к `goodCost`!).
- `src/features/validation/Validation/index.ts`, `src/features/validation/Validation/steps/analyst/index.ts`, `src/features/validation/Validation/steps/checkers/run-checker.ts`, `src/features/validation/Validation/steps/checkers/types.ts`, `src/features/validation/Validation/steps/synthesizer/index.ts`, `src/features/validation/lib/persist-validation.ts` — 7 подэтапов валидации (`analyst`, 5 x2-чекеров, `synthesizer`), запись `ValidationRun.costs` и `ValidationRun.stepErrors`.
- `src/features/regeneration/index.ts`, `src/features/regeneration/types/regeneration.types.ts` — цикл ретраев перегенерации и возврат стоимости в `RunRegenerationOutput`.
- `src/features/punctuation/index.ts`, `src/features/punctuation/types/punctuation.types.ts` — stateful-раунды пунктуации и возврат стоимости в `RunPunctuationOutput`.

### Потребители `costs` и `stepErrors` (для чистки legacy-адаптеров)
- `src/features/pipeline-run/model/from-db.ts`, `src/features/pipeline-run/model/store.ts`, `src/features/pipeline-run/api/costs.ts`, `src/features/pipeline-run/api/validation.ts`, `src/app/api/pipeline/run/route.ts` — чтение и слияние `costs` и `stepErrors` для Dev UI.
- `src/features/analytics/server/aggregations.ts` — текущий слой аналитики, использующий `LEGACY_ALL_COST_STEPS` и legacy-ветку `step === "validation"`.

---

## 2. Поток работ и поведение системы (Flow)

### Шаг 1. Единый системный классификатор ошибок (`ErrorCode` и `ERROR_CATALOG`)

**Цель:** хранить в БД структурированные машинные коды ошибок и использовать единый справочник для их классификации и отображения по всему проекту.

1. **Размещение и структура:** создать чистый shared-модуль без зависимостей от Prisma и доменных фич (например, `src/shared/lib/error-codes/` с разделением на `types.ts`, `catalog.ts`, `classify.ts`, `index.ts` либо `src/shared/lib/error-codes.ts` — с явным разделением типов, справочника-конфига и логики классификации).
2. **Состав кодов `ErrorCode` и групп `ErrorGroup`:**
   - Группа `provider`: `provider_rate_limit` (HTTP 429 / квота), `provider_http_5xx` (500/502/503/504 / 404 недоступного провайдера или модели), `network_error` (обрывы сокета, `fetch failed`, разрыв SSE).
   - Группа `timeout`: `timeout_ttft` (таймаут первого токена 45s), `timeout_idle` (зависание стрима 30s), `timeout_step` (дедлайн шага `withStepDeadline`, `AbortError`, общий таймаут стрима), `timeout_zombie` (закрытие через `zombie-guard` — `SIGTERM`/`SIGINT`/`sweepStaleRuns`).
   - Группа `model`: `reasoning_loop` (`ReasoningLoopError` в reasoning), `content_loop` (детектор зацикливания контента), `output_truncated` (`finish_reason === "length"`), `empty_response` (пустой ответ модели).
   - Группа `parser_guard`: `parse_schema_error` (нет JSON/XML `<regenerated_post>`, `JSON.parse`, невалидная схема Zod/валидатора ответа), `guard_rejected` (`cleaner/guard`, `Number-Lock`, `dash-guard`, `word-guard`, Pre-Flight гварды регенерации, заголовок > 60 символов, тонкий паспорт аналитика), `synthesizer_degraded` (откат синтезатора на кодовый fallback).
   - Группа `db`: `db_transient` (переиспользовать `isTransientDbError` из `src/shared/lib/net/db-retry.ts`), `db_error` (прочие ошибки Prisma/Postgres).
   - Группа `other`: `unknown`.
3. **Справочник `ERROR_CATALOG`:** для каждого `ErrorCode` хранить метаданные: `code`, `group`, `label` (короткое русское название для таблиц/диаграмм), `description` (пояснение для тултипа), `tone` (семантический уровень цвета для UI: `danger | warning | neutral`).
4. **Функция классификации `classifyStepError(errorOrMessage)`:**
   - Принимает `unknown` (объект `Error` или строку сообщения).
   - Сначала проверяет типизированные классы/признаки ошибок (`ReasoningLoopError` с различением `reasoning` vs `content` — проверить фактические поля в `src/shared/lib/llm/reasoning-loop.ts`, `isTransientDbError`, `AbortError`).
   - Далее матчит сообщение по упорядоченным паттернам (от наиболее специфичных к общим: `zombie-guard`/рестарт → `TTFT`/`Idle` → дедлайн шага → `429` → `5xx`/`404` → `length`/обрезка → пустой ответ → парсинг JSON/XML/схемы → гварды → сетевые ошибки → БД → `unknown`).
   - Возвращает `ErrorCode` и вспомогательный хелпер `isValidErrorCode(v)` для строгой валидации при чтении из БД.
5. **Хелпер обрезки сообщения:** вспомогательная функция `formatErrorMessage(raw, maxLen = 300)` для компактной записи технической детали в `StepErrorEntry.message` (нужна для отладки конкретного прогона в `/dev`, но статистика агрегирует строго по `code`).

---

### Шаг 2. Строгий контракт `StepErrorEntry` и удаление legacy-адаптеров ошибок

1. **Обновление `src/shared/lib/step-errors.ts`:**
   - В `StepErrorEntry<S>` поле `code: ErrorCode` становится **обязательным** (наряду с `step`, `message`, `fatal`, `at`; опциональные `attempts`, `model`).
   - Из `normalizeStepErrors()` **удаляются все legacy-адаптеры**: убрать чтение `rec.subStep`, `rec.attempt` и fallback на отсутствующий `code`. Записи без валидного `step`, валидного `code` (`isValidErrorCode`) или `message` отбрасываются.
   - Добавить удобную фабрику `createStepError<S>({ step, error, code?, fatal, attempts?, model?, at? })`, которая сама выставляет `code ?? classifyStepError(error)` и нормализует `message`.
2. **Простановка кодов во всех точках генерации `stepErrors`:**
   - `src/features/pipeline/lib/zombie-guard.ts` (`markActiveRunsInterrupted`, `sweepStaleRuns`) → явный `code: "timeout_zombie"`.
   - `src/features/pipeline/index.ts` →
     - общий таймаут (`isTimeoutAbort`) → `code: "timeout_step"`;
     - сбой `regeneration` / `punctuation` / общий `catch` → `code: classifyStepError(err)` (для `regeneration.status === "failed"` и `punctuation.status === "failed"` классифицировать по `error`-строке или явно переданному коду от оркестратора этапа).
   - `src/features/generation/Generation/index.ts` → откат `cleaner` (`cleaned.ok === false`) → `code: cleaned.error ? classifyStepError(cleaned.error) : "guard_rejected"`.
   - `src/features/validation/Validation/steps/analyst/index.ts` → нет JSON / не парсится JSON / невалидный паспорт → `code: "parse_schema_error"`; тонкий паспорт (< 90% абзацев) → `code: "guard_rejected"`.
   - `src/features/validation/Validation/steps/checkers/run-checker.ts` → исключение `chat` → `code: classifyStepError(e)`; нет JSON / не парсится / невалидное заключение → `code: "parse_schema_error"`.
   - `src/features/validation/Validation/index.ts` →
     - падение `analyst` → `code: classifyStepError(e)`;
     - отсутствие `bundleContext` для `groundedness` → `code: "unknown"` (или `parse_schema_error` — см. §4);
     - `summary.degraded === true` → `code: "synthesizer_degraded"`.

---

### Шаг 3. Строгий контракт тройной стоимости `StepCostEntry` и чистка legacy-адаптеров цен

1. **Обновление `src/shared/lib/costs.ts`:**
   - Расширить `StepCostEntry`: поля `cost: number`, `goodCost: number`, `wastedCost: number` становятся **обязательными** (неотрицательные конечные числа; инвариант записи: `cost === goodCost + wastedCost` с точностью округления до 9 знаков).
   - `slots?: Record<string, StepCostEntry>` остаётся **исключительно** для `PipelineRun.costs.drafts` (`"1" | "2" | "3"`).
   - **Удалить все legacy-адаптеры:**
     - удалить `StepCostValue = number | StepCostEntry` (везде принимать только строгий `StepCostEntry`);
     - удалить поддержку плоских чисел в `extractEntryCost` / `normalizeStepCostEntry` (ожидается только объект с валидными `cost`, `goodCost`, `wastedCost`);
     - удалить `LEGACY_ALL_COST_STEPS` — развести на 3 явных списка: `PIPELINE_COST_STEPS` (7 шагов `PipelineRun.costs`), `VALIDATION_COST_STEPS` (7 подэтапов `ValidationRun.costs`) и `MERGED_COST_STEPS` (7 шагов + вычисляемый `"validation"` строго для сводного UI/API ответа);
     - в `mergePipelineAndValidationCosts(pipelineCosts, validationCosts)` **убрать fallback** на чтение `validation` из `pipelineCosts` — ключ `validation` в сводной карте формируется **только** из `validationCosts`.
   - Добавить чистую вспомогательную функцию `buildStepCostEntry({ totalCost, goodCost, model, fallback, attempts, durationMs, slots })`, которая сама нормализует `goodCost = clamp(0, totalCost)`, считает `wastedCost = Math.max(0, totalCost - goodCost)` и округляет `cost = goodCost + wastedCost` без артефактов float (`0.1 + 0.2`).
   - Добавить хелпер суммирования тройки `sumStepCostBreakdown(raw)` → `{ cost, goodCost, wastedCost }` (пригодится и в тестах, и в Подэтапе 2B).
2. **Обновление всех потребителей, державших legacy-адаптеры:**
   - `src/features/pipeline/lib/pipeline-run.ts` — `recordPipelineRunCost` принимает строгий `StepCostEntry`; заменить/удалить `normalizeStepCosts` с `LEGACY_ALL_COST_STEPS` (проверить, где используется, перевести на `flattenStepCosts(..., PIPELINE_COST_STEPS)`).
   - `src/features/pipeline/types.ts`, `src/features/generation/Generation/types/generation-flow.types.ts`, `src/features/validation/Validation/types/validation-flow.types.ts` — обновить сигнатуры `recordCost` под строгий `StepCostEntry` (убрать передачу голого `number`).
   - `src/features/pipeline-run/model/from-db.ts`, `src/features/pipeline-run/model/store.ts`, `src/features/pipeline-run/api/costs.ts`, `src/app/api/pipeline/run/route.ts` — перевести на `MERGED_COST_STEPS` / `PIPELINE_COST_STEPS` и строгие контракты (без чтения legacy-форматов).
   - `src/features/analytics/server/aggregations.ts` — убрать `LEGACY_ALL_COST_STEPS` и fallback на `step === "validation"` из `PipelineRun.costs`.

---

### Шаг 4. Точный расчёт `cost`, `goodCost` и `wastedCost` на каждом платном шаге

**Общий принцип без двойного сложения:** транспорт (`chatWithFallback` / `openrouter.ts`) уже вызывает `onCost` на **каждую** потраченную попытку (и сгоревшую внутри транспорта, и финальную успешную). Возвращаемое `ChatResult.cost` содержит стоимость **конкретного вернувшегося успешного LLM-вызова** (если транспорт делал 2 провайдерных ретрая до успеха, их стоимость попала в `onCost`, а в `r.cost` лежит только стоимость победившего вызова!).

> **Проверить обязательно перед правкой:** убедиться в `src/shared/lib/llm/llm.ts` (ветка `profileRoute` строка 160–168 и ветка `runModel` строка 239–245), что `ChatResult.cost` всегда равен стоимости **одного победившего вызова** (уже так в `llm.ts`, но перепроверить для `profileRoute` и `base` — особенно когда используется `resolveProfileCost`).

Для каждого из 14 платных шагов (7 пайплайна + 7 валидации) реализовать точный учёт:

1. **`eval`** (`src/features/retrieval/eval/llm.ts`, `judge.ts`, `index.ts`, `pipeline/index.ts`):
   - `evalChatJSONWithFallback` уже имеет `totalCost` (все попытки primary + fallback) и `r.cost` (успешный ответ) → вернуть `cost: totalCost`, `goodCost: r.cost`, `wastedCost: Math.max(0, totalCost - r.cost)`.
   - В `judgeBundle` (если в `judge.ts` есть цикл валидации схемы Zod по попыткам): `totalCost` копит все попытки, `goodCost` = `r.goodCost` только **финальной прошедшей валидацию попытки**; если `judgeBundle` упал → `goodCost = 0, wastedCost = totalCost`.
   - `EvalResult` отдаёт `cost`, `goodCost`, `wastedCost`; `pipeline/index.ts` пишет их в `recordCost(runId, "eval", ...)`.
2. **`cleaned`** (`Generation/index.ts` + `Generation/steps/cleaner/index.ts`):
   - `partialCosts.cleaned` копит все траты через `onCost`.
   - Если `cleaned.ok === true`: `cleaner` должен вернуть сумму `goodCost` тех раундов, которые применили валидные diff-блоки (или финального чистого раунда); транспортные ретраи и полностью отклонённые гвардом раунды уходят в `wastedCost`.
   - Если `cleaned.ok === false` (откат на `assembled`) или исключение в `catch`: `goodCost = 0`, `wastedCost = totalCost`.
3. **`drafts`** (`Generation/index.ts`):
   - Для каждого из 3 слотов (`"1" | "2" | "3"`): `slotTotalCost` копится через `addSlotCost`, `slotGoodCost` = `r.cost` успешного возврата `chatWithFallback` (при нескольких перегенерациях одного слота — только принятый ответ), `slotWastedCost = slotTotalCost - slotGoodCost`.
   - Если слот упал — при записи частичной цены в `catch` у упавшего слота `goodCost = 0, wastedCost = slotTotalCost`.
   - В родительском `costs.drafts`: `cost`, `goodCost`, `wastedCost` = суммы по слотам `1/2/3`, и в `slots["1"|"2"|"3"]` у каждого слота лежат свои `cost / goodCost / wastedCost`.
4. **`judge`** (`Generation/index.ts` + `Generation/steps/judge/index.ts`):
   - **Критично:** судья выполняет **2 независимых шага сравнения** (Черновик 1 vs 2, затем Победитель vs 3). Оба успешных сравнения полезны!
   - `judgeDrafts()` накапливает `goodCost` как сумму `r.cost` двух победивших вызовов (шаг 1 + шаг 2) и возвращает `goodCost` наружу; все транспортные ретраи и невалидные ответы судьи дают `wastedCost = totalTrackedCost - goodCost`. При падении в `catch` → `goodCost = 0, wastedCost = totalTrackedCost`.
5. **`analyst`** (`Validation/index.ts` + `Validation/steps/analyst/index.ts`):
   - `analystCost` копит все траты через `onCost`.
   - `analyzeText()` возвращает `goodCost` = `llm.cost` **последней принятой попытки** (если попытка 1 дала битый JSON или тонкий паспорт, её цена уходит в `wastedCost`).
   - При падении `analyst` → `goodCost = 0, wastedCost = analystCost`.
6. **5 чекеров валидации x2 (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`)** (`Validation/steps/checkers/run-checker.ts` + `Validation/index.ts`):
   - В `runSingleAttemptCycle`: `goodCost` = `llm.cost` финальной валидной попытки этого слота; `wastedCost` учитывается на уровне `runTrackedChecker` по разнице между общим `totalCost` (из `onCost` обоих слотов A+B) и `resA.goodCost + resB.goodCost`.
   - `CheckerResult` возвращает `goodCost = resA.goodCost + resB.goodCost`.
   - В `runTrackedChecker` (`persistCheckerCost`): при успехе чекера `goodCost = Math.min(totalCost, result.goodCost)`, `wastedCost = totalCost - goodCost`; при падении/отмене чекера (`result === null`) → `goodCost = 0`, `wastedCost = totalCost`.
   - В `ValidationRun.costs[checkerId]` по-прежнему пишется **плоский `StepCostEntry`** (без `slots A/B`), но с обязательными `cost`, `goodCost`, `wastedCost`.
7. **`synthesizer`** (`Validation/index.ts` + `Validation/steps/synthesizer/index.ts`):
   - Fast-path (0 или 1 замечание): `cost = 0, goodCost = 0, wastedCost = 0`.
   - Успешный LLM-вызов (`!summary.degraded`): `goodCost = llm.cost` принятой попытки, `wastedCost = totalCost - goodCost`.
   - Деградация (`summary.degraded === true`): LLM-результат отброшен, сработал кодовый fallback → `goodCost = 0`, `wastedCost = totalCost`.
8. **`regeneration`** (`src/features/regeneration/index.ts` + `pipeline/index.ts`):
   - `status === "skipped"`: `cost = 0, goodCost = 0, wastedCost = 0`.
   - `status === "done"`: `goodCost = winningCallCost` (последняя попытка, прошедшая парсер и все 4 Pre-Flight гварда), `wastedCost = totalCost - goodCost`.
   - `status === "failed"` или исключение: `goodCost = 0, wastedCost = totalCost`.
   - `RunRegenerationOutput` возвращает `cost`, `goodCost`, `wastedCost`; `pipeline/index.ts` записывает их в `recordCost(runId, "regeneration", ...)`.
9. **`punctuation`** (`src/features/punctuation/index.ts` + `pipeline/index.ts`):
   - **Нюанс stateful-раундов:** если раунд `k` применил хотя бы 1 валидную правку (`guarded.appliedEdits.length > 0`) ИЛИ завершил этап чисто (`completed = true`), стоимость его принятого LLM-вызова добавляется к `goodCost`; если раунд упал / вернул битый JSON / все правки отклонены с `0` применённых — его цена остаётся в `wastedCost`.
   - Если итоговый `status === "failed"` — весь `totalCost` уходит в `wastedCost` (`goodCost = 0`).
   - `RunPunctuationOutput` возвращает `cost`, `goodCost`, `wastedCost`; `pipeline/index.ts` пишет их в `recordCost(runId, "punctuation", ...)`.
10. **`title`** (`pipeline/index.ts` + `src/features/generation/title/`):
    - `trackedTitleCost` копит все попытки через `onCost` (включая отклонённые заголовки > 60 символов).
    - `TitleOutput` возвращает `goodCost` = стоимость финального принятого вызова; при падении в `catch` → `goodCost = 0, wastedCost = trackedTitleCost`.

---

### Шаг 5. Хэш набора промптов (`PipelineRun.promptConfigHash`)

1. **Чистая функция вычисления хэша** в `src/shared/lib/prompt-cache.ts`:
   - `computePromptConfigHash(snapshot: PromptSnapshot): string` — детерминированно сортирует ключи `snapshot.generation` и `snapshot.validation` по алфавиту, сериализует каноничную JSON-строку и возвращает первые 12 hex-символов `SHA-256` (использовать встроенный `node:crypto`).
   - `warmupPromptCacheAndSnapshot()` либо возвращает `{ snapshot, configHash }`, либо сохраняет сигнатуру `PromptSnapshot` и рядом экспортируется `computePromptConfigHash(snapshot)` (проверить все вызовы `warmupPromptCacheAndSnapshot` в тестах `before-learning.test.ts` — отдельный экспорт `computePromptConfigHash` не ломает существующие моки `deps.warmupPromptCache`!).
2. **Миграция БД (строго по `docs/DB_MIGRATIONS.md`):**
   - Добавить в `PipelineRun` (`prisma/schema.prisma`): `promptConfigHash String?` и `@@index([promptConfigHash])`.
   - Применить SQL-миграцию через ручной протокол (`migrate diff` → транзакция через `pg` → регистрация в `_prisma_migrations` → `prisma generate`).
3. **Запись при старте прогона:**
   - В `CreateRunMeta` (`src/features/pipeline/lib/pipeline-run.ts`) и `createPipelineRun()` передавать и записывать `promptConfigHash` (вычисляется из `promptSnapshot`, если `promptSnapshot !== null`, иначе `null`).
   - В `src/features/pipeline/index.ts` сразу передавать вычисленный `promptConfigHash` в `createRun(...)`.

---

## 3. Архитектурные требования, организация кода и комментарии

- **Границы FSD:**
  - Классификатор ошибок (`error-codes`), контракты `costs.ts`, `step-errors.ts` и `prompt-cache.ts` живут в `src/shared/lib/` и **не импортируют** доменные фичи или Prisma (кроме уже существующего `defaultFetcher` в `prompt-cache.ts`).
  - Разделение ответственности `PipelineRun` vs автономный `ValidationRun` сохраняется полностью: ошибки и цены валидации по-прежнему пишутся **только** в `ValidationRun` (7 плоских подэтапов без `slots A/B`), а собственные шаги пайплайна — **только** в `PipelineRun`.
- **Организация типов и конфигов:**
  - Типы и интерфейсы размещать в выделенных `types.ts` / существующих файлах типов соответствующих фич (`types/validation-flow.types.ts`, `types/regeneration.types.ts`, `types/punctuation.types.ts`, `steps/checkers/types.ts`, `steps/judge/types.ts` и т.д.).
  - Словарь `ERROR_CATALOG` и правила классификации ошибок (паттерны/конфиг) отделить от бизнес-логики оркестраторов.
- **Комментарии:**
  - Писать комментарии **только** для неочевидных решений и инвариантов (например: почему у `judge` в `goodCost` входят 2 попарных вызова, почему у `punctuation` stateful-раунды с применёнными правками идут в `goodCost`, почему в `StepCostEntry` инвариант `cost = goodCost + wastedCost` без двойного сложения с `onCost`). Очевидные действия не комментировать.

---

## 4. Возможные уточнения, которые нужно проверить по коду при реализации

- **`src/shared/lib/llm/reasoning-loop.ts`:** проверить, различает ли класс `ReasoningLoopError` внутри себя `reasoning` vs `content` цикл (полем `kind` или текстом сообщения), чтобы `classifyStepError` точно ставил `reasoning_loop` vs `content_loop`.
- **`src/features/generation/Generation/steps/cleaner/index.ts` и `src/features/generation/title/`:** проверить точный цикл попыток и возвращаемые типы (`CleanerResult`, `TitleOutput`), чтобы аккуратно пробросить `goodCost` без изменения поведения самого шага.
- **`src/features/validation/Validation/index.ts` (отсутствие `bundleContext`):** сейчас для `groundedness` пишется ошибка без кода — классифицировать её как `unknown` или завести/привязать к `guard_rejected` (на выбор по смыслу, зафиксировать тестом).

---

## 5. Минимальное тестирование (выполняется в конце Подэтапа 2A)

1. **Unit-тесты `error-codes` и `step-errors`:**
   - классификация всех ключевых категорий ошибок (429, 5xx, TTFT, Idle, `ReasoningLoopError`, `finish_reason="length"`, битый JSON, гвард, `zombie-guard`, `db_transient`, неизвестная строка);
   - строгая проверка `normalizeStepErrors`: валидные записи с `code` проходят, legacy-формат (`subStep`/`attempt` без `code`) отбрасывается.
2. **Unit-тесты `costs`:**
   - `buildStepCostEntry` и `normalizeStepCostEntry`: инвариант `cost = goodCost + wastedCost`, отбрасывание плоских чисел и невалидных объектов;
   - `mergePipelineAndValidationCosts`: строгое слияние из `ValidationRun.costs` без fallback на `PipelineRun.costs.validation`.
3. **Unit-тесты `promptConfigHash` и расчёта `goodCost`/`wastedCost`:**
   - детерминированность `computePromptConfigHash` независимо от порядка ключей в объекте и изменение хэша при смене версии любого из 32 файлов;
   - сценарии с ретраями и падениями в `pipeline.test.ts` / `before-learning.test.ts` / `validation`:
     - шаг с 1 сгоревшей попыткой + 1 успешной → `goodCost > 0`, `wastedCost > 0`, `cost === goodCost + wastedCost`;
     - шаг, завершившийся откатом/сбоем (`cleaner ok=false`, `synthesizer degraded`, `regeneration failed`) → `goodCost === 0`, `wastedCost === cost`;
     - `judge` с 2 успешными попарными вызовами → `goodCost` равен сумме обоих вызовов.
4. **Проверка сборки и живой смок:**
   - прогнать `npm run typecheck` и существующие пакеты `npm run test:pipeline`, `npm run test:generation`, `npm run test:validation`, `npm run test:regeneration`, `npm run test:punctuation`, `npm run test:pipeline-run` (обновить старые тесты, которые проверяли удалённые legacy-адаптеры!);
   - выполнить 1 живой dev-прогон и убедиться по БД, что у `PipelineRun` заполнен `promptConfigHash`, все шаги в `PipelineRun.costs` и `ValidationRun.costs` имеют `cost / goodCost / wastedCost`, а любые записанные `stepErrors` содержат валидный `code`.
