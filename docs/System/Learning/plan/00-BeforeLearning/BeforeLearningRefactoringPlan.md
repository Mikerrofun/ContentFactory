> **Статус: ✅ РЕАЛИЗОВАНО (26.12.2026).** Актуальное описание после рефакторинга зафиксировано в [BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md).
> Основан на ревью реализованного Этапа 0: [BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md) · [BeforeLearningPlan.md](./BeforeLearningPlan.md).

---

# План реализации рефакторинга Этапа 0 (`BeforeLearning`)

> **Обязательный старт (правило `AGENTS.md`):** перед любыми правками изучи существующий код и документацию, ничего не придумывай с нуля:
> 1. [`docs/PROJECT_MAP.md`](../../../../PROJECT_MAP.md) — карта документации и структуры проекта (актуальный канон и связи между модулями).
> 2. [`docs/DB_MIGRATIONS.md`](../../../../DB_MIGRATIONS.md) — **критично для БД**: `prisma migrate dev` и `prisma db push` виснут на пулере Supabase `:6543`; миграцию enum `ValidationTargetKind` применять **строго** по ручному протоколу (§3).
> 3. [`BeforeLearningFeature.md`](../../feature/BeforeLearningFeature.md) — фактическое устройство реализованного Этапа 0.

---

## 1. Контекст проекта (что изучить перед работой — строго по задаче)

### Задача 1 — Упрощение `ValidationRun.costs` (убрать `slots: { A, B }`)
- `src/shared/lib/costs.ts` — единый контракт `StepCostEntry` / `StepCostsMap`, `normalizeStepCostEntry`, `sumStepCosts`, `mergePipelineAndValidationCosts`. Важно: `slots` в `StepCostEntry` всё ещё используется в `PipelineRun.costs.drafts` (слоты `"1" | "2" | "3"`), поэтому само опциональное поле `slots?` в `StepCostEntry` сохраняется, а убирается только запись `slots: { A, B }` для чекеров валидации.
- `src/features/validation/Validation/index.ts` — функция `runTrackedChecker()` (записывает `slots: { A, B }` в `ValidationRun.costs`) и вызовы `recordSubCost()`.
- `src/features/validation/Validation/steps/checkers/run-checker.ts` и `types.ts` — раннер x2-ансамбля (`slotMeta` в `CheckerResult`), расчёт суммарного `cost`, `model`, `attempts`, `fallback`.
- `src/features/pipeline/__tests__/before-learning.test.ts` — unit-тест `StepCostsMap` (сейчас содержит фикстуру `groundedness.slots.A/B`).

### Задача 2 — Унификация `src/shared/lib/step-errors.ts` (единый контракт как у `costs.ts`)
- `src/shared/lib/step-errors.ts` — текущие раздельные интерфейсы `PipelineStepError` (`step`, `attempts`) и `ValidationStepError` (`subStep`, `slot?: "A" | "B"`, `attempt`), плюс два нормализатора (`normalizePipelineStepErrors`, `normalizeValidationStepErrors`).
- `src/features/pipeline/index.ts`, `src/features/pipeline/lib/pipeline-run.ts`, `src/features/pipeline/lib/zombie-guard.ts` — все места формирования и записи `PipelineRun.stepErrors`.
- `src/features/generation/Generation/types/generation-flow.types.ts` и `src/features/generation/Generation/index.ts` — колбэк `onStepError` (ошибка `cleaned`).
- `src/features/validation/Validation/index.ts`, `types/validation-flow.types.ts`, `steps/analyst/{index,types}.ts`, `steps/checkers/{run-checker,types}.ts`, `src/features/validation/lib/persist-validation.ts` — все места формирования и записи `ValidationRun.stepErrors`.
- `src/features/analytics/server/aggregations.ts` — чтение и объединение ошибок из `PipelineRun.stepErrors` и `ValidationRun.stepErrors` (сейчас два раздельных цикла с разными нормализаторами).

### Задача 3 — Миграция БД: расширение `ValidationTargetKind` + удаление мёртвых колонок `format`
- `prisma/schema.prisma` — `enum ValidationTargetKind` (`generated | human_final`), а также колонки `format String?` в трёх таблицах: `Chunk` (L60), `PipelineRun` (L256), `GeneratedPost` (L414).
- `docs/DB_MIGRATIONS.md` — ручной протокол применения SQL-миграции (`ALTER TYPE "ValidationTargetKind" ADD VALUE 'regenerated'` + `DROP COLUMN "format"` в `Chunk`, `PipelineRun`, `GeneratedPost`).
- `src/features/validation/Validation/types/validation-flow.types.ts` — TypeScript-тип `ValidationTargetKind` (должен синхронно совпадать с Prisma enum).

### Задача 4 — Реорганизация `.md`-файлов промптов зеркально БД
- `src/features/prompts/config/prompt-files.config.ts` — **единый источник правды** по путям всех 32 промпт-файлов (`ALL_PROMPT_FILES`, используется в `seed-prompt-files.ts`, `seed-validation-files.ts` и `export-prompts.ts`).
- Все остальные TS-файлы, напрямую ссылающиеся на `.md`-пути (проверить и обновить каждый):
  - `src/features/generation/BodyGeneration/__tests__/assemble.test.ts` (читает `Body_Base_Prompt.md`),
  - `src/features/generation/BodyGeneration/__tests__/markers-compat.test.ts` (читает 4 файла маркеров),
  - `src/features/generation/title/__tests__/title.test.ts` (читает `Title_Base_Prompt.md`),
  - `src/features/generation/title/titleParser/titleParser.ts` (`DEFAULT_OUT` для `title-examples.md` — сейчас ведёт в несуществующий `Skills/title-examples.md`),
  - `src/features/generation/BodyGeneration/scripts/clean-prompt-files.ts` (пути к `VOICE/GUARDRAILS/STANDARD`),
  - `src/features/punctuation/scripts/run-punctuation-benchmark.ts` (`PROMPT_PATH`),
  - `src/features/validation/scripts/run-slop-benchmark.ts` (пути к промптам валидации),
  - `src/shared/lib/test-runs/calibrate-best-checkers-from-files.ts` (пути к промптам валидации и `GUARDRAILS`),
  - `src/scripts/chunking/best/llm-validating/config.ts` (пути к 4 файлам маркеров),
  - `src/scripts/chunking/fact/chunk.ts` (`PRODUCT_FACTS_PATH` и `SOURCE_PF` — сырьё чанкинга, переносится из папки промптов в `docs/Facts:Case:Best/`).

### Задача 5 — Централизованные выборочные ретраи БД и настройка `pg.Pool`
- `src/db/prisma.ts` — синглтон `PrismaClient` с `PrismaPg(pool)` и голым `new Pool({ connectionString })` без таймаутов и обработчика ошибок пула.
- `src/shared/lib/net/with-retry.ts` — существующий `RETRY_DEFAULTS` (`attempts: 3`) и паттерн `withRetry` (ориентир по стилю и константам, не дублировать хаотично).
- `src/features/pipeline/lib/prisma-errors.ts` — существующий хелпер распознавания ошибок Prisma (`isMissingParentError`); проверить формат кодов ошибок в проекте.
- `src/features/prompts/lib/prompt-service.ts` — транзакции `updatePrompt`, `rollbackPrompt`, `backfillPromptRevisions` (критичные write-операции, идемпотентные благодаря `contentHash` + `FOR UPDATE`).
- `src/features/pipeline/lib/pipeline-run.ts`, `src/features/validation/lib/persist-validation.ts` — записи `PipelineRun` и `ValidationRun` (проверить, какие операции покрываются Prisma `$extends`, а какие транзакции/$executeRaw требуют явной обёртки `withDbRetry`).

### Задача 6 — Полное удаление мёртвого поля `format` из кода, промптов и чанкинга
- **Схема БД:** `prisma/schema.prisma` (`Chunk.format`, `PipelineRun.format`, `GeneratedPost.format` — удаляются в рамках миграции Задачи 3).
- **Чанкинг (`src/scripts/chunking/`):**
  - `src/scripts/chunking/lib/types.ts` (`BestChunk.format`, `SwipeChunk.format`),
  - `src/scripts/chunking/best/{chunk,config,load}.ts` (`FORMAT_LABEL_RE`, `extractFormat`, запись `format`),
  - `src/scripts/chunking/swipe/{chunk,load}.ts` (убрать запись `format` в JSON и БД; **ВАЖНО:** в `swipe/config.ts` поле `"FORMAT"` в `SWIPE_FIELDS` / `SINGLE_LINE_FIELDS` **оставить**, т.к. это маркер границы строк при парсинге сырого `SWIPES.md`, аналогично `SOURCE`/`ANGLE`/`CTA_TYPE`).
- **Retrieval (`src/features/retrieval/`):**
  - `types/retrieval.types.ts` (`AnchorProfile.format`, `ScoredChunk.format`),
  - `steps/profile/profile.ts`, `steps/recall/recall.ts`, `steps/spices/{best,swipe,common}.ts` (SQL `SELECT` и маппинг `format`),
  - `lib/matching.ts` (мёртвая `matchFormat()` и пара `[anchor.format, cand.format]` в `matchScheme()`),
  - `lib/rrf.ts` (условие `(anchor.format && cand.format)` в `schemeApplicable`),
  - тесты: `retrieval/__tests__/{dedup,eval.judge,eval.trace,proxy,retrieval}.test.ts`.
- **Генерация и заголовок (`src/features/generation/`):**
  - `BodyGeneration/types/generation.types.ts` (`GenerationInput`, `GenerationResult`, `GeneratedPostMeta`), `BodyGeneration/lib/persist-generation.ts`, `BodyGeneration/run.ts` (`GEN_FORMAT`),
  - `Generation/types/generation-flow.types.ts`, `Generation/index.ts`,
  - `title/types/title.types.ts`, `title/prompt/title-assemble.ts` (убрать `formatPart` и `.replaceAll("{{format}}", ...)`),
  - промпт `Title_Base_Prompt.md` (убрать `{{format}}` в строке `Пиллар: {{pillar}}{{format}}` → `Пиллар: {{pillar}}.`) + `src/features/prompts/config/prompt-files.config.ts` (убрать `"{{format}}"` из `REQUIRED_PLACEHOLDERS.Title_Base_Prompt`) + пересид `Title_Base_Prompt` в БД;
  - тесты: `BodyGeneration/__tests__/assemble.test.ts`, `Generation/__tests__/costs.test.ts`, `title/__tests__/title.test.ts`.
- **Валидация и перегенерация (`src/features/validation/`, `src/features/regeneration/`):**
  - `Validation/types/validation-flow.types.ts`, `Validation/index.ts`,
  - `Validation/steps/analyst/{types,prompt}.ts`,
  - `Validation/steps/checkers/{groundedness,compliance,voice-tone,ai-tells,structure}/{types,prompt}.ts` (убрать `format` и `if (input.format) header.push(...)`),
  - `Validation_Structure_Prompt.md` (упоминание `format` в строке метаданных `User:` — убрать и пересидить `Validation_Structure_Prompt`),
  - скрипты калибровки: `src/features/validation/scripts/{calibrate-best-checkers,calibrate-runs,describe-best,run-slop-benchmark}.ts`, `src/shared/lib/test-runs/calibrate-best-checkers-from-files.ts`,
  - `regeneration/{types/regeneration.types,index,steps/input,steps/prompt}.ts` (убрать строку `- Формат: ${prepared.format ?? "не указан"}`),
  - тесты: `Validation/__tests__/**/*.test.ts` (9 файлов), `regeneration/__tests__/regeneration.test.ts`.
- **Пайплайн, аналитика и чтение прогона (`src/features/{pipeline,analytics,pipeline-run}/`):**
  - `pipeline/{index,types,lib/pipeline-run}.ts` + `pipeline/__tests__/{pipeline,before-learning}.test.ts`,
  - `analytics/{types/analytics.types,server/aggregations}.ts`,
  - `pipeline-run/{server/run-from-db,model/from-db,api/runs}.ts`.

---

## 2. Потоки и требования по задачам (Flow)

### Flow 1 — Плоский `ValidationRun.costs` без `slots: { A, B }`
1. В `run-checker.ts` x2-ансамбль (Слот A + Слот B параллельно) и `mergeEnsembleIssues()` продолжают работать **без изменения бизнес-логики проверок**.
2. На выходе `runChecker()` вместо детального `slotMeta` возвращается суммарная мета-информация чекера: `cost` (`resA.cost + resB.cost`), `model` (`"${resA.model} + ${resB.model}"`), `fallback` (`resA.fallback || resB.fallback`), `attempts` (`resA.attempts + resB.attempts`).
3. В `runTrackedChecker()` (`src/features/validation/Validation/index.ts`):
   - локально суммируются сгоревшие и успешные траты обоих вызовов (`totalCost`, `attempts`, `fallback`, `modelA`/`modelB` → объединённая строка `model`);
   - в `finally` вызывается `recordSubCost(step, entry)` с плоским `StepCostEntry`: `{ cost, model, fallback, attempts, durationMs }` — **без поля `slots`**.
   - при падении/отмене одного из слотов частичная накопленная стоимость по-прежнему записывается в `ValidationRun.costs` атомарным JSONB-merge.
4. `src/shared/lib/costs.ts` продолжает читать старые записи с `slots` обратно совместимо (для уже сохранённых в БД прогонов ничего не ломается).

### Flow 2 — Единый контракт ошибок `StepErrorEntry` (`src/shared/lib/step-errors.ts`)
1. В `src/shared/lib/step-errors.ts` заменить пару `PipelineStepError` / `ValidationStepError` на **единый параметризованный контракт**:
   - `StepErrorEntry<S extends string = string>`: `{ step: S; message: string; fatal: boolean; attempts?: number; model?: string | null; at: string }` (без `subStep` и без `slot: "A" | "B"`).
   - Типизированные алиасы: `PipelineStepError = StepErrorEntry<PipelineErrorStep>` и `ValidationStepError = StepErrorEntry<ValidationErrorStep>` (где `ValidationErrorStep` — объединение 7 подэтапов: `"analyst" | "groundedness" | "compliance" | "voice_tone" | "ai_tells" | "structure" | "synthesizer"`, или `ValidationStepId`).
2. Оставить **один общий нормализатор** `normalizeStepErrors<S extends string = string>(raw: unknown): StepErrorEntry<S>[]`.
   - **Обратная совместимость при чтении исторических JSON:** если в старой записи `ValidationRun.stepErrors` встречается поле `subStep` (и нет `step`), нормализатор должен читать `raw.step ?? raw.subStep` (и `raw.attempts ?? raw.attempt`), чтобы уже записанные строки в БД не потерялись в аналитике.
3. Во всех местах записи ошибок валидации (`Validation/index.ts`, `analyst/index.ts`, `run-checker.ts`):
   - писать `step` вместо `subStep`, `attempts` вместо `attempt`, убрать поле `slot` (если важно сохранить контекст слота в тексте диагностики, он уже есть в префиксе `message`, напр. `ai_tells/B: ...`).
4. В `src/features/analytics/server/aggregations.ts` перевести оба чтения (`PipelineRun.stepErrors` и `ValidationRun.stepErrors`) на единый `normalizeStepErrors()` с общей функцией аккумуляции.
5. **Инвариант без дублирования сохраняется:** `PipelineRun.stepErrors` хранит только шаги пайплайна (валидация туда не пишется), `ValidationRun.stepErrors` — только подэтапы валидации.

### Flow 3 — Миграция БД: `ValidationTargetKind` + удаление колонок `format`
1. В `prisma/schema.prisma`:
   - добавить `regenerated` в `enum ValidationTargetKind` (`generated`, `regenerated`, `human_final`);
   - удалить колонку `format String?` из моделей `Chunk`, `PipelineRun` и `GeneratedPost`.
2. В `src/features/validation/Validation/types/validation-flow.types.ts` расширить union-тип `ValidationTargetKind` до `"generated" | "regenerated" | "human_final"`.
3. Выполнить миграцию строго по ручному протоколу [`docs/DB_MIGRATIONS.md`](../../../../DB_MIGRATIONS.md):
   - `npx prisma validate`;
   - подготовить миграцию (`ALTER TYPE "ValidationTargetKind" ADD VALUE IF NOT EXISTS 'regenerated';` и `ALTER TABLE "Chunk" / "PipelineRun" / "GeneratedPost" DROP COLUMN IF EXISTS "format";` — учесть ограничение Postgres для `ALTER TYPE ... ADD VALUE`, при необходимости применить `ADD VALUE` и `DROP COLUMN` двумя отдельными SQL-вызовами/миграциями);
   - зарегистрировать checksum в `_prisma_migrations`, запустить `npx prisma generate`.
4. Ограничение `@unique` на `ValidationRun.generatedPostId` в этом рефакторинге **не менять** (в рантайме 2-й раунд пока не включён; фильтр `targetKind: "generated"` во всех точках чтения уже на месте).

### Flow 4 — Реорганизация `.md`-файлов промптов зеркально БД
1. Перенести 32 промпт-файла в чёткую двухуровневую структуру внутри `docs/Info_ForGeneration/`, зеркалящую таблицы БД `PromptGenerationsFiles` и `ValidationFiles`:
   ```text
   docs/Info_ForGeneration/
   ├── generation/                           ← PromptGenerationsFiles (23 файла)
   │   ├── core/                             ← PILLARS.md, VOICE.md, GUARDRAILS.md, STANDARD.md,
   │   │                                        VOICE_FINGERPRINT.md, STYLE_TRANSLATION.md, LESSONS.md
   │   ├── body/                             ← Body_Base_Prompt.md, Draft_Angles.md
   │   ├── cleaner/                          ← Generation_Cleaner_Prompt.md
   │   ├── judge/                            ← Judge_Base_Prompt.md, Generation_Judge_Rules.md
   │   ├── title/                            ← Title_Base_Prompt.md, title-examples.md, SKILL(Title_generation).md
   │   ├── regeneration/                     ← Regeneration_Prompt.md
   │   ├── punctuation/                      ← Punctuation_Prompt.md
   │   ├── markers/                          ← anti_markers.md, biomarkers.md, emotional_markers.md, fear_markers.md
   │   └── skills/                           ← SKILL.md (humanizer), copy-writing-principles.md
   └── validation/                           ← ValidationFiles (9 файлов)
       ├── eval/                             ← Eval_Judge_Prompt.md
       ├── Validation_SubAgents_Base_Prompt.md
       ├── Validation_Analyst_Prompt.md
       ├── Validation_Groundedness_Prompt.md
       ├── Validation_Compliance_Prompt.md
       ├── Validation_Voice_Tone_Prompt.md
       ├── Validation_AI_Tells_Prompt.md
       ├── Validation_Structure_Prompt.md
       └── Validation_Synthesizer_Prompt.md
   ```
2. Перенести сырьё чанкинга `docs/Info_ForGeneration/PRODUCT_FACTS.md` в `docs/Facts:Case:Best/PRODUCT_FACTS.md` и обновить константы `PRODUCT_FACTS_PATH` / `SOURCE_PF` в `src/scripts/chunking/fact/chunk.ts`.
3. Удалить старые опустевшие подпапки (`docs/Info_ForGeneration/Markers/`, `docs/Info_ForGeneration/Skills/`).
4. Обновить канонические пути в `src/features/prompts/config/prompt-files.config.ts` (`GENERATION_ENTRIES` и `VALIDATION_ENTRIES`).
5. Обновить все найденные ссылки на `.md`-пути в коде и тестах (список из §1: `assemble.test.ts`, `markers-compat.test.ts`, `title.test.ts`, `titleParser.ts` — починить `DEFAULT_OUT` на `docs/Info_ForGeneration/generation/title/title-examples.md`, `clean-prompt-files.ts`, `run-punctuation-benchmark.ts`, `run-slop-benchmark.ts`, `calibrate-best-checkers-from-files.ts`, `src/scripts/chunking/best/llm-validating/config.ts`).
6. Проверить через `grep` по `src/`, что не осталось ни одного битого пути на старые локации `.md`. Убедиться, что тексты нетронутых файлов не менялись (контроль: при пробном запуске сида все файлы, кроме обновлённых в Задаче 6 `Title_Base_Prompt` и `Validation_Structure_Prompt`, должны дать `unchanged`).

### Flow 5 — Централизованные выборочные ретраи БД и настройка `pg.Pool`
1. **Настройка `pg.Pool` (`src/db/prisma.ts`):**
   - задать разумные лимиты пула для Supabase pooler `:6543` (`max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, с возможностью переопределения через env при необходимости);
   - повесить `pool.on("error", (err) => console.error(...))`, чтобы обрыв idle-соединения в пуле не ронял процесс необработанным `Unhandled 'error' event`.
2. **Единый модуль `src/shared/lib/net/db-retry.ts`:**
   - классификатор `isTransientDbError(error: unknown): boolean`:
     - **ретраим:** Prisma-коды `P1001`, `P1002`, `P1017`, `P2024`, `P2034`; Postgres SQLSTATE `40001` (serialization_failure), `40P01` (deadlock_detected), `08000`/`08003`/`08006`/`57P01` (разрыв/рестарт соединения); сетевые коды `ECONNRESET`, `ETIMEDOUT`, `EPIPE`, `ENOTFOUND` и сообщения `Connection terminated unexpectedly` / `Client has encountered a connection error`.
     - **НЕ ретраим никогда:** `P2002` (unique), `P2003` (FK), `P2025` (not found), ошибки синтаксиса/схемы, бизнес-ошибки (`PromptStaleSeedError`, валидация) и `AbortError`.
   - функция `withDbRetry<T>(fn: () => Promise<T>, opts?: DbRetryOptions): Promise<T>`:
     - по умолчанию `attempts = RETRY_DEFAULTS.attempts` (3), exponential backoff + небольшой jitter (например, база `200 мс` → ~`200`, `600`, `1400` мс), логирование предупреждения при повторе;
     - не дублирует HTTP-специфичный `isRetryableStatus` из `with-retry.ts`, но переиспользует `RETRY_DEFAULTS.attempts`.
3. **Централизованное подключение ретраев:**
   - **Обычные операции Prisma (`src/db/prisma.ts` через `$extends`):**
     - повесить `$extends({ query: { $allModels: { async $allOperations({ operation, args, query }) { ... } } } })`;
     - оборачивать в `withDbRetry` безопасные идемпотентные операции: все чтения (`findUnique`, `findUniqueOrThrow`, `findFirst`, `findFirstOrThrow`, `findMany`, `count`, `aggregate`, `groupBy`) и идемпотентные записи (`update`, `updateMany`, `upsert`, `delete`, `deleteMany`);
     - **НЕ оборачивать слепо `create` / `createMany` внутри `$extends`** (если `INSERT` без внешнего ID успел закоммититься до разрыва ответа, повтор создаст дубль); либо для `create` ретраить только явные ошибки *до* установления соединения (`P1001`, `P2024`, `ECONNREFUSED`).
     - **Важно про транзакции:** внутри `prisma.$transaction(async (ptx) => ...)` нельзя ретраить отдельные запросы (в Postgres после ошибки транзакция переходит в aborted-состояние и требует полного отката). Если `$extends` срабатывает и на интерактивные транзакции — проверить поведение Prisma 7 и гарантировать, что запросы внутри `ptx` не зацикливаются, а сама транзакция ретраится целиком снаружи.
   - **Транзакции и `$executeRaw`:**
     - в `src/features/prompts/lib/prompt-service.ts` обернуть `prisma.$transaction(...)` целиком в `withDbRetry` (в `createPrismaStore().transaction` и в `backfillSingleRow`) — это 100% безопасно благодаря `contentHash` + `FOR UPDATE`;
     - обернуть в `withDbRetry` идемпотентные raw-апдейты `recordPipelineRunCost` (`src/features/pipeline/lib/pipeline-run.ts`), `recordValidationRunCost` (`src/features/validation/lib/persist-validation.ts`) и `sweepStaleRuns` (`src/features/pipeline/lib/zombie-guard.ts`).

### Flow 6 — Полное удаление мёртвого поля `format`
1. **Порядок выполнения:** удалять поле `format` одновременно с/сразу после миграции из Flow 3 (`DROP COLUMN "format"` в `Chunk`, `PipelineRun`, `GeneratedPost` + `npx prisma generate`), чтобы TypeScript-компилятор сразу подсветил все оставшиеся ссылки.
2. **Чанкинг (`src/scripts/chunking/`):**
   - убрать `format` из типов `BestChunk` и `SwipeChunk` (`lib/types.ts`);
   - в `best/chunk.ts`, `best/config.ts`, `best/load.ts` удалить `FORMAT_LABEL_RE`, `extractFormat()` и запись `format` в JSON/БД;
   - в `swipe/chunk.ts` и `swipe/load.ts` убрать извлечение и запись `format`, **сохранив `"FORMAT"` в `SWIPE_FIELDS` / `SINGLE_LINE_FIELDS` (`swipe/config.ts`)**, чтобы парсер карточек `SWIPES.md` продолжал корректно отсекать эту строку как границу поля.
3. **Retrieval (`src/features/retrieval/`):**
   - убрать `format` из `AnchorProfile` и `ScoredChunk` (`types/retrieval.types.ts`) и из всех SQL `SELECT`-запросов (`profile.ts`, `recall.ts`, `spices/best.ts`, `spices/swipe.ts`, `spices/common.ts`);
   - удалить неиспользуемую `matchFormat()` и пару `[anchor.format, cand.format]` из `matchScheme()` (`lib/matching.ts`);
   - убрать `(anchor.format && cand.format)` из `schemeApplicable` (`lib/rrf.ts`) — схема продолжает честно считаться по `sScheme` и `closingType`.
4. **Пайплайн, генерация, валидация, перегенерация, заголовок:**
   - в `pipeline/index.ts`, `pipeline/types.ts`, `pipeline/lib/pipeline-run.ts` убрать чтение `bundle.anchor.profile.format`, запись `format` в `PipelineRun` и проброс `format` во все шаги (`runGeneration`, `runValidation`, `runRegeneration`, `generateTitle`, `GenerationResult`, `PipelineOutput`);
   - в `BodyGeneration` (`types`, `persist-generation.ts`, `run.ts`) и `Generation` (`types`, `index.ts`) убрать `format` и `GEN_FORMAT`;
   - в `title/types/title.types.ts` и `title/prompt/title-assemble.ts` убрать `format`, `formatPart` и замену `{{format}}`; в `Title_Base_Prompt.md` заменить `Пиллар: {{pillar}}{{format}}` на `Пиллар: {{pillar}}.`, убрать `"{{format}}"` из `REQUIRED_PLACEHOLDERS.Title_Base_Prompt` (`prompt-files.config.ts`) и пересидить `Title_Base_Prompt` через `seed-prompt-files.ts --only=Title_Base_Prompt`;
   - в `Validation` (`types`, `index.ts`, `analyst/{types,prompt}.ts`, 5 чекеров `{types,prompt}.ts`, скрипты калибровки) убрать `format` и ветку `if (input.format) header.push(...)`; в `Validation_Structure_Prompt.md` убрать упоминание `format` из описания метаданных `User:` и пересидить через `seed-validation-files.ts --only=Validation_Structure_Prompt`;
   - в `regeneration` (`types`, `index.ts`, `steps/input.ts`, `steps/prompt.ts`) убрать `format` и мусорную строку `- Формат: ${prepared.format ?? "не указан"}`.
5. **Аналитика и чтение прогона:**
   - убрать `format` из `PipelineRunListItem` и `listPipelineRuns()` (`analytics`), `RunFromDbPayload`, `getRunFromDb()`, `serializeRunForCompare()` (`pipeline-run/server/run-from-db.ts`), `RunFromDb` (`pipeline-run/model/from-db.ts`) и `pipeline-run/api/runs.ts`.
6. **Проверка чистоты:** финальный `grep` по `src/` и `prisma/` подтверждает отсутствие остаточных ссылок на поле `format` (не считая утилит форматирования вроде `formatCost`/`formatPercent`, `responseFormat`, `encoding_format`, `prompt-format.config` и маркера `"FORMAT"` в `swipe/config.ts`).

---

## 3. Опора на существующую архитектуру (FSD и что переиспользовать)

- **Не создавать лишние абстракции и не ломать границы FSD:**
  - `src/shared/lib/*` — только чистые переиспользуемые контракты и сетевые хелперы (`costs.ts`, `step-errors.ts`, `net/db-retry.ts`), без импорта Prisma-моделей или доменных фич.
  - `src/db/prisma.ts` — единственная точка создания `Pool` и расширенного `PrismaClient` (все фичи импортируют `prisma` отсюда, кроме проверок локальных реэкспортов вроде `src/features/retrieval/lib/prisma.ts` — убедиться, что он реэкспортирует того же клиента).
  - `src/features/prompts/config/prompt-files.config.ts` — единственный реестр путей к `.md`-промптам (не дублировать списки файлов в скриптах).
  - `src/shared/lib/net/with-retry.ts` — переиспользовать `RETRY_DEFAULTS.attempts`; не ломать существующий `withRetry` для LLM/HTTP.
  - `src/features/pipeline/lib/prisma-errors.ts` (`isMissingParentError`) — сохранить как есть; `P2025` / `P2003` не должны попадать в транзиентный ретрай `isTransientDbError`.
- **Обратная совместимость:**
  - Старые строки `ValidationRun.costs` (с `slots`) и старые строки `ValidationRun.stepErrors` (с `subStep`/`attempt`) в БД должны продолжать читаться без ошибок в `costs.ts`, `step-errors.ts` и `analytics/server/aggregations.ts`.

---

## 4. Требования к организации кода

- **Типы и интерфейсы:** держать строго в предназначенных файлах (`src/shared/lib/step-errors.ts`, `src/features/validation/Validation/types/validation-flow.types.ts`, `src/features/validation/Validation/steps/checkers/types.ts`, `src/features/analytics/types/analytics.types.ts`), не объявлять интерфейсы локально в оркестраторах и роутах.
- **Конфигурация отдельно от бизнес-логики:** пути промптов — только в `src/features/prompts/config/prompt-files.config.ts`; параметры пула и константы `db-retry` — в начале `src/db/prisma.ts` / `src/shared/lib/net/db-retry.ts` (без магических чисел внутри бизнес-логики).
- **Без лишнего дробления:** редактировать существующие модули на месте; единственный новый файл кода — `src/shared/lib/net/db-retry.ts` (плюс файл SQL-миграции).

---

## 5. Требования к комментариям

- Комментировать **только неочевидные инварианты и границы**, например:
  - почему `normalizeStepErrors` читает fallback `subStep`/`attempt` (обратная совместимость с историческими `ValidationRun.stepErrors`);
  - почему `isTransientDbError` исключает `P2002`/`P2003`/`P2025` и почему в `$extends` не ретраится слепо `create`;
  - почему транзакции `updatePrompt` / `rollbackPrompt` ретраятся целиком, а не по одному запросу внутри транзакции;
  - почему `slots?` остаётся в типе `StepCostEntry` (используется для `drafts` 1/2/3), но не пишется в `ValidationRun.costs`.
- Не комментировать очевидные действия и не пересказывать код словами.

---

## 6. Минимальное тестирование (в конце реализации)

Не раздувать тестовую инфраструктуру — только проверка сборки, существующих сьютов и ключевых инвариантов рефакторинга:

1. **Штатные проверки проекта:**
   - `npm run typecheck`
   - `npm run test:retrieval`
   - `npm run test:generation`
   - `npm run test:pipeline`
   - `npm run test:validation`
   - `npm run test:regeneration`
   - `npm run test:punctuation`
   - unit-тесты промптов (`node --import tsx --test src/features/prompts/__tests__/prompt-revision.test.ts`).
2. **Точечные unit-тесты новых инвариантов:**
   - **Плоский `ValidationRun.costs`:** проверить в `before-learning.test.ts` (или тесте валидации), что чекер пишет плоский `StepCostEntry` без `slots`, а `sumStepCosts` и `mergePipelineAndValidationCosts` работают и с новым плоским, и со старым слотовым форматом.
   - **Единый `StepErrorEntry`:** проверить `normalizeStepErrors()` на новом формате (`{ step, attempts, ... }`) и на старом формате `ValidationRun` (`{ subStep, attempt, slot, ... }`).
   - **Выборочный `withDbRetry`:** транзиентная ошибка (`P1017` / `ECONNRESET` / `40P01`) ретраится и при успехе на 2–3-й попытке возвращает результат; нетранзиентная (`P2002`, `P2025`, `PromptStaleSeedError`) падает немедленно с 1-й попытки без повторов.
3. **Проверка переноса `.md`, удаления `format` и миграции БД:**
   - `grep` по `src/` на старые пути `docs/Info_ForGeneration/` — 0 битых ссылок;
   - `grep` по `src/` и `prisma/` на поле `format` — 0 остаточных ссылок на удалённое поле;
   - проверка сид-скриптов: 30 нетронутых промпт-файлов дают `unchanged`, а обновлённые `Title_Base_Prompt` и `Validation_Structure_Prompt` проходят валидацию и создают новую ревизию в `PromptRevision`;
   - смок-проверка миграции по `docs/DB_MIGRATIONS.md` (`prisma validate` → применение → проверка значения `'regenerated'` в `pg_enum` и отсутствия колонки `format` в `Chunk`/`PipelineRun`/`GeneratedPost` → `prisma generate`).

---

## 7. Документация — НЕ входит в задачи реализации

- Во время выполнения этого рефакторинга **не обновлять** README, `BeforeLearningFeature.md`, `PROJECT_MAP.md` и прочую документацию — документация будет актуализирована отдельным проходом после завершения и проверки рефакторинга.
