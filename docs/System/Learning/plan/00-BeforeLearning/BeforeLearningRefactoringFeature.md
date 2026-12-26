# `BeforeLearningRefactoringFeature` — Рефакторинг Этапа 0 и устранение дублирования `cost`

**Дата:** 26.12.2026
**Теги:** #features #learning #before-learning #refactoring #costs #step-errors #prompts #db-resilience
**Связанные документы:** [BeforeLearningRefactoringPlan.md](./BeforeLearningRefactoringPlan.md) · [BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md) · [BeforeLearningPlan.md](./BeforeLearningPlan.md) · [DB_MIGRATIONS.md](../../../../DB_MIGRATIONS.md)

---

## 1. Зачем

После завершения базового Этапа 0 (`BeforeLearning`, 25.12.2026) ревью выявило несколько остаточных долгов и дублирований:

1. В `ValidationRun.costs` чекеры сохраняли вложенный объект `slots: { A, B }`, хотя для наблюдаемости и FinOps достаточно суммарного плоского `StepCostEntry` по каждому чекеру.
2. Журналы ошибок `PipelineRun.stepErrors` и `ValidationRun.stepErrors` использовали два разных контракта (`step`/`attempts` против `subStep`/`slot`/`attempt`) и два раздельных нормализатора.
3. В enum `ValidationTargetKind` не было значения `regenerated` под будущий 2-й раунд валидации, а в `Chunk`, `PipelineRun`, `GeneratedPost`, коде, промптах и чанкинге тянулось мёртвое поле `format`.
4. 32 `.md`-файла промптов лежали плоско в `docs/Info_ForGeneration/` рядом с сырьём чанкинга `PRODUCT_FACTS.md`, а `DEFAULT_OUT` в `titleParser.ts` вёл на несуществующий путь.
5. `pg.Pool` и `PrismaClient` работали без лимитов пула, обработчика обрывов idle-соединений, закрытия внешнего пула на `$disconnect()` и централизованных ретраев транзиентных сбоев Supabase pooler (`:6543`).
6. Стоимость этапов дублировалась сразу на двух уровнях:
   - **Уровень 1 (колонки БД):** `EvalRun.cost`, `RegenerationRun.cost` и `PunctuationRun.cost` повторяли данные из `PipelineRun.costs`.
   - **Уровень 2 (JSON внутри `ValidationRun`):** `analysis[].cost`, `checks[].cost` и `summary.cost` повторяли данные из `ValidationRun.costs`.

Этот рефакторинг закрывает все 7 пунктов: упрощает контракты `costs` и `stepErrors`, вводит `ValidationTargetKind.regenerated`, раскладывает `.md`-промпты зеркально БД, добавляет слой устойчивости к обрывам БД, полностью вычищает мёртвое поле `format` и устраняет дублирование `cost` на обоих уровнях (оставив `PipelineRun.costs` и `ValidationRun.costs` единственными источниками истины).

---

## 2. Что было переиспользовано (границы FSD)

- `src/shared/lib/costs.ts` — единый изоморфный контракт `StepCostEntry`, `StepCostsMap`, `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS`, `flattenStepCosts`, `normalizeStepCostsMap`, `sumStepCosts`, `mergePipelineAndValidationCosts`. Новые нормализаторы не вводились.
- `src/shared/lib/net/with-retry.ts` — переиспользован `RETRY_DEFAULTS.attempts` (3) в новом `db-retry.ts`.
- `src/features/pipeline/lib/prisma-errors.ts` — `isMissingParentError()` сохранён; коды `P2025` и `P2003` жёстко исключены из DB-ретраев.
- `src/features/prompts/config/prompt-files.config.ts` — единый реестр путей всех 32 `.md`-файлов для `seed-prompt-files.ts`, `seed-validation-files.ts` и `export-prompts.ts`.
- `src/db/prisma.ts` — единственная точка создания `pg.Pool` и расширенного `PrismaClient`.

---

## 3. Архитектура и ключевые изменения

### 3.1. Плоский `ValidationRun.costs` без `slots: { A, B }`

- В `runChecker()` (`src/features/validation/Validation/steps/checkers/run-checker.ts`) x2-ансамбль (слоты A и B) и `mergeEnsembleIssues()` сохранены без изменений бизнес-логики, но вместо `slotMeta` возвращается суммарная мета-информация чекера (`cost`, `model: "${resA.model} + ${resB.model}"`, `fallback`, `attempts`).
- В `runTrackedChecker()` (`src/features/validation/Validation/index.ts`) в `ValidationRun.costs` пишется плоский `StepCostEntry` (`{ cost, model, fallback, attempts, durationMs }`) без вложенного поля `slots` (включая частичную цену в блоке `finally` при падении/отмене соседнего чекера).
- Опциональное поле `slots?` в типе `StepCostEntry` ([costs.ts](../../../../src/shared/lib/costs.ts)) сохранено, потому что оно по-прежнему используется для `PipelineRun.costs.drafts` (слоты `"1" | "2" | "3"`), а нормализатор читает старые слотовые записи обратно совместимо.

### 3.2. Единый контракт ошибок `StepErrorEntry`

В [step-errors.ts](../../../../src/shared/lib/step-errors.ts) раздельные структуры заменены на единый параметризованный контракт:

```ts
export interface StepErrorEntry<S extends string = string> {
  step: S;
  message: string;
  fatal: boolean;
  attempts?: number;
  model?: string | null;
  at: string;
}

export type PipelineStepError = StepErrorEntry<PipelineErrorStep>;
export type ValidationStepError = StepErrorEntry<ValidationErrorStep>;
```

- `PipelineErrorStep`: `bundle | eval | assembled | cleaned | drafts | judge | regeneration | punctuation | title | timeout` (без подэтапов валидации).
- `ValidationErrorStep`: `analyst | groundedness | compliance | voice_tone | ai_tells | structure | synthesizer`.
- Во всех точках записи ошибок валидации (`Validation/index.ts`, `analyst/index.ts`, `run-checker.ts`) используются `step` и `attempts` без поля `slot` (принадлежность слота сохраняется в префиксе `message`, например `ai_tells/B: ...`).
- Единый `normalizeStepErrors<S>()` используется в `src/features/analytics/server/aggregations.ts` для обоих источников с fallback на исторические `subStep`/`attempt`.

### 3.3. Миграции БД и полное удаление мёртвого поля `format`

Применены **две ручные миграции** по протоколу [DB_MIGRATIONS.md](../../../../DB_MIGRATIONS.md):

1. **`20261226160500_before_learning_refactoring`** — [migration.sql](../../../../prisma/migrations/20261226160500_before_learning_refactoring/migration.sql):
   - `ALTER TYPE "ValidationTargetKind" ADD VALUE IF NOT EXISTS 'regenerated';`
   - `DROP COLUMN IF EXISTS "format"` в `Chunk`, `PipelineRun`, `GeneratedPost`.
   - Синхронно расширен TS-тип `ValidationTargetKind` (`"generated" | "regenerated" | "human_final"`), при этом `@unique` на `ValidationRun.generatedPostId` пока оставлен до включения 2-го раунда.
2. **`20261226164500_drop_duplicate_step_cost_columns`** — [migration.sql](../../../../prisma/migrations/20261226164500_drop_duplicate_step_cost_columns/migration.sql):
   - `DROP COLUMN IF EXISTS "cost"` в `EvalRun`, `RegenerationRun`, `PunctuationRun`.
   - Обе миграции зарегистрированы в `_prisma_migrations`; после применения проверка `information_schema.columns` подтвердила отсутствие колонки `cost` во всех трёх таблицах (`Remaining cost columns: []`).

Мёртвое поле `format` полностью удалено из всей цепочки:
- **Чанкинг (`src/scripts/chunking/`):** `lib/types.ts`, `best/{chunk,config,load}.ts`, `swipe/{chunk,load}.ts` (маркер `"FORMAT"` оставлен в `swipe/config.ts` как граница строк при парсинге `SWIPES.md`).
- **Retrieval (`src/features/retrieval/`):** `AnchorProfile`, `ScoredChunk`, SQL-запросы (`profile`, `recall`, `spices/{best,swipe,common}`), удалена `matchFormat()`, очищены `matchScheme()` и `schemeApplicable` в `rrf.ts`.
- **Генерация и заголовок (`src/features/generation/`):** `BodyGeneration`, `Generation`, `title/{types,prompt/title-assemble}`, `Title_Base_Prompt.md` (убран `{{format}}`) и `REQUIRED_PLACEHOLDERS.Title_Base_Prompt` в `prompt-files.config.ts`.
- **Валидация, перегенерация, пайплайн, аналитика, `pipeline-run`:** убраны проброс `format`, заголовки `- Формат:`, упоминание `format` в `Validation_Structure_Prompt.md` (пересижен вместе с `Title_Base_Prompt`), чтения/маппинги в `aggregations.ts`, `run-from-db.ts`, `from-db.ts`, `api/runs.ts` и затронутых тестах/скриптах.

### 3.4. Реорганизация 32 `.md`-промптов зеркально БД

Все 32 промпт-файла разложены внутри `docs/Info_ForGeneration/` зеркально таблицам БД (`generation/` — 23 файла для `PromptGenerationsFiles`, `validation/` — 9 файлов для `ValidationFiles`), сырьё `PRODUCT_FACTS.md` перенесено в `docs/Facts:Case:Best/PRODUCT_FACTS.md`, старые пустые подпапки `Markers/` и `Skills/` удалены:

```text
docs/Info_ForGeneration/
├── generation/   ← PromptGenerationsFiles (23 файла: core/, body/, cleaner/, judge/, title/, regeneration/, punctuation/, markers/, skills/)
└── validation/   ← ValidationFiles (9 файлов: eval/Eval_Judge_Prompt.md + 8 промптов валидации)
```

Обновлены пути в `src/features/prompts/config/prompt-files.config.ts` и во всех прямых ссылках в коде, скриптах, бенчмарках и тестах (`assemble.test.ts`, `markers-compat.test.ts`, `title.test.ts`, `titleParser.ts` — починен `DEFAULT_OUT`, `clean-prompt-files.ts`, `run-punctuation-benchmark.ts`, `run-slop-benchmark.ts`, `calibrate-best-checkers-from-files.ts`, `best/llm-validating/config.ts`, `fact/chunk.ts`).

### 3.5. Централизованные выборочные ретраи БД и настройка `pg.Pool`

- **[src/shared/lib/net/db-retry.ts](../../../../src/shared/lib/net/db-retry.ts):**
  - `DB_RETRY_DEFAULTS`: `attempts = RETRY_DEFAULTS.attempts` (3), `baseDelayMs = 200`, `maxDelayMs = 2000`, `jitterRatio = 0.25`.
  - `isTransientDbError()` обходит цепочку ошибки (`cause`, `meta.driverAdapterError`):
    - **ретраит:** Prisma `P1001`, `P1002`, `P1017`, `P2024`, `P2028`, `P2034`; Postgres SQLSTATE `40001`, `40P01`, `08000`, `08003`, `08006`, `57P01`; сетевые коды `ECONNRESET`, `ETIMEDOUT`, `EPIPE`, `ENOTFOUND`, `ECONNREFUSED` и сообщения об обрыве соединения;
    - **никогда не ретраит:** `P2002`, `P2003`, `P2025` (и прочие `P20xx`), `PrismaClientValidationError`, `PromptStaleSeedError`, `AbortError`.
    - `preExecutionOnly: true` (для `create`/`createMany`) допускает повтор только при `P1001`, `P2024`, `ECONNREFUSED`, `ENOTFOUND`.
  - `AsyncLocalStorage` (`runInsideDbTransaction` / `isInsideDbTransaction`) отключает per-query ретраи внутри открытой интерактивной транзакции.
- **[src/db/prisma.ts](../../../../src/db/prisma.ts):**
  - лимиты `pg.Pool`: `max = 10` (`DB_POOL_MAX`), `idleTimeoutMillis = 30_000` (`DB_POOL_IDLE_TIMEOUT_MS`), `connectionTimeoutMillis = 10_000` (`DB_POOL_CONNECTION_TIMEOUT_MS`);
  - `pool.on("error", ...)` предотвращает падение процесса на обрыве idle-соединения;
  - `transactionOptions: { maxWait: connectionTimeoutMillis, timeout: 15_000 }`;
  - `$extends({ query: { $allModels: { $allOperations } } })` автоматически оборачивает чтения и идемпотентные записи в `withDbRetry`, а `create*` — в `preExecutionOnly`;
  - `Proxy` оборачивает `$transaction(fn)` в `runInsideDbTransaction` и закрывает внешний `pg.Pool` при `$disconnect()`.
- Идемпотентные транзакции (`prompt-service.ts`) и raw-апдейты (`recordPipelineRunCost`, `recordValidationRunCost`, `sweepStaleRuns`) обёрнуты в `withDbRetry` снаружи целиком.

### 3.6. Устранение дублирования `cost` в БД и JSON `ValidationRun`

Единственными источниками истины по цене стали:
- `PipelineRun.costs` — 7 собственных шагов (`eval`, `cleaned`, `drafts`, `judge`, `regeneration`, `punctuation`, `title`);
- `ValidationRun.costs` — 7 плоских подэтапов (`analyst`, `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `synthesizer`).

In-memory возвраты шагов (`EvalResult.cost`, `FinalReport.cost`, `JudgeResult.cost`, `RunRegenerationOutput.cost`, `RunPunctuationOutput.cost`, `CheckerResult.cost`, `ValidationSummary.cost` и локальный учёт стоимости аналитика/синтезатора) **сохранены**, чтобы оркестраторы продолжали передавать честную сумму (включая частичные расходы при сбоях) в `recordPipelineRunCost` / `recordValidationRunCost`.

#### Уровень 1 — колонки БД (`EvalRun`, `RegenerationRun`, `PunctuationRun`)

- **Запись:**
  - `eval`: убрано `cost` из `EvalRunRow` и `toEvalRunRow()` ([eval/types.ts](../../../../src/features/retrieval/eval/types.ts)); автономный `npm run retrieve` больше не сохраняет цену в `EvalRun`.
  - `regeneration`: убрано `cost` из `PersistRegenerationInput` ([regeneration.types.ts](../../../../src/features/regeneration/types/regeneration.types.ts)), `saveRegenerationRun()` ([persist-regeneration.ts](../../../../src/features/regeneration/lib/persist-regeneration.ts)) и всех трёх вызовов `persist(...)` (`skipped`, `done`, `failed`) в [regeneration/index.ts](../../../../src/features/regeneration/index.ts).
  - `punctuation`: убрано `cost` из `PersistPunctuationInput` ([punctuation.types.ts](../../../../src/features/punctuation/types/punctuation.types.ts)), `savePunctuationRun()` ([persist-punctuation.ts](../../../../src/features/punctuation/lib/persist-punctuation.ts)) и обоих вызовов `persist(...)` (`done`/`clean`, `failed`) в [punctuation/index.ts](../../../../src/features/punctuation/index.ts).
- **Чтение и UI:**
  - Убран `cost: true` из `select` в [api/punctuation/route.ts](../../../../src/app/api/punctuation/route.ts) и [api/regeneration/route.ts](../../../../src/app/api/regeneration/route.ts).
  - Убрано поле `cost` у `regeneration` и `punctuation` в [run-from-db.ts](../../../../src/features/pipeline-run/server/run-from-db.ts), [from-db.ts](../../../../src/features/pipeline-run/model/from-db.ts), [model/types.ts](../../../../src/features/pipeline-run/model/types.ts), [store.ts](../../../../src/features/pipeline-run/model/store.ts), [api/punctuation.ts](../../../../src/features/pipeline-run/api/punctuation.ts) и [api/regeneration.ts](../../../../src/features/pipeline-run/api/regeneration.ts).
  - [PunctuationBlock.tsx](../../../../src/features/pipeline-run/ui/blocks/PunctuationBlock.tsx) и [RegenerationBlock.tsx](../../../../src/features/pipeline-run/ui/blocks/RegenerationBlock.tsx) отображают напрямую проп `totalCost` (из `run.costs?.punctuation` и `run.costs?.regeneration`).

#### Уровень 2 — вложенный JSON `ValidationRun` (`analysis[]`, `checks[]`, `summary`)

- **Запись:**
  - `AnalysisEntry` ([validation-flow.types.ts](../../../../src/features/validation/Validation/types/validation-flow.types.ts)) и обе точки сборки `analystEntry` в [Validation/index.ts](../../../../src/features/validation/Validation/index.ts) больше не содержат `cost`.
  - `CheckerEntry` ([checkers/types.ts](../../../../src/features/validation/Validation/steps/checkers/types.ts)) и `toCheckerEntry()` ([run-checker.ts](../../../../src/features/validation/Validation/steps/checkers/run-checker.ts)) больше не содержат `cost` (`CheckerResult.cost` сохранён для расчёта `Math.max(totalCost, result?.cost ?? 0)` перед `recordSubCost`).
  - В [persist-validation.ts](../../../../src/features/validation/lib/persist-validation.ts) добавлен `summaryForDb()`: при записи `ValidationRun.summary` в `updateValidationRunPartial()` и `saveValidationRun()` поле `cost` вырезается без изменения in-memory контракта `ValidationSummary`.
  - Три скрипта калибровки/бенчмарков ([calibrate-best-checkers.ts](../../../../src/features/validation/scripts/calibrate-best-checkers.ts), [run-slop-benchmark.ts](../../../../src/features/validation/scripts/run-slop-benchmark.ts), [calibrate-best-checkers-from-files.ts](../../../../src/shared/lib/test-runs/calibrate-best-checkers-from-files.ts)) обновлены под новый `CheckerEntry` и считают `totalCost`/`checkersCost` напрямую по `trackedCost`.
- **Чтение и UI (без обратной совместимости со старым JSON):**
  - В [api/validation.ts](../../../../src/features/pipeline-run/api/validation.ts) `normalizeEntry()`, `fetchValidationSnapshot()` и `fetchValidationPassport()` принимают `costsRaw` (`body?.costs`) и гидрируют цены подэтапов **строго** из `flattenStepCosts(costsRaw, VALIDATION_COST_STEPS)` — fallback на старые `entry.cost` / `check.cost` / `summary.cost` отсутствует.
  - В [from-db.ts](../../../../src/features/pipeline-run/model/from-db.ts) добавлено `costs?: unknown` в `RunFromDb.validation` с пробросом в `normalizeEntry(...)`.
  - `ValidationSummaryView.cost` стал `number | null` ([model/types.ts](../../../../src/features/pipeline-run/model/types.ts)); в [ValidationBlock.tsx](../../../../src/features/pipeline-run/ui/blocks/ValidationBlock.tsx) `hasCostBreakdown` / `breakdownTotal` показывают `—`, если ни одной цены нет, и суммируют доступные подэтапы при частичном заполнении `ValidationRun.costs`.
  - `src/app/api/validation/route.ts` и `src/features/analytics/server/aggregations.ts` уже работали поверх `ValidationRun.costs` (в роуте поправлен только комментарий).

---

## 4. Итоговый поток данных по ценам и ошибкам

```mermaid
flowchart LR
    subgraph Steps["In-memory этапы (cost сохраняется)"]
        E["eval / regeneration / punctuation / title / drafts / cleaned / judge"]
        V["analyst / 5 чекеров x2 / synthesizer"]
    end

    subgraph DB["Единые источники истины в БД"]
        PRC["PipelineRun.costs (7 шагов) + stepErrors"]
        VRC["ValidationRun.costs (7 плоских подэтапов) + stepErrors"]
        CHILD["EvalRun / RegenerationRun / PunctuationRun (без cost)"]
        VJSON["ValidationRun.analysis / checks / summary (без cost)"]
    end

    subgraph Read["API, Аналитика, UI"]
        API["GET /api/runs, /api/validation, run-from-db, aggregations"]
        UI["RunCard, /compare, ValidationBlock (strict costs)"]
    end

    E -->|"recordPipelineRunCost"| PRC
    E -->|"persist без cost"| CHILD
    V -->|"recordValidationRunCost"| VRC
    V -->|"summaryForDb / без cost"| VJSON

    PRC --> API
    VRC --> API
    API -->|"mergePipelineAndValidationCosts + flattenStepCosts"| UI
```

---

## 5. Решения и граничные случаи

- **Автономный `npm run retrieve`:** по решению владельца `EvalRun.cost` удалён несмотря на отсутствие родительского `PipelineRun` — приоритетом стало полное устранение дублирования.
- **Исторические строки `ValidationRun`:** по решению владельца read-only fallback на `analysis[].cost` / `checks[].cost` / `summary.cost` **не добавлен** (исторические записи были тестовыми). При `ValidationRun.costs = null` клиент возвращает `null` и UI отображает `—`.
- **Обратная совместимость, которая осталась из первого прохода рефакторинга (`08f63fc`):**
  - `src/shared/lib/costs.ts` продолжает читать старый формат `slots` (и нужен для `PipelineRun.costs.drafts`);
  - `src/shared/lib/step-errors.ts` продолжает читать legacy-поля `subStep`/`attempt` в `normalizeStepErrors()`.
- **Частичные расходы при сбое:** при падении `eval` / `regeneration` / `punctuation` / чекеров / аналитика накопленная стоимость по-прежнему пишется в `PipelineRun.costs` или `ValidationRun.costs`, хотя дочерние таблицы и JSON-блоки `ValidationRun` поля `cost` не хранят.
- **Отсутствие `cost` в `ValidationRun.summary` в БД:** защита реализована в слое записи (`summaryForDb()` в `persist-validation.ts`), поэтому ни `enqueueWrite`, ни финальный `saveValidationRun` не запишут дубль в БД даже при передаче полного in-memory `ValidationSummary`.

---

## 6. Верификация

Проверено после финального шага (устранение дублирования `cost`):
- `prisma format`, `prisma validate`, `prisma generate` — успешно.
- Миграция `20261226164500_drop_duplicate_step_cost_columns` применена и зарегистрирована в `_prisma_migrations`; `Remaining cost columns: []`.
- `npm run typecheck` (`tsc --noEmit`) — без ошибок.
- Unit-тесты:
  - `test:retrieval` — 39/39 (включая проверку `"cost" in row === false` в `eval.db.test.ts`);
  - `test:punctuation` — 11/11 (включая проверки отсутствия `cost` в `persisted` при `clean` и `failed` при сохранённом `out.cost`);
  - `test:regeneration` — 6/6 (включая проверки отсутствия `cost` в `persisted` при `skipped` и `failed`);
  - `test:pipeline` — 18/18;
  - `test:validation` — 109/109 (фикстуры `CheckerEntry`/`AnalysisEntry` в 7 тестах очищены от `cost`).
- Точечная smoke-проверка `normalizeEntry()` подтвердила чтение цен строго из `costsRaw` и возврат `null` при `costsRaw = null`, даже если старые `cost` присутствуют во входном JSON.
