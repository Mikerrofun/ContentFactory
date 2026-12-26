---

**Дата:** 25.12.2026 (актуализировано 26.12.2026 после рефакторинга)
**Теги:** #features #learning #before-learning #prompts #pipeline #observability #db-resilience

---

## 1. Зачем

До реализации `BeforeLearning` (Этап 0 системы самообучения) 11-шаговый автопайплайн оставлял несколько слепых зон и технических долгов, мешавших строить статистику, сравнивать профили моделей и безопасно обучать систему:

- итоговый текст после `Regeneration` и `Punctuation` нигде не фиксировался целиком — `run-from-db.ts` реконструировал его на лету из `GeneratedPost.body` / `RegenerationRun.regeneratedText` и диффа `PunctuationRun`;
- промпты в `PromptGenerationsFiles` и `ValidationFiles` перезаписывались in-place без истории, diff и отката; таблица `PromptFileUsage` оставалась пустой; часть базовых промптов (`role`/`output` для Body и Title, `DRAFT_ANGLES`, `JUDGE_BASE_PROMPT`, системный промпт `EvalKit`) была захардкожена в TypeScript, а `.md`-файлы промптов и сырья чанкинга были разбросаны между `docs/Info_ForGeneration/` и `docs/Facts:Case:Best/`;
- стоимость прогона учитывала `onCost` (сгоревшие попытки, обрезки, фоллбеки) только в `cleaner`, а `ValidationRun` не имел собственных `costs`, `durationMs`, `error` и `stepErrors`;
- падения `Validation` и `Regeneration` не переводили `PipelineRun` в `failed`, а при внешнем таймауте `Promise.race` или рестарте процесса прогоны навсегда зависали в `pending` / `retrieved` / `evaluated`;
- победивший угол `DraftJudge` не индексировался отдельной колонкой, `PipelineRun` не различал `source` и `modelProfile`, `GET /api/runs` был ограничен `LIMIT 100` без серверной агрегации;
- в БД и коде тянулось мёртвое поле `format` (после отказа от буквенных форматов постов), а `pg.Pool` / `PrismaClient` работали без лимитов пула, обработчика обрывов idle-соединений и централизованных ретраев транзиентных сбоев БД.

`BeforeLearning` (включая рефакторинг 26.12.2026) переводит систему на накопление полных, версионированных и честных данных прогона: фиксирует неизменяемый финал (`finalTitle`, `finalBody`), вводит версионирование промптов через `PromptRevision`, раскладывает 32 `.md`-промпта зеркально таблицам БД, фиксирует снимок `promptSnapshot`, унифицирует контракты стоимости `StepCostsMap` (плоский `StepCostEntry` в `ValidationRun.costs`) и логов ошибок `StepErrorEntry` без дублирования между `PipelineRun` и `ValidationRun`, удаляет мёртвое поле `format`, добавляет трёхуровневую защиту от «зомби-прогонов», централизованный слой выборочных ретраев БД (`db-retry.ts` + настроенный `pg.Pool`) и серверный слой аналитических агрегаций.

## 2. Где/что уже было

Новая функциональность встроена поверх существующих механизмов проекта без дублирования инфраструктуры:

- **Run-scoped кэш промптов (`src/shared/lib/prompt-cache.ts`)** — уже существовал `AsyncLocalStorage`-кэш (`runWithPromptCache`, `getGenerationFilesMap`, `getValidationFilesMap`). В него добавлен хелпер прогрева и сборки снимка версий `warmupPromptCacheAndSnapshot()`.
- **SSE-транспорт LLM и `onCost` (`src/shared/lib/llm/openrouter.ts`, `src/shared/lib/llm/llm.ts`)** — колбэк `onCost?: (cost: number) => void` уже вызывался на транспортном уровне при пустом ответе, обрезке `finish_reason="length"` и возврате результата. Новая логика подключила его ко всем платным шагам и к `evalChatJSONWithFallback`.
- **Контекст профиля моделей (`src/shared/lib/llm/model-profile-context.ts`, `src/config/model-profiles.ts`)** — используется существующий `getModelProfile()` (`base | gemini | claudehub`) для фиксации `PipelineRun.modelProfile`.
- **Дефолты ретраев (`src/shared/lib/net/with-retry.ts`)** — новый `db-retry.ts` переиспользует `RETRY_DEFAULTS.attempts` (3), не дублируя HTTP-логику `withRetry`.
- **Парсер словарей маркеров (`src/scripts/chunking/lib/markers/regex-markers.ts`)** — переиспользуется `buildMarkerRules()` в валидации промптов перед записью ревизии; повторная реализация парсера не потребовалась.
- **Проверка отсутствующего родителя (`src/features/pipeline/lib/prisma-errors.ts`)** — `isMissingParentError()` переиспользуется в атомарных апдейтах `PipelineRun` и `ValidationRun`; коды `P2025`/`P2003` жёстко исключены из транзиентных ретраев БД.
- **Оркестраторы этапов и HTTP-роуты** — изменения подключены в существующие точки входа: `runPipeline()`, `runGeneration()`, `runValidation()`, `runRegeneration()`, `runPunctuation()`, `evalRetrieve()`, `POST/GET /api/pipeline/run`, `GET /api/runs`, `GET /api/validation` и слой чтения `run-from-db.ts` / `from-db.ts`.

## 3. Архитектура

Функциональность разделена на пять слабо связанных контуров по границам FSD (`shared/lib` — чистые контракты, кэш и DB-ретраи; `db/prisma.ts` — единый клиент БД; `features/*` — доменная логика и персистенция; `app/api/*` — тонкие роуты).

```
BeforeLearning
├── Shared Contracts & DB Resilience (src/shared/lib/, src/db/)
│   ├── costs.ts              — единый StepCostsMap, нормализация, sumStepCosts, merge
│   ├── step-errors.ts        — единый StepErrorEntry<S> (PipelineStepError / ValidationStepError) + normalizeStepErrors()
│   ├── prompt-cache.ts       — run-scoped кэш + warmupPromptCacheAndSnapshot()
│   ├── net/db-retry.ts       — isTransientDbError, withDbRetry, AsyncLocalStorage-контекст транзакций
│   └── db/prisma.ts          — pg.Pool (лимиты + error handler), transactionOptions, $extends-ретраи, прокси $transaction/$disconnect
│
├── Prompt Versioning (src/features/prompts/, docs/Info_ForGeneration/)
│   ├── config/               — единый реестр 32 файлов (generation/* 23 + validation/* 9) и плейсхолдеров
│   ├── lib/normalize.ts      — нормализация (\r\n → \n, trim), SHA-256 contentHash, LCS diff
│   ├── lib/validate.ts       — валидация маркеров, Zod Draft_Angles, секций ## role / ## output
│   ├── lib/prompt-service.ts — транзакционные updatePrompt, rollbackPrompt, backfill, export (с withDbRetry)
│   └── scripts/              — CLI prompts:export (+ перевод seed-скриптов на updatePrompt)
│
├── Pipeline & Autonomous Validation (src/features/{pipeline,generation,validation,regeneration,punctuation,retrieval})
│   ├── PipelineRun           — финал (finalTitle/finalBody), source, modelProfile, promptSnapshot,
│   │                           costs (7 собственных шагов), stepErrors (без валидации), durationMs (без format)
│   ├── ValidationRun         — автономный контур: targetKind enum (generated | regenerated | human_final),
│   │                           postId, плоские costs (7 подэтапов без slots A/B), durationMs, error, stepErrors
│   ├── DraftJudge            — фиксация winnerAngleId и winnerInstruction при выборе победителя
│   └── zombie-guard.ts       — AbortSignal + SIGTERM/SIGINT реестр активных прогонов + Stale Sweep
│
└── Server Analytics & Read Layer (src/features/analytics/, src/features/pipeline-run/, src/app/api/)
    ├── aggregations.ts       — фильтрация без LIMIT 100, FinOps, единая агрегация stepErrors, валидация, углы, чанки
    └── run-from-db / from-db — чтение PipelineRun.finalBody/promptSnapshot, merge costs, фильтр generated
```

### Связи таблиц БД

Ключевое архитектурное разграничение: `PipelineRun` хранит результат любого технического автопрогона (`finalTitle`, `finalBody`), а таблица `Post` очищена миграцией от legacy-полей и зарезервирована под утверждённые копирайтером посты (из `runPipeline` запись в `Post` не ведётся). Мёртвая таблица `PromptFileUsage` и мёртвые колонки `format` (`Chunk`, `PipelineRun`, `GeneratedPost`) удалены; история промптов живёт в единственной новой таблице `PromptRevision`.

```mermaid
erDiagram
    PipelineRun ||--o| RetrievalBundle : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| EvalRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| GeneratedPost : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ ValidationRun : "pipelineRunId, generated/regenerated (CASCADE)"
    PipelineRun ||--o{ RegenerationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ PunctuationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| Post : "pipelineRunId (SET NULL)"

    GeneratedPost ||--o| DraftJudge : "generatedPostId (CASCADE)"
    GeneratedPost ||--o| ValidationRun : "generatedPostId (CASCADE)"

    Post ||--o{ ValidationRun : "postId, human_final (CASCADE)"
    Post ||--o{ Episode : "postId"

    PromptRevision ||--o{ PromptGenerationsFiles : "activeRevisionId (SET NULL)"
    PromptRevision ||--o{ ValidationFiles : "activeRevisionId (SET NULL)"
```

### Принцип разделения ответственности (`costs`, `stepErrors`, `durationMs`)

Базовое архитектурное правило `BeforeLearning`, действующее во всей системе (особенно для `ValidationRun`): **каждый контур хранит только собственные метрики выполнения, без дублирования в родительских таблицах, но в единых симметричных контрактах**.

- **`PipelineRun`** владеет только собственными шагами пайплайна: `PipelineRun.costs` (7 шагов в `StepCostsMap`, без ключа `validation`; `slots` используется только для `drafts` `"1" | "2" | "3"`), `PipelineRun.stepErrors` (`StepErrorEntry<PipelineErrorStep>[]`, без подэтапов валидации) и общее сквозное время `PipelineRun.durationMs`.
- **`ValidationRun`** полностью автономен (переиспользуется внутри `PipelineRun`, на будущем 2-м раунде `regenerated`, на `Post`/`human_final` и в калибровках): он сам хранит свои плоские `ValidationRun.costs` (7 подэтапов в `StepCostsMap`, без `slots A/B`), `ValidationRun.stepErrors` (`StepErrorEntry<ValidationErrorStep>[]`), `ValidationRun.error` и `ValidationRun.durationMs`.
- **Сведение выполняется только на чтении** (в API, `run-from-db.ts` и `analytics/server/aggregations.ts`), когда нужна полная картина по прогону — данные джойнятся по `pipelineRunId` с фильтром `targetKind: "generated"` и объединяются в памяти.

```mermaid
flowchart LR
    PR["PipelineRun"]
    VR["ValidationRun (автономный)"]
    API["API / run-from-db / Analytics"]

    PR -->|"costs (7 шагов) + stepErrors (StepErrorEntry)"| API
    VR -->|"costs (7 плоских подэтапов) + stepErrors (StepErrorEntry) + durationMs"| API
    API -->|"mergePipelineAndValidationCosts() + normalizeStepErrors()"| OUT["Сводная витрина прогона"]
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `src/shared/lib/costs.ts` | Единый контракт `StepCostsMap`, нормализация плоских и объектных цен, суммирование и слияние | `(pipelineCosts, validationCosts?)` → `FlatStepCosts` / `StepCostsMap` / `number` | Используется в `pipeline-run`, `validation`, `analytics`, API и клиенте |
| `src/shared/lib/step-errors.ts` | Единый параметризованный контракт `StepErrorEntry<S>` (`PipelineStepError` / `ValidationStepError`) и общий нормализатор `normalizeStepErrors()` | `unknown` → `StepErrorEntry<S>[]` | `pipeline`, `validation`, `zombie-guard`, `analytics` |
| `src/shared/lib/net/db-retry.ts` | Классификатор транзиентных ошибок БД `isTransientDbError()`, `withDbRetry()` (backoff + jitter) и `AsyncLocalStorage`-контекст транзакций | `(fn, DbRetryOptions)` → `Promise<T>` | `src/db/prisma.ts`, `prompt-service.ts`, `pipeline-run.ts`, `persist-validation.ts`, `zombie-guard.ts` |
| `src/db/prisma.ts` | Синглтон `PrismaClient` с настроенным `pg.Pool`, `transactionOptions`, `$extends`-ретраями и прокси `$transaction` / `$disconnect` | `DATABASE_URL` + `DB_POOL_*` → `prisma` | Единая точка доступа к БД для всех фич и скриптов |
| `warmupPromptCacheAndSnapshot` | Прогрев обеих таблиц промптов в `AsyncLocalStorage` и сборка `PromptSnapshot` | `()` → `Promise<PromptSnapshot>` | `getGenerationFilesMap()`, `getValidationFilesMap()`, вызывается в `executePipeline()` |
| `createPromptService` (`updatePrompt`, `rollbackPrompt`) | Транзакционное версионирование промптов под `FOR UPDATE` (с `withDbRetry` целиком на транзакцию), откат по `baseVersion`, аудит `switchEvents` | `(registry, name, rawText, opts)` → `UpdatePromptResult`; `(registry, name, opts)` → `RollbackPromptResult` | `validatePromptContent()`, `normalizePromptText()`, `computeUnifiedDiff()`, Prisma `$transaction` |
| `exportPromptsToFiles` | Синхронизация активных текстов из БД обратно в канонические `.md`-файлы | `{ registry?, names? }` → массив экспортированных файлов | `ALL_PROMPT_FILES`, `PromptGenerationsFiles`, `ValidationFiles`, `fs.writeFileSync` |
| `executePipeline` (`src/features/pipeline/index.ts`) | Сквозная оркестрация 11 шагов, строгость Варианта А, запись `finalTitle`/`finalBody`/`durationMs` | `(pillar, deps, anchorOverride?)` → `Promise<PipelineOutput>` | `warmupPromptCacheAndSnapshot()`, `registerActiveRun()`, `recordPipelineRunCost()`, оркестраторы этапов |
| `runValidation` (`src/features/validation/Validation/index.ts`) | Автономная валидация V4 с инкрементальным JSONB-merge плоских `ValidationRun.costs` и сбором `ValidationRun.stepErrors` | `(RunValidationInput, ValidationDeps)` → `Promise<RunValidationOutput>` | `startValidationRun()`, `recordValidationRunCost()`, `updateValidationRunPartial()`, `saveValidationRun()` |
| `zombie-guard.ts` (`registerActiveRun`, `sweepStaleRuns`, `maybeSweepStaleRuns`) | Защита от зависших прогонов: хуки `SIGTERM`/`SIGINT` и SQL-зачистка прогонов старше 70 мин (с `withDbRetry`) | `(runId, getLastStep, startedAt)` → `unregister`; `(maxAgeMinutes?)` → `number` | Вызывается в `executePipeline()` и перед чтением в `analytics/server/aggregations.ts` |
| `src/features/analytics/server/aggregations.ts` | Серверный слой списков и агрегаций без `LIMIT 100` и без тяжёлых JSON/текстов | `AnalyticsFilter` / `ListPipelineRunsOptions` → агрегированные структуры | `maybeSweepStaleRuns()`, Prisma (`PipelineRun`, `ValidationRun`, `DraftJudge`, `Chunk`), `shared/lib/{costs,step-errors}` |

## 4. Реализация

### 4.1. Схема БД и миграции

Изменения схемы зафиксированы в `prisma/schema.prisma` и применены двумя ручными миграциями (по протоколу `docs/DB_MIGRATIONS.md`):
1. `prisma/migrations/20261225155000_before_learning/migration.sql` — базовая миграция Этапа 0;
2. `prisma/migrations/20261226160500_before_learning_refactoring/migration.sql` — расширение `ValidationTargetKind` значением `regenerated` и удаление мёртвых колонок `format` в `Chunk`, `PipelineRun`, `GeneratedPost`.

Итоговое состояние схемы:

- **Enum-типы:**
  - `RunSource`: `dev | cron | calibration` (используется в `PipelineRun.source @default(dev)` и `Post.source @default(cron)`);
  - `PostReviewStatus`: `pending_review | approved | rejected`;
  - `ValidationTargetKind`: `generated | regenerated | human_final` (колонка `ValidationRun.targetKind` с `DEFAULT 'generated'`; значение `regenerated` зарезервировано под будущий 2-й раунд перепроверки после перегенерации, ограничение `@unique` на `ValidationRun.generatedPostId` пока сохранено).
- **`PipelineRun`:** добавлены `source`, `modelProfile`, `finalTitle`, `finalBody`, `stepErrors`, `promptSnapshot`, `durationMs`, `finishedAt`; удалена мёртвая колонка `format`. Индексы: `(source, createdAt)`, `(source, status, createdAt)`, `(status, createdAt)`, `(modelProfile, createdAt)`, `(type, createdAt)` и `GIN ("promptSnapshot")`.
- **`ValidationRun`:** добавлены `postId` (`FK → Post.id ON DELETE CASCADE`), `costs`, `durationMs`, `error`, `stepErrors`; `targetKind` имеет тип `ValidationTargetKind`. Индексы: `(pipelineRunId, targetKind)`, `(targetKind, type, createdAt)`, `(postId)`.
- **`DraftJudge`:** добавлены `winnerAngleId` (`@@index([winnerAngleId])`) и `winnerInstruction`.
- **`Post`:** удалены legacy-поля `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`; добавлены `pipelineRunId @unique` (`FK → PipelineRun.id ON DELETE SET NULL`, чтобы удаление технического прогона не удаляло утверждённый пост), `source`, `reviewStatus`, `anchorId`, `title`, `finalTitle`, `modelProfile`, `winnerAngleId`, `promptSnapshot`, `updatedAt`. Индекс: `(source, reviewStatus, createdAt)`.
- **`PromptRevision` (новая таблица) и рабочие таблицы промптов:** удалена мёртвая `PromptFileUsage`; в `PromptGenerationsFiles` и `ValidationFiles` добавлен `activeRevisionId` (`FK → PromptRevision.id ON DELETE SET NULL`).
- **`Chunk` и `GeneratedPost`:** удалена мёртвая колонка `format`; в `Chunk` добавлены индексы `(type, depletion)` и `(type, isHumanFinal)` для аналитики запаса чанков.

`prisma/schema.prisma` (ключевая модель `PromptRevision`):
```prisma
model PromptRevision {
  id           String   @id @default(cuid())
  registry     String
  name         String
  version      Int
  baseVersion  Int?
  text         String
  contentHash  String
  diffFromPrev String?
  changeSource String
  comment      String?
  switchEvents Json?
  createdAt    DateTime @default(now())

  activeGenerationFiles PromptGenerationsFiles[] @relation("GenerationActiveRevision")
  activeValidationFiles ValidationFiles[]        @relation("ValidationActiveRevision")

  @@unique([registry, name, version])
  @@unique([registry, name, contentHash])
  @@index([registry, name, createdAt])
}
```

### 4.2. Система промптов и версионирование (`src/features/prompts/`)

#### Зеркальная раскладка `.md`-файлов и реестр

Единый реестр `ALL_PROMPT_FILES` в `src/features/prompts/config/prompt-files.config.ts` содержит **32 файла** (`23` в `PromptGenerationsFiles` + `9` в `ValidationFiles`), связывая имя в БД, канонический `.md`-путь и `order`. Все 32 файла разложены внутри `docs/Info_ForGeneration/` зеркально таблицам БД (а сырьё чанкинга `PRODUCT_FACTS.md` перенесено в `docs/Facts:Case:Best/PRODUCT_FACTS.md`, старые подпапки `Markers/` и `Skills/` удалены):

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

Ссылки на `.md`-пути в коде, бенчмарках, чанкинге и тестах (`assemble.test.ts`, `markers-compat.test.ts`, `title.test.ts`, `titleParser.ts` — починен `DEFAULT_OUT` на `docs/Info_ForGeneration/generation/title/title-examples.md`, `clean-prompt-files.ts`, `run-punctuation-benchmark.ts`, `run-slop-benchmark.ts`, `calibrate-best-checkers-from-files.ts`, `best/llm-validating/config.ts`, `fact/chunk.ts`, `scripts/probe-structure.ts`) синхронизированы с этой структурой.

#### Вынос захардкоженных промптов

Из TypeScript-кода в БД и зеркала `docs/Info_ForGeneration/` вынесены все базовые текстовые промпты (`role` и `output` объединены по шагам в один файл с секциями `## role` / `## output`, а правила режимов `surgical`/`deep` и `anchor`-контекста перегенерации живут внутри `Regeneration_Prompt.md`):

| Файл в БД (таблица) | Зеркало в проекте | Потребитель в коде | Контракт и валидация |
|---|---|---|---|
| `Body_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/generation/body/Body_Base_Prompt.md` | `BodyGeneration/prompt/assemble.ts` → `sections.ts` | Секции `## role` (секция `00`) и `## output` (секция `09`) через `parseBasePromptSections()`; плейсхолдеры `{{pillar}}`, `{{description}}` |
| `Title_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/generation/title/Title_Base_Prompt.md` | `title/prompt/title-assemble.ts` | Секции `## role` (секция `00`) и `## output` (секция `05`); плейсхолдеры `{{maxChars}}`, `{{pillar}}`, `{{topic}}` (`{{format}}` удалён) |
| `Draft_Angles` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/generation/body/Draft_Angles.md` | `Generation/steps/multi/index.ts` (`loadDraftAngles`) | JSON-массив (6 углов подачи), валидируется `parseDraftAngles()` через Zod (`min(3)`, уникальные `id`, валидные `pillars`, непустой `instruction`) |
| `Judge_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/generation/judge/Judge_Base_Prompt.md` | `Generation/steps/judge/index.ts` (`loadBasePrompt`) | Системный промпт слепого судьи черновиков (G5) |
| `Eval_Judge_Prompt` (`ValidationFiles`) | `docs/Info_ForGeneration/validation/eval/Eval_Judge_Prompt.md` | `retrieval/eval/judge.ts` (`loadEvalJudgeSystemPrompt`) | Системный промпт EvalKit; плейсхолдер `{{promptVersion}}` |

В `src/features/regeneration/steps/prompt.ts` убраны захардкоженные инструкции режимов и строка `- Формат`: `buildRegenerationMessages()` передаёт в `user`-сообщение только `Пиллар`, `Тема` и `Режим редактуры`, а правила работы с режимами живут в `Regeneration_Prompt`.

#### Нормализация, дифф и валидация

- `normalizePromptText(raw)` (`src/features/prompts/lib/normalize.ts`) заменяет `\r\n` на `\n` и делает `trim()`; `hashPromptText()` считает SHA-256 hex.
- `computeUnifiedDiff(prevText, nextText)` строит компактный построчный LCS-diff (`-строка` / `+строка`); при `a.length * b.length > 250_000` переключается на линейный fallback по вхождению строк, чтобы не выделять квадратичную матрицу.
- `validatePromptContent(name, normalizedText)` (`src/features/prompts/lib/validate.ts`) проверяет перед записью: непустой текст; для 4 словарей маркеров (`fear_markers`, `biomarkers`, `emotional_markers`, `anti_markers`) — извлечение ≥1 правила через `buildMarkerRules()`; для `Draft_Angles` — `parseDraftAngles()`; для `Body_Base_Prompt` и `Title_Base_Prompt` — наличие непустых секций `## role` и `## output`; для файлов из `REQUIRED_PLACEHOLDERS` — наличие всех обязательных токенов (`Title_Base_Prompt`: `{{maxChars}}`, `{{pillar}}`, `{{topic}}`).

#### Транзакционный сервис `PromptRevision`

```ts
// src/features/prompts/lib/prompt-service.ts
export function createPromptService(store: PromptRevisionStore = createPrismaStore()) {
  async function updatePrompt(
    registry: PromptRegistry,
    name: string,
    rawText: string,
    opts: UpdatePromptOptions,
  ): Promise<UpdatePromptResult> { /* ... */ }

  async function rollbackPrompt(
    registry: PromptRegistry,
    name: string,
    opts: RollbackPromptOptions,
  ): Promise<RollbackPromptResult> { /* ... */ }

  return { updatePrompt, rollbackPrompt };
}
```

Транзакции в `createPrismaStore().transaction` и `backfillSingleRow()` целиком обёрнуты в `withDbRetry()` (это безопасно и идемпотентно благодаря `contentHash` + `SELECT ... FOR UPDATE`), при этом отдельные запросы внутри транзакции не ретраятся.

**`updatePrompt(registry, name, rawText, opts)`**

- Вход: реестр (`"generation" | "validation"`), имя файла, сырой текст и опции `{ changeSource, comment?, order?, forceRestore?, skipValidation? }`.
- Выход: `{ status: "unchanged" | "created" | "restored", version, revisionId, ... }`.
- Логика внутри транзакции под `SELECT ... FOR UPDATE` на строке рабочей таблицы (`PromptGenerationsFiles` / `ValidationFiles`):
  1. Если у существующей рабочей строки ещё нет `activeRevisionId`, выполняется ленивый auto-backfill базовой ревизии в `PromptRevision` с привязкой `activeRevisionId`.
  2. **Случай A (`contentHash === activeRev.contentHash`):** текст не изменился → возврат `unchanged` без инкремента версии (при изменении `order` обновляется только `order`).
  3. **Случай B (`contentHash` найден в другой строке `PromptRevision`):** если `changeSource === "seed"` и `!forceRestore`, выбрасывается `PromptStaleSeedError` (защита от случайного сида старого `.md` поверх отката). Иначе дубль не создаётся: в `existingRev.switchEvents` дописывается `{ action: "restored", fromVersion, reason, at }`, рабочая таблица переводится на `existingRev`.
  4. **Случай C (`contentHash` уникален):** вычисляется `nextVersion = COALESCE(MAX(version), 0) + 1` (никогда не `active + 1`), `baseVersion = activeRev?.version ?? null`, `diffFromPrev = computeUnifiedDiff(activeRev.text, text)`; вставляется новая ревизия (`switchEvents = DbNull`) и в той же транзакции обновляются `text`, `fileVersion`, `activeRevisionId` в рабочей таблице.

**`rollbackPrompt(registry, name, opts)`**

- Логика под `FOR UPDATE`: целевая версия берётся из `opts.targetVersion ?? fromRev.baseVersion`. Откат на шаг назад всегда идёт строго по `baseVersion` (а не `version - 1`), поэтому в ветке `v7 → v8 (откат на v7) → v9` откат с `v9` попадает в `v7`, перепрыгивая откатаную `v8`.
- Ревизии не удаляются и не перенумеровываются: в `fromRev.switchEvents` дописывается `rolled_back` (`toVersion`), в `toRev.switchEvents` — `activated_via_rollback` (`fromVersion`), рабочая таблица переключается на `toRev`.

```mermaid
flowchart LR
    V7["v7 (base: null) — исходная"] -->|"правка"| V8["v8 (base: 7) — rolled_back → 7"]
    V7 -->|"правка после отката: MAX+1 = 9"| V9["v9 (base: 7) — diff от v7"]
    V9 -.->|"rollback oneStepBack → baseVersion"| V7
```

**Сид, бэкфилл и экспорт:**

- `seed-prompt-files.ts` и `seed-validation-files.ts` работают через `updatePrompt(..., { changeSource: "seed", order, forceRestore, comment })` с флагами `--only=`, `--force-restore`, `--comment=`; старый баг накрутки версии при `--only` устранён.
- `backfillPromptRevisions()` однократно привязывает строки рабочих таблиц с `activeRevisionId = null` к `PromptRevision`.
- `exportPromptsToFiles()` и CLI `npm run prompts:export [-- --registry=generation|validation] [--only=NAME1,NAME2]` (`src/features/prompts/scripts/export-prompts.ts`) выгружают активные тексты из БД в канонические `.md`-файлы проекта.

#### Прогрев кэша и `promptSnapshot`

В `src/shared/lib/prompt-cache.ts` добавлен `warmupPromptCacheAndSnapshot()`: параллельно вызывает `getGenerationFilesMap()` и `getValidationFilesMap()` (ровно 2 запроса `findMany` в `AsyncLocalStorage`-стор) и собирает компактный JSON `{ generation: Record<string, number>, validation: Record<string, number> }`. В `executePipeline` прогрев выполняется до шага `bundle`, а снимок сразу пишется в `createPipelineRun()`. Тем самым все 11 шагов прогона работают на одном консистентном снимке, и даже прогон, упавший на раннем шаге, сохраняет свои версии промптов.

### 4.3. Единый контракт цен (`StepCostsMap`) и честный `onCost`

В `src/shared/lib/costs.ts` описан изоморфный (без Prisma/доменных импортов) контракт стоимости, общий для `PipelineRun.costs` и `ValidationRun.costs`:

```ts
// src/shared/lib/costs.ts
export interface StepCostEntry {
  cost: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
  // Используется в PipelineRun.costs.drafts (слоты "1" | "2" | "3").
  // В ValidationRun.costs не пишется (чекеры хранят плоский StepCostEntry),
  // но нормализатор продолжает читать slots для обратной совместимости со старыми записями.
  slots?: Record<string, StepCostEntry>;
}

export type StepCostsMap<K extends string = string> = Partial<Record<K, StepCostEntry>>;

export const PIPELINE_COST_STEPS = [
  "eval", "cleaned", "drafts", "judge", "regeneration", "punctuation", "title",
] as const;

export const VALIDATION_COST_STEPS = [
  "analyst", "groundedness", "compliance", "voice_tone", "ai_tells", "structure", "synthesizer",
] as const;
```

Ключевые правила работы с ценами:

- **Отсутствие дублирования:** `PipelineRun.costs` хранит 7 собственных шагов (ключ `validation` в новые прогоны не пишется); `ValidationRun.costs` хранит 7 подэтапов валидации в том же формате. Итоговая сумма для любой из таблиц считается через `sumStepCosts()`, а слияние на чтении выполняет `mergePipelineAndValidationCosts(pipelineCosts, validationCosts)` (с fallback на историческое `PipelineRun.costs.validation`, если `ValidationRun.costs` пуст).
- **Плоский `ValidationRun.costs` без `slots A/B`:** x2-ансамбль в `runChecker()` (`src/features/validation/Validation/steps/checkers/run-checker.ts`) продолжает параллельно запускать слоты A и B и выполнять `mergeEnsembleIssues()`, но возвращает суммарную мета-информацию чекера (`cost`, `model: "${resA.model} + ${resB.model}"`, `fallback`, `attempts`) без `slotMeta`. В `runTrackedChecker()` (`Validation/index.ts`) в `ValidationRun.costs` пишется плоский `StepCostEntry` (`{ cost, model, fallback, attempts, durationMs }`) без вложенного поля `slots`. Вложенное поле `slots` используется только в `PipelineRun.costs.drafts` (`slots: { "1", "2", "3" }`).
- **Атомарный JSONB-merge:** и `recordPipelineRunCost()` (`src/features/pipeline/lib/pipeline-run.ts`), и `recordValidationRunCost()` (`src/features/validation/lib/persist-validation.ts`) обновляют БД через `COALESCE(costs, '{}'::jsonb) || jsonb_build_object(step, entry::jsonb)` внутри `withDbRetry`, поэтому параллельные чекеры в `Promise.all` не затирают друг друга и сохраняют частичную стоимость при падении соседнего шага.
- **Честный `onCost` без двойного сложения:** внутри `chatText()` (`openrouter.ts`) `onCost` вызывается при ошибке (пустой ответ / обрезка `length`), а в `chatWithFallback()` (`llm.ts`) — на вернувшемся `ChatResult` до проверки `isUsableChatResult()`. Все платные шаги (`eval`, `cleaner`, `drafts`, `judge`, `analyst`, 5 чекеров A/B, `synthesizer`, `regeneration`, `punctuation`, `title`) передают локальный аккумулятор в `onCost` и суммируют возвращённый `r.cost` только при подмене DI-мока (`deps.chat` / `deps.chatTemp` / `deps.chatCleaner`). В `evalChatJSONWithFallback()` (`src/features/retrieval/eval/llm.ts`) реализован аналогичный локальный `trackCost`, включая проброс `err.cost` при сбое `primary` и `fallback`.
- **Обратная совместимость:** все точки чтения `costs` переведены на `flattenStepCosts()` / `sumStepCosts()` / `mergePipelineAndValidationCosts()` и одинаково читают старые плоские числа, старые слотовые записи `ValidationRun.costs` и новый плоский `StepCostEntry`.

### 4.4. Оркестратор пайплайна, автономный `ValidationRun` и единый контракт `StepErrorEntry`

#### Финализация `PipelineRun`, `DraftJudge` и удаление `format`

- В `judgeDrafts()` (`src/features/generation/Generation/steps/judge/index.ts`) при фиксации победителя `setDraftJudgeWinner()` записывает `winnerLabel`, `winnerAngleId: winner.angleId` и `winnerInstruction: winner.instruction`.
- В `executePipeline()` (`src/features/pipeline/index.ts`) после шагов `Validation → Regeneration → Punctuation → Title`:
  - `finalBody` определяется как `punctuation.correctedText` (если `punctuation.status === "done"` и текст непустой), иначе `textBeforePunctuation` (`regeneration.regeneratedText` при `status === "done"`, иначе `gen.body`);
  - на шаге 11 `updateRun()` переводит `PipelineRun` в `status: "generated"` и записывает `finalTitle`, `finalBody`, `stepErrors` (или `null`), `durationMs` и `finishedAt`;
  - `GeneratedPost.title` продолжает обновляться через `savePostTitle()` для обратной совместимости;
  - в блоке `catch` при любом сбое фиксируются `status: "failed"`, `error` с префиксом `[${lastStep}]`, `stepErrors`, `durationMs`, `finishedAt`, при этом `finalBody` и `finalTitle` остаются незаполненными.
- Мёртвое поле `format` полностью вычищено из всей цепочки: чанкинга (`BestChunk`/`SwipeChunk`, `best/{chunk,config,load}.ts`, `swipe/{chunk,load}.ts` — при этом маркер `"FORMAT"` оставлен в `swipe/config.ts` как граница строк при парсинге `SWIPES.md`), retrieval (`AnchorProfile`/`ScoredChunk`, SQL-запросы, удалена `matchFormat()`, обновлены `matchScheme()` и `rrf.ts`), генерации и заголовка (`Title_Base_Prompt`, `title-assemble.ts`, `BodyGeneration`, `Generation`), валидации (`Validation_Structure_Prompt`, аналитик, 5 чекеров, скрипты калибровки), перегенерации, пайплайна, аналитики и `pipeline-run`.
- CLI-входы `src/features/pipeline/index.ts` (`main()`) и `src/features/pipeline/scripts/run-batch.ts` принимают флаги `--source=dev|cron|calibration` и `--profile=base|gemini|claudehub` и пробрасывают их в `runWithModelProfile()` и `runPipeline()`.

#### Единый контракт `StepErrorEntry` и политика строгости (Вариант А)

В `src/shared/lib/step-errors.ts` обе таблицы используют **единый параметризованный контракт** (по аналогии с `costs.ts`), сохраняя строгое разделение хранения без дублирования:

```ts
// src/shared/lib/step-errors.ts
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

- `PipelineRun.stepErrors` (`PipelineStepError[]`): только шаги пайплайна (`bundle | eval | assembled | cleaned | drafts | judge | regeneration | punctuation | title | timeout`). Функция `toPipelineErrorStep("validation")` возвращает `null`, поэтому детальные ошибки валидации сюда не попадают.
- `ValidationRun.stepErrors` (`ValidationStepError[]`): автономный журнал 7 подэтапов валидации (`analyst | groundedness | compliance | voice_tone | ai_tells | structure | synthesizer`), собираемый в `analyzeText()`, `runSingleAttemptCycle()` чекеров (контекст слота сохранён в префиксе `message`, например `ai_tells/B: ...`) и при `summary.degraded` синтезатора.
- Общий нормализатор `normalizeStepErrors<S>(raw)` читает новый формат (`step`, `attempts`) и обратно совместимо поддерживает исторические записи `ValidationRun.stepErrors` со старыми полями `subStep` / `attempt`.

Поведение оркестратора при сбоях (Вариант А):

| Шаг / событие | Что пишется в `stepErrors` | Итоговый статус `PipelineRun` | `finalBody` / `finalTitle` |
|---|---|---|---|
| `Cleaner ok = false` (откат на `assembled`) | `PipelineRun.stepErrors`: `{ step: "cleaned", fatal: false }` | Прогон продолжается | Заполняются при успехе остальных шагов |
| Ретрай подэтапа `Validation` (с последующим успехом) или `Synthesizer degraded` (кодовый fallback) | `ValidationRun.stepErrors`: `{ step: "<subStep>", fatal: false }` | Валидация успешна → прогон продолжается | Заполняются при успехе остальных шагов |
| Падение `Validation` (исключение или `validation.error`) | Только `ValidationRun.stepErrors` + `ValidationRun.error` (в `PipelineRun.stepErrors` не дублируется) | `failed`, `error = "[validation] ..."` | `null` |
| Падение `Regeneration` (исключение или `status === "failed"`) | `PipelineRun.stepErrors`: `{ step: "regeneration", fatal: true }` (+ `RegenerationRun.status = "failed"`) | `failed`, `error = "[regeneration] ..."` | `null` |
| Падение `Punctuation` (исключение или `status === "failed"`) | `PipelineRun.stepErrors`: `{ step: "punctuation", fatal: false }` (+ `PunctuationRun.status = "failed"`) | Прогон продолжается → `generated` | `finalBody = textBeforePunctuation` |
| Превышение общего таймаута (`AbortSignal`) | `PipelineRun.stepErrors`: `{ step: "timeout", fatal: true }` | `failed`, `error = "[lastStep] Превышен общий таймаут прогона"` | `null` |

#### Автономность `ValidationRun`

В `runValidation()` (`src/features/validation/Validation/index.ts`):

- `startValidationRun()` принимает опциональные `postId` и `targetKind` (`"generated" | "regenerated" | "human_final"`, по умолчанию `"generated"`) и инициализирует `costs: {}`, `durationMs: null`, `error: null`, `stepErrors: DbNull`.
- После аналитика, каждого чекера (в `finally` блока `runTrackedChecker`, включая частичные траты при отмене через `groupCtrl.abort()`) и синтезатора вызывается `recordSubCost()` → атомарный `recordValidationRunCost()` с плоским `StepCostEntry`.
- При падении аналитика или любого чекера `enqueueWrite({ durationMs, error: message, stepErrors })` фиксирует диагностику прямо в `ValidationRun`.
- При вызове из `runPipeline()` колбэк `deps.recordCost` в `runValidation` не передаётся — цены валидации пишутся исключительно в `ValidationRun.costs`.

### 4.5. Защита от «зомби-прогонов» (`zombie-guard.ts`)

Трёхуровневый механизм в `src/features/pipeline/lib/zombie-guard.ts` и `src/features/pipeline/config/pipeline.config.ts`:

```ts
// src/features/pipeline/config/pipeline.config.ts
export const PIPELINE_RUN_TIMEOUT_MS = Number(process.env.PIPELINE_RUN_TIMEOUT_MS) || 60 * 60 * 1000;
export const STALE_SWEEP_MAX_AGE_MINUTES = 70;
export const STALE_SWEEP_COOLDOWN_MS = 30_000;
export const STALE_SWEEP_STATUSES = ["pending", "retrieved", "evaluated"] as const;
```

1. **Проброс `AbortSignal` (`POST /api/pipeline/run`):** вместо `Promise.race` создаётся `AbortController` с таймером `PIPELINE_RUN_TIMEOUT_MS` (60 мин). Сигнал пробрасывается в `runPipeline` → `checkAborted` → `runGeneration` → `runValidation` → `runRegeneration` → `runPunctuation` → `withStepDeadline("title", ...)`. При срабатывании таймера `executePipeline` переходит в `catch` и корректно закрывает `PipelineRun`.
2. **Graceful shutdown (`registerActiveRun`):** активный прогон регистрируется в модульной `Map<runId, ActiveRunEntry>` с замыканием `getLastStep()`. При первой регистрации устанавливаются одноразовые обработчики `process.once("SIGTERM" | "SIGINT")`, которые SQL-апдейтом переводят все активные прогоны со статусом `pending | retrieved | evaluated` в `failed` с `error = "[step] Прервано перезапуском сервера"`, добавляют запись `{ step: "timeout", fatal: true }` в `stepErrors`, фиксируют `durationMs` и `finishedAt`. В `finally` оркестратора `unregisterActive()` снимает прогон с учёта.
3. **Stale Sweep (`sweepStaleRuns` / `maybeSweepStaleRuns`):** страховка от `SIGKILL` / OOM. SQL-апдейт (внутри `withDbRetry`) закрывает прогоны в статусах `pending | retrieved | evaluated` с `updatedAt < now() - 70m` в `failed` (`[timeout] Прогон прерван (таймаут или рестарт процесса)`), вычисляя `durationMs` через `EXTRACT(EPOCH FROM (now - "createdAt")) * 1000`. Обёртка `maybeSweepStaleRuns()` троттлит запуск (не чаще раза в `30_000` мс) и вызывается перед чтением в функциях `src/features/analytics/server/aggregations.ts` (ошибки sweep логируются в `console.warn` и не ломают чтение).

### 4.6. Надёжность БД: `pg.Pool` и централизованные выборочные ретраи (`db-retry.ts`, `src/db/prisma.ts`)

Для устойчивой работы через Supabase pooler (`:6543`) добавлен централизованный слой ретраев и конфигурируемый пул соединений:

- **Настройка `pg.Pool` и `PrismaClient` (`src/db/prisma.ts`):**
  - лимиты пула: `max` (дефолт `10`, `DB_POOL_MAX`), `idleTimeoutMillis` (дефолт `30_000`, `DB_POOL_IDLE_TIMEOUT_MS`), `connectionTimeoutMillis` (дефолт `10_000`, `DB_POOL_CONNECTION_TIMEOUT_MS`);
  - `pool.on("error", ...)` перехватывает обрывы idle-соединений пула и предотвращает падение процесса по `Unhandled 'error' event`;
  - `transactionOptions: { maxWait: connectionTimeoutMillis, timeout: 15_000 }` защищает старт транзакций через удалённый пулер от дефолтного `maxWait = 2000ms` (`P2028`);
  - прокси на `$disconnect()` закрывает внешний `pg.Pool` (`pool.end()`), так как `@prisma/adapter-pg` не закрывает переданный извне пул автоматически, что избавляет CLI-скрипты и тесты от 30-секундного ожидания idle-таймера.
- **Классификатор и ретраер (`src/shared/lib/net/db-retry.ts`):**
  - `isTransientDbError()` обходит цепочку ошибки (`error`, `cause`, `meta.driverAdapterError`):
    - **ретраит:** Prisma `P1001`, `P1002`, `P1017`, `P2024`, `P2028`, `P2034`; Postgres SQLSTATE `40001`, `40P01`, `08000`, `08003`, `08006`, `57P01`; сетевые коды `ECONNRESET`, `ETIMEDOUT`, `EPIPE`, `ENOTFOUND`, `ECONNREFUSED` и сообщения об обрыве соединения;
    - **никогда не ретраит:** `P2002`, `P2003`, `P2025` и прочие `P20xx` (ошибки схемы/ограничений), `PrismaClientValidationError`, `PromptStaleSeedError` и `AbortError`;
    - режим `preExecutionOnly: true` (для `create`/`createMany`) допускает повтор только при ошибках до исполнения SQL (`P1001`, `P2024`, `ECONNREFUSED`, `ENOTFOUND`), исключая дубли при обрыве ответа после `INSERT`.
  - `withDbRetry()` выполняет до `RETRY_DEFAULTS.attempts` (3) попыток с экспоненциальной задержкой (~`200ms`, `600ms`, `1400ms` + jitter до 25%) и предупреждением в `console.warn`.
- **Точки подключения:**
  - `prisma.$extends({ query: { $allModels: { $allOperations } } })` автоматически оборачивает все чтения (`find*`, `count`, `aggregate`, `groupBy`) и идемпотентные записи (`update*`, `upsert`, `delete*`) в `withDbRetry`, а `create*` — в `withDbRetry(..., { preExecutionOnly: true })`;
  - прокси `$transaction` в `src/db/prisma.ts` помечает контекст интерактивной транзакции через `AsyncLocalStorage` (`runInsideDbTransaction`), благодаря чему `$allOperations` **не ретраит отдельные запросы внутри открытой транзакции** (в Postgres после ошибки транзакция переходит в aborted-состояние);
  - критичные идемпотентные транзакции (`createPrismaStore().transaction` и `backfillSingleRow` в `prompt-service.ts`) и raw-апдейты (`recordPipelineRunCost`, `recordValidationRunCost`, `sweepStaleRuns`) обёрнуты в `withDbRetry` снаружи целиком.

### 4.7. Серверный слой агрегаций и контракты API

#### Агрегации (`src/features/analytics/server/aggregations.ts`)

Все функции работают поверх лёгких `select` (без загрузки `RetrievalBundle.context`, `GeneratedPost.prompt*`, `DraftJudge.drafts`, `ValidationRun.analysis/checks`), без жёсткого `LIMIT 100`, с единым фильтром `AnalyticsFilter` (`from`, `to`, `source`, `pillar`, `modelProfile`, `status`) и фильтром `targetKind: "generated"` для `ValidationRun`:

- `listPipelineRuns(opts)` — список прогонов с пагинацией (`limit`, `offset`), общим счётчиком `total`, совмещёнными `costs` (`mergePipelineAndValidationCosts`) и краткими метаданными якоря из `Chunk` (без поля `format`).
- `getPipelineOverviewStats(filter)` — `totalRuns`, `byStatus`, `successRate`, `totalCost`, `avgCostPerRun`, статистика длительности (`count`, `avg`, `p50`, `p95`), агрегаты `byStep` (`totalCost`, `runsCount`, `fallbackCount`, `fallbackRate`, `totalAttempts`, `avgDurationMs`) и объединённый рейтинг ошибок `errors`, собираемый общей функцией `accumulateStepErrors()` поверх `normalizeStepErrors()` для `PipelineRun.stepErrors` (`source: "pipeline"`) и `ValidationRun.stepErrors` (`source: "validation"`).
- `getValidationQualityStats(filter)` — распределение `byVerdict` (`pass | warn | fail | none`), суммарная стоимость валидации, разбивка `bySubStep` по 7 подэтапам и ошибки валидации через `accumulateStepErrors()`.
- `getAngleWinRateStats(filter)` — `prisma.draftJudge.groupBy` по индексированному `winnerAngleId`, отсортированный по `wins` desc.
- `getChunkStockStats()` — 3 параллельных `prisma.chunk.groupBy` по типам чанков: `total`, `humanFinalCount` (`isHumanFinal: true`), `avgDepletion`, `availableCount` (`depletion <= 0.7`).

#### Контракты HTTP API и чтения прогона

- **`POST /api/pipeline/run`:** принимает опциональный `source` (`dev | cron | calibration`, дефолт `dev`) вместе с `modelProfile`; пробрасывает `signal` от `AbortController` в `runPipeline`.
- **`GET /api/pipeline/run?id=`:** читает `PipelineRun.costs` и последний `ValidationRun.costs` (`targetKind: "generated"`), возвращает `{ costs: mergePipelineAndValidationCosts(...), detailedCosts, validationCosts }`.
- **`GET /api/runs`:** делегирует в `listPipelineRuns()`; поддерживает query-параметры `source`, `status`, `pillar`, `modelProfile`, `from`, `to`, `limit`, `offset`; возвращает `{ runs, total }`.
- **`GET /api/validation?pipelineRunId=`:** добавлен обязательный фильтр `targetKind: "generated"`; дополнительно возвращает `costs`, `error`, `stepErrors`.
- **`getRunFromDb(id)` (`src/features/pipeline-run/server/run-from-db.ts`) и `from-db.ts`:**
  - читают `ValidationRun` строго с `targetKind: "generated"` и подмешивают `mergePipelineAndValidationCosts(run.costs, validation?.costs)`;
  - формируют `post.promptFiles` из `PipelineRun.promptSnapshot` (вместо удалённой `PromptFileUsage`);
  - для `Title` и `Final` берут `PipelineRun.finalTitle` и `PipelineRun.finalBody` напрямую; fallback на `GeneratedPost.body` / `RegenerationRun.regeneratedText` + `applyPunctuationEdits` срабатывает только для исторических прогонов, где `finalBody` пуст.

## 5. Потоки данных

### Поток 1: Выполнение пайплайна и фиксация данных

```
POST /api/pipeline/run { mode, pillar, modelProfile, source }
    ↓ AbortController (PIPELINE_RUN_TIMEOUT_MS = 60m) + runWithPromptCache + runWithModelProfile
runPipeline(pillar, { source, modelProfile, signal, onEvent }, anchorId)
    ↓ warmupPromptCacheAndSnapshot() — 2 findMany (PromptGenerationsFiles + ValidationFiles)
    ↓ createPipelineRun({ pillar, anchorId, source, modelProfile, promptSnapshot }) → БД PipelineRun (pending)
    ↓ registerActiveRun(runId, getLastStep) — реестр активных прогонов + SIGTERM/SIGINT
    ├── [1] retrieveBundle → saveRetrievalBundle → PipelineRun (retrieved)
    ├── [2] evalRetrieve (промпт Eval_Judge_Prompt из ValidationFiles, onCost)
    │       → EvalRun + recordPipelineRunCost("eval", StepCostEntry) → PipelineRun (evaluated)
    ├── [3–6] runGeneration (Body_Base_Prompt, Draft_Angles, Judge_Base_Prompt из кэша)
    │       ├── G2 cleaner (onCost) → recordPipelineRunCost("cleaned") [+ onStepError при ok=false]
    │       ├── G3 drafts ×3 (onCost по слотам 1/2/3) → recordPipelineRunCost("drafts", { slots })
    │       ├── G4/G5 judge (onCost) → setDraftJudgeWinner(winnerLabel, winnerAngleId, winnerInstruction)
    │       │                        → recordPipelineRunCost("judge")
    │       └── G7 saveGenerationResult → GeneratedPost (body)
    ├── [7] runValidation (автономный ValidationRun, targetKind="generated", без recordCost в PipelineRun)
    │       ├── startValidationRun → БД ValidationRun
    │       ├── analyst + 5 чекеров x2 + synthesizer (onCost)
    │       │   → recordValidationRunCost() (атомарный JSONB-merge плоского StepCostEntry в ValidationRun.costs)
    │       │   → сбор ValidationRun.stepErrors (StepErrorEntry<ValidationErrorStep>)
    │       └── saveValidationRun (verdict, summary, costs, durationMs, error, stepErrors)
    │       [сбой → throw → PipelineRun: failed, error="[validation] ..."]
    ├── [8] runRegeneration (Regeneration_Prompt из БД, onCost)
    │       → RegenerationRun + recordPipelineRunCost("regeneration")
    │       [сбой / status="failed" → PipelineRun.stepErrors(fatal:true) + throw → PipelineRun: failed]
    ├── [9] runPunctuation (onCost)
    │       → PunctuationRun (только diff) + recordPipelineRunCost("punctuation")
    │       [сбой / status="failed" → PipelineRun.stepErrors(fatal:false), продолжение с textBeforePunctuation]
    ├── [10] generateTitle (Title_Base_Prompt из БД, по finalBody, onCost)
    │       → savePostTitle + recordPipelineRunCost("title")
    └── [11] updatePipelineRun({ status: "generated", finalTitle, finalBody, stepErrors, durationMs, finishedAt })
    ↓ finally: unregisterActive()
```

### Поток 2: Обновление, откат и экспорт промптов

```
seed-prompt-files.ts / seed-validation-files.ts / прямой вызов сервиса
    ↓
updatePrompt(registry, name, rawText, { changeSource, forceRestore, comment })
    ↓ normalizePromptText → hashPromptText (SHA-256) → validatePromptContent
    ↓ withDbRetry → prisma.$transaction + SELECT ... FOR UPDATE (рабочая таблица)
    ├── contentHash === activeRev.contentHash → return { status: "unchanged" } (NO-OP)
    ├── contentHash найден в PromptRevision (existingRev)
    │     ├── changeSource === "seed" && !forceRestore → throw PromptStaleSeedError (не ретраится)
    │     └── иначе → append switchEvents("restored") → UPDATE рабочей таблицы → { status: "restored" }
    └── новый contentHash
          → nextVersion = COALESCE(MAX(version), 0) + 1
          → baseVersion = activeRev?.version ?? null, diffFromPrev = computeUnifiedDiff(...)
          → INSERT PromptRevision + UPDATE рабочей таблицы (activeRevisionId, fileVersion, text)

rollbackPrompt(registry, name, { targetVersion? | oneStepBack, reason })
    ↓ withDbRetry → prisma.$transaction + SELECT ... FOR UPDATE
    ↓ targetVersion = opts.targetVersion ?? fromRev.baseVersion
    ↓ append switchEvents("rolled_back" на fromRev, "activated_via_rollback" на toRev)
    ↓ UPDATE рабочей таблицы на toRev

npm run prompts:export → exportPromptsToFiles() → чтение активных строк БД → запись в docs/Info_ForGeneration/{generation,validation}/*
```

### Поток 3: Чтение прогона и серверные агрегации

```
GET /api/runs?...  /  getPipelineOverviewStats(filter)  /  getValidationQualityStats(filter)
    ↓ maybeSweepStaleRuns() (троттлинг 30s → SQL UPDATE зависших > 70m в failed, внутри withDbRetry)
    ↓ Prisma findMany (лёгкий select + ValidationRun where targetKind="generated", авто-ретрай через $extends)
    ↓ mergePipelineAndValidationCosts(run.costs, validation?.costs)
    ↓ normalizeStepErrors() → единая агрегация PipelineRun.stepErrors + ValidationRun.stepErrors
    ↓ возврат агрегированных метрик / списка { runs, total }

GET /api/runs/[id] → getRunFromDb(id)
    ↓ PipelineRun + ValidationRun(targetKind="generated") + RegenerationRun + PunctuationRun
    ↓ promptFilesFromSnapshot(run.promptSnapshot) + mergePipelineAndValidationCosts()
    ↓ from-db.ts: приоритет PipelineRun.finalTitle / finalBody (fallback на applyPunctuationEdits при null)
```

## 6. Граничные случаи и обработка ошибок

- **Забытый `.md` после отката промпта:** если в БД активна откатанная версия `v7`, а локальный `.md` ещё содержит текст откатаной `v8`, повторный запуск сид-скрипта находит `contentHash` в `PromptRevision` и завершается ошибкой `PromptStaleSeedError` с подсказкой выполнить `npm run prompts:export` или передать `--force-restore`. `PromptStaleSeedError` исключена из `isTransientDbError()` и не ретраится.
- **Гонка параллельных правок одного промпта:** `SELECT ... FOR UPDATE` на строке в `PromptGenerationsFiles` / `ValidationFiles` сериализует конкурирующие транзакции, а `@@unique([registry, name, version])` и `@@unique([registry, name, contentHash])` страхуют инварианты на уровне PostgreSQL. При `40001`/`40P01`/`P2034` вся транзакция безопасно повторяется через `withDbRetry()`.
- **Откат на корневой ревизии (`baseVersion === null`) или на саму себя:** при `opts.oneStepBack` без `baseVersion` `rollbackPrompt()` выбрасывает явную ошибку; при совпадении `fromRev.id === toRev.id` возвращает `{ status: "unchanged" }` без модификации `switchEvents`.
- **Обратная совместимость с историческими данными БД:**
  - исторические `PipelineRun` с `finalBody === null` в `run-from-db.ts` и `from-db.ts` автоматически переходят на fallback-реконструкцию из `GeneratedPost.body` / `RegenerationRun.regeneratedText` + `applyPunctuationEdits()`;
  - исторические `PipelineRun.costs` в плоском числовом формате (`{ eval: 0.01, validation: 0.03 }`), исторические `ValidationRun.costs` со вложенным `slots: { A, B }` и `localStorage`-снапшоты стора читаются единым нормализатором `flattenStepCosts()` / `normalizeStepCostsMap()`; при `ValidationRun.costs === null` сохраняется fallback на старое значение `PipelineRun.costs.validation`;
  - исторические `ValidationRun.stepErrors` со старыми полями `subStep` / `attempt` / `slot` прозрачно нормализуются в `StepErrorEntry` внутри `normalizeStepErrors()`;
  - при отсутствии `promptSnapshot` `promptFilesFromSnapshot()` возвращает `[]`.
- **Частичная стоимость упавших шагов:** при сбое внутри `runGeneration()` (блок `catch`), на шаге `title` (блок `catch`), внутри `evalRetrieve()` (через `err.cost`), в `runTrackedChecker()` (`finally` с `groupCtrl.abort()`) и при сбое `analyst` уже накопленные через `onCost` суммы записываются в `PipelineRun.costs` / `ValidationRun.costs`, чтобы расходы на сгоревших попытках не терялись.
- **Транзиентные обрывы БД и интерактивные транзакции:**
  - `create` / `createMany` в `$extends` ретраятся только при `preExecutionOnly`-ошибках (`P1001`, `P2024`, `ECONNREFUSED`, `ENOTFOUND`), чтобы исключить дубли при обрыве соединения после `INSERT`;
  - внутри открытой `prisma.$transaction(async (ptx) => ...)` per-query ретраи автоматически отключены через `AsyncLocalStorage`, чтобы не зацикливаться на aborted-транзакции Postgres;
  - `pool.on("error")` предотвращает падение процесса при разрыве idle-соединения на Supabase pooler `:6543`, а прокси `$disconnect()` закрывает внешний `pg.Pool` без зависания CLI/тестов.
- **Удалённый родительский `PipelineRun`:** если пользователь удалил карточку прогона во время выполнения, `updatePipelineRun()`, `recordPipelineRunCost()`, `recordValidationRunCost()` и `updateValidationRunPartial()` перехватывают `isMissingParentError()` (`P2025`/`P2003`, не попадают в DB-ретрай) и завершаются предупреждением без необработанного исключения.
- **Профиль `Gemini` и нулевая цена:** `extractEntryCost()` и `normalizeStepCostEntry()` принимают `cost === 0` как валидное значение (`>= 0`), поэтому бесплатные вызовы профиля `Gemini` фиксируются в `StepCostsMap` вместе с фактической `model`, `attempts`, `fallback` и `durationMs`.
- **Изоляция DI-тестов в `executePipeline`:** если в `runPipeline` передан мок `deps.createRun` без `deps.warmupPromptCache`, прогрев БД и регистрация в `zombie-guard` пропускаются, чтобы unit-тесты не требовали живого подключения к PostgreSQL и не вешали глобальные shutdown-хуки.
