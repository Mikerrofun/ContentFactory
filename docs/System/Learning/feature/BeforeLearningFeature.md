---

**Дата:** 25.12.2026
**Теги:** #features #learning #before-learning #prompts #pipeline #observability

---

## 1. Зачем

До реализации `BeforeLearning` (Этап 0 системы самообучения) 11-шаговый автопайплайн оставлял несколько слепых зон, мешавших строить статистику, сравнивать профили моделей и безопасно обучать систему:

- итоговый текст после `Regeneration` и `Punctuation` нигде не фиксировался целиком — `run-from-db.ts` реконструировал его на лету из `GeneratedPost.body` / `RegenerationRun.regeneratedText` и диффа `PunctuationRun`;
- промпты в `PromptGenerationsFiles` и `ValidationFiles` перезаписывались in-place без истории, diff и отката; таблица `PromptFileUsage` оставалась пустой; часть базовых промптов (`role`/`output` для Body и Title, `DRAFT_ANGLES`, `JUDGE_BASE_PROMPT`, системный промпт `EvalKit`) была захардкожена в TypeScript;
- стоимость прогона учитывала `onCost` (сгоревшие попытки, обрезки, фоллбеки) только в `cleaner`, а `ValidationRun` не имел собственных `costs`, `durationMs`, `error` и `stepErrors`;
- падения `Validation` и `Regeneration` не переводили `PipelineRun` в `failed`, а при внешнем таймауте `Promise.race` или рестарте процесса прогоны навсегда зависали в `pending` / `retrieved` / `evaluated`;
- победивший угол `DraftJudge` не индексировался отдельной колонкой, `PipelineRun` не различал `source` и `modelProfile`, а `GET /api/runs` был ограничен `LIMIT 100` без серверной агрегации.

`BeforeLearning` переводит систему на накопление полных, версионированных и честных данных прогона: фиксирует неизменяемый финал (`finalTitle`, `finalBody`), вводит версионирование промптов через `PromptRevision` и снимок `promptSnapshot`, унифицирует контракт стоимости `StepCostsMap` и логи ошибок `stepErrors` без дублирования между `PipelineRun` и `ValidationRun`, добавляет трёхуровневую защиту от «зомби-прогонов» и серверный слой аналитических агрегаций.

## 2. Где/что уже было

Новая функциональность встроена поверх существующих механизмов проекта без дублирования инфраструктуры:

- **Run-scoped кэш промптов (`src/shared/lib/prompt-cache.ts`)** — уже существовал `AsyncLocalStorage`-кэш (`runWithPromptCache`, `getGenerationFilesMap`, `getValidationFilesMap`). В него добавлен хелпер прогрева и сборки снимка версий `warmupPromptCacheAndSnapshot()`.
- **SSE-транспорт LLM и `onCost` (`src/shared/lib/llm/openrouter.ts`, `src/shared/lib/llm/llm.ts`)** — колбэк `onCost?: (cost: number) => void` уже вызывался на транспортном уровне при пустом ответе, обрезке `finish_reason="length"` и возврате результата. Новая логика подключила его ко всем платным шагам и к `evalChatJSONWithFallback`.
- **Контекст профиля моделей (`src/shared/lib/llm/model-profile-context.ts`, `src/config/model-profiles.ts`)** — используется существующий `getModelProfile()` (`base | gemini | claudehub`) для фиксации `PipelineRun.modelProfile`.
- **Парсер словарей маркеров (`src/scripts/chunking/lib/markers/regex-markers.ts`)** — переиспользуется `buildMarkerRules()` в валидации промптов перед записью ревизии; повторная реализация парсера не потребовалась.
- **Проверка отсутствующего родителя (`src/features/pipeline/lib/prisma-errors.ts`)** — `isMissingParentError()` переиспользуется в атомарных апдейтах `PipelineRun` и `ValidationRun`.
- **Оркестраторы этапов и HTTP-роуты** — изменения подключены в существующие точки входа: `runPipeline()`, `runGeneration()`, `runValidation()`, `runRegeneration()`, `runPunctuation()`, `evalRetrieve()`, `POST/GET /api/pipeline/run`, `GET /api/runs`, `GET /api/validation` и слой чтения `run-from-db.ts` / `from-db.ts`.

## 3. Архитектура

Функциональность разделена на четыре слабо связанных контура по границам FSD (`shared/lib` — чистые контракты и кэш; `features/*` — доменная логика и персистенция; `app/api/*` — тонкие роуты).

```
BeforeLearning
├── Shared Contracts (src/shared/lib/)
│   ├── costs.ts              — единый StepCostsMap, нормализация, sumStepCosts, merge
│   ├── step-errors.ts        — раздельные контракты PipelineStepError и ValidationStepError
│   └── prompt-cache.ts       — run-scoped кэш + warmupPromptCacheAndSnapshot()
│
├── Prompt Versioning (src/features/prompts/)
│   ├── config/               — единый реестр 32 файлов (23 generation + 9 validation) и плейсхолдеров
│   ├── lib/normalize.ts      — нормализация (\r\n → \n, trim), SHA-256 contentHash, LCS diff
│   ├── lib/validate.ts       — валидация маркеров, Zod Draft_Angles, секций ## role / ## output
│   ├── lib/prompt-service.ts — транзакционные updatePrompt, rollbackPrompt, backfill, export
│   └── scripts/              — CLI prompts:export (+ перевод seed-скриптов на updatePrompt)
│
├── Pipeline & Autonomous Validation (src/features/{pipeline,generation,validation,regeneration,punctuation,retrieval})
│   ├── PipelineRun           — финал (finalTitle/finalBody), source, modelProfile, promptSnapshot,
│   │                           costs (7 собственных шагов), stepErrors (без валидации), durationMs
│   ├── ValidationRun         — автономный контур: targetKind enum, postId, costs (7 подэтапов),
│   │                           durationMs, error, stepErrors (без дублирования в PipelineRun)
│   ├── DraftJudge            — фиксация winnerAngleId и winnerInstruction при выборе победителя
│   └── zombie-guard.ts       — AbortSignal + SIGTERM/SIGINT реестр активных прогонов + Stale Sweep
│
└── Server Analytics & Read Layer (src/features/analytics/, src/features/pipeline-run/, src/app/api/)
    ├── aggregations.ts       — фильтрация без LIMIT 100, FinOps, ошибки, качество валидации, углы, чанки
    └── run-from-db / from-db — чтение PipelineRun.finalBody/promptSnapshot, merge costs, фильтр generated
```

### Связи таблиц БД

Ключевое архитектурное разграничение: `PipelineRun` хранит результат любого технического автопрогона (`finalTitle`, `finalBody`), а таблица `Post` очищена миграцией от legacy-полей и зарезервирована под утверждённые копирайтером посты (из `runPipeline` запись в `Post` не ведётся). Мёртвая таблица `PromptFileUsage` удалена; история промптов живёт в единственной новой таблице `PromptRevision`.

```mermaid
erDiagram
    PipelineRun ||--o| RetrievalBundle : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| EvalRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| GeneratedPost : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ ValidationRun : "pipelineRunId, generated (CASCADE)"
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

### Принцип разделения `costs` и `stepErrors`

```mermaid
flowchart LR
    PR["PipelineRun"]
    VR["ValidationRun (автономный)"]
    API["API / run-from-db / Analytics"]

    PR -->|"costs (7 шагов) + stepErrors (без validation)"| API
    VR -->|"costs (7 подэтапов, slots A/B) + stepErrors + durationMs"| API
    API -->|"mergePipelineAndValidationCosts() по pipelineRunId (generated)"| OUT["Сводная витрина прогона"]
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `src/shared/lib/costs.ts` | Единый контракт `StepCostsMap`, нормализация плоских и объектных цен, суммирование и слияние | `(pipelineCosts, validationCosts?)` → `FlatStepCosts` / `StepCostsMap` / `number` | Используется в `pipeline-run`, `validation`, `analytics`, API и клиенте |
| `src/shared/lib/step-errors.ts` | Контракты `PipelineStepError` / `ValidationStepError` и безопасная нормализация JSON | `unknown` → `PipelineStepError[]` / `ValidationStepError[]` | `pipeline`, `validation`, `zombie-guard`, `analytics` |
| `warmupPromptCacheAndSnapshot` | Прогрев обеих таблиц промптов в `AsyncLocalStorage` и сборка `PromptSnapshot` | `()` → `Promise<PromptSnapshot>` | `getGenerationFilesMap()`, `getValidationFilesMap()`, вызывается в `executePipeline()` |
| `createPromptService` (`updatePrompt`, `rollbackPrompt`) | Транзакционное версионирование промптов под `FOR UPDATE`, откат по `baseVersion`, аудит `switchEvents` | `(registry, name, rawText, opts)` → `UpdatePromptResult`; `(registry, name, opts)` → `RollbackPromptResult` | `validatePromptContent()`, `normalizePromptText()`, `computeUnifiedDiff()`, Prisma `$transaction` |
| `exportPromptsToFiles` | Синхронизация активных текстов из БД обратно в канонические `.md`-файлы | `{ registry?, names? }` → массив экспортированных файлов | `ALL_PROMPT_FILES`, `PromptGenerationsFiles`, `ValidationFiles`, `fs.writeFileSync` |
| `executePipeline` (`src/features/pipeline/index.ts`) | Сквозная оркестрация 11 шагов, строгость Варианта А, запись `finalTitle`/`finalBody`/`durationMs` | `(pillar, deps, anchorOverride?)` → `Promise<PipelineOutput>` | `warmupPromptCacheAndSnapshot()`, `registerActiveRun()`, `recordPipelineRunCost()`, оркестраторы этапов |
| `runValidation` (`src/features/validation/Validation/index.ts`) | Автономная валидация V4 с инкрементальным JSONB-merge `ValidationRun.costs` и сбором `ValidationRun.stepErrors` | `(RunValidationInput, ValidationDeps)` → `Promise<RunValidationOutput>` | `startValidationRun()`, `recordValidationRunCost()`, `updateValidationRunPartial()`, `saveValidationRun()` |
| `zombie-guard.ts` (`registerActiveRun`, `sweepStaleRuns`, `maybeSweepStaleRuns`) | Защита от зависших прогонов: хуки `SIGTERM`/`SIGINT` и SQL-зачистка прогонов старше 70 мин | `(runId, getLastStep, startedAt)` → `unregister`; `(maxAgeMinutes?)` → `number` | Вызывается в `executePipeline()` и перед чтением в `analytics/server/aggregations.ts` |
| `src/features/analytics/server/aggregations.ts` | Серверный слой списков и агрегаций без `LIMIT 100` и без тяжёлых JSON/текстов | `AnalyticsFilter` / `ListPipelineRunsOptions` → агрегированные структуры | `maybeSweepStaleRuns()`, Prisma (`PipelineRun`, `ValidationRun`, `DraftJudge`, `Chunk`), `shared/lib/costs` |

## 4. Реализация

### 4.1. Схема БД и миграция (`20261225155000_before_learning`)

Изменения схемы зафиксированы в `prisma/schema.prisma` и применены миграцией `prisma/migrations/20261225155000_before_learning/migration.sql`:

- **Новые enum-типы:**
  - `RunSource`: `dev | cron | calibration` (используется в `PipelineRun.source @default(dev)` и `Post.source @default(cron)`);
  - `PostReviewStatus`: `pending_review | approved | rejected`;
  - `ValidationTargetKind`: `generated | human_final` (колонка `ValidationRun.targetKind` переведена из `TEXT` в enum с `DEFAULT 'generated'`).
- **`PipelineRun`:** добавлены `source`, `modelProfile`, `finalTitle`, `finalBody`, `stepErrors`, `promptSnapshot`, `durationMs`, `finishedAt`. Индексы: `(source, createdAt)`, `(source, status, createdAt)`, `(status, createdAt)`, `(modelProfile, createdAt)`, `(type, createdAt)` и `GIN ("promptSnapshot")`.
- **`ValidationRun`:** добавлены `postId` (`FK → Post.id ON DELETE CASCADE`), `costs`, `durationMs`, `error`, `stepErrors`; `targetKind` переведён в `ValidationTargetKind`. Индексы: `(pipelineRunId, targetKind)`, `(targetKind, type, createdAt)`, `(postId)`.
- **`DraftJudge`:** добавлены `winnerAngleId` (`@@index([winnerAngleId])`) и `winnerInstruction`.
- **`Post`:** удалены legacy-поля `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`; добавлены `pipelineRunId @unique` (`FK → PipelineRun.id ON DELETE SET NULL`, чтобы удаление технического прогона не удаляло утверждённый пост), `source`, `reviewStatus`, `anchorId`, `title`, `finalTitle`, `modelProfile`, `winnerAngleId`, `promptSnapshot`, `updatedAt`. Индекс: `(source, reviewStatus, createdAt)`.
- **`PromptRevision` (новая таблица) и рабочие таблицы промптов:** удалена мёртвая `PromptFileUsage`; в `PromptGenerationsFiles` и `ValidationFiles` добавлен `activeRevisionId` (`FK → PromptRevision.id ON DELETE SET NULL`).
- **`Chunk`:** добавлены индексы `(type, depletion)` и `(type, isHumanFinal)` для аналитики запаса чанков.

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

#### Реестр и вынос захардкоженных промптов

Единый реестр `ALL_PROMPT_FILES` в `src/features/prompts/config/prompt-files.config.ts` содержит **32 файла** (`23` в `PromptGenerationsFiles` + `9` в `ValidationFiles`), связывая имя в БД, канонический `.md`-путь в репозитории и `order`.

Из TypeScript-кода в БД и зеркала `docs/Info_ForGeneration/*.md` вынесены все базовые текстовые промпты. По сравнению с первоначальным планом (8 отдельных файлов) в итоговой реализации `role` и `output` объединены по шагам в один файл с секциями `## role` / `## output`, а правила режимов `surgical`/`deep` и `anchor`-контекста перегенерации оставлены внутри `Regeneration_Prompt.md`:

| Файл в БД (таблица) | Зеркало в проекте | Потребитель в коде | Контракт и валидация |
|---|---|---|---|
| `Body_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/Body_Base_Prompt.md` | `BodyGeneration/prompt/assemble.ts` → `sections.ts` | Секции `## role` (секция `00`) и `## output` (секция `09`) через `parseBasePromptSections()`; плейсхолдеры `{{pillar}}`, `{{description}}` |
| `Title_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/Title_Base_Prompt.md` | `title/prompt/title-assemble.ts` | Секции `## role` (секция `00`, удалена устаревшая строка «Романа Пузата») и `## output` (секция `05`); плейсхолдеры `{{maxChars}}`, `{{pillar}}`, `{{format}}`, `{{topic}}` |
| `Draft_Angles` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/Draft_Angles.md` | `Generation/steps/multi/index.ts` (`loadDraftAngles`) | JSON-массив (6 углов подачи), валидируется `parseDraftAngles()` через Zod (`min(3)`, уникальные `id`, валидные `pillars`, непустой `instruction`) |
| `Judge_Base_Prompt` (`PromptGenerationsFiles`) | `docs/Info_ForGeneration/Judge_Base_Prompt.md` | `Generation/steps/judge/index.ts` (`loadBasePrompt`) | Системный промпт слепого судьи черновиков (G5) |
| `Eval_Judge_Prompt` (`ValidationFiles`) | `docs/Info_ForGeneration/Eval_Judge_Prompt.md` | `retrieval/eval/judge.ts` (`loadEvalJudgeSystemPrompt`) | Системный промпт EvalKit; плейсхолдер `{{promptVersion}}` |

В `src/features/regeneration/steps/prompt.ts` убраны захардкоженные инструкции режимов: `buildRegenerationMessages()` передаёт в `user`-сообщение метаданные (`- Режим редактуры: ${prepared.mode}`) и заголовок блока контекста, а сами правила работы с режимами живут в `Regeneration_Prompt`.

#### Нормализация, дифф и валидация

- `normalizePromptText(raw)` (`src/features/prompts/lib/normalize.ts`) заменяет `\r\n` на `\n` и делает `trim()`; `hashPromptText()` считает SHA-256 hex.
- `computeUnifiedDiff(prevText, nextText)` строит компактный построчный LCS-diff (`-строка` / `+строка`); при `a.length * b.length > 250_000` переключается на линейный fallback по вхождению строк, чтобы не выделять квадратичную матрицу.
- `validatePromptContent(name, normalizedText)` (`src/features/prompts/lib/validate.ts`) проверяет перед записью: непустой текст; для 4 словарей маркеров (`fear_markers`, `biomarkers`, `emotional_markers`, `anti_markers`) — извлечение ≥1 правила через `buildMarkerRules()`; для `Draft_Angles` — `parseDraftAngles()`; для `Body_Base_Prompt` и `Title_Base_Prompt` — наличие непустых секций `## role` и `## output`; для файлов из `REQUIRED_PLACEHOLDERS` — наличие всех обязательных токенов.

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

**`updatePrompt(registry, name, rawText, opts)`**

- Назначение: единая точка записи промптов из сида, ручного редактирования и будущего самообучения.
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

- `seed-prompt-files.ts` и `seed-validation-files.ts` переведены на `updatePrompt(..., { changeSource: "seed", order, forceRestore, comment })` с флагами `--only=`, `--force-restore`, `--comment=`; старый баг накрутки версии при `--only` устранён.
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
- **Атомарный JSONB-merge:** и `recordPipelineRunCost()` (`src/features/pipeline/lib/pipeline-run.ts`), и `recordValidationRunCost()` (`src/features/validation/lib/persist-validation.ts`) обновляют БД через `COALESCE(costs, '{}'::jsonb) || jsonb_build_object(step, entry::jsonb)`, поэтому параллельные чекеры в `Promise.all` не затирают друг друга и сохраняют частичную стоимость при падении соседнего шага.
- **Честный `onCost` без двойного сложения:** внутри `chatText()` (`openrouter.ts`) `onCost` вызывается при ошибке (пустой ответ / обрезка `length`), а в `chatWithFallback()` (`llm.ts`) — на вернувшемся `ChatResult` до проверки `isUsableChatResult()`. Все платные шаги (`eval`, `cleaner`, `drafts`, `judge`, `analyst`, 5 чекеров A/B, `synthesizer`, `regeneration`, `punctuation`, `title`) передают локальный аккумулятор в `onCost` и суммируют возвращённый `r.cost` только при подмене DI-мока (`deps.chat` / `deps.chatTemp` / `deps.chatCleaner`). В `evalChatJSONWithFallback()` (`src/features/retrieval/eval/llm.ts`) реализован аналогичный локальный `trackCost`, включая проброс `err.cost` при сбое `primary` и `fallback`.
- **Слотовая детализация:** `drafts` заполняет `slots: { "1", "2", "3" }` (в `Generation/index.ts`), каждый из 5 чекеров валидации — `slots: { A, B }` (в `runTrackedChecker()` из `Validation/index.ts` на базе `CheckerResult.slotMeta`).
- **Обратная совместимость:** все 6 точек чтения `costs` (`pipeline-run.ts`, `pipeline-run/config/index.ts`, `run-from-db.ts`, `model/from-db.ts`, `model/store.ts`, `api/costs.ts` + `api/runs/route.ts`) переведены на `flattenStepCosts()` / `sumStepCosts()` / `mergePipelineAndValidationCosts()` и читают как старые плоские числа, так и `StepCostEntry`.

### 4.4. Оркестратор пайплайна, автономный `ValidationRun` и разделение `stepErrors`

#### Финализация `PipelineRun` и `DraftJudge`

- В `judgeDrafts()` (`src/features/generation/Generation/steps/judge/index.ts`) при фиксации победителя `setDraftJudgeWinner()` записывает `winnerLabel`, `winnerAngleId: winner.angleId` и `winnerInstruction: winner.instruction`.
- В `executePipeline()` (`src/features/pipeline/index.ts`) после шагов `Validation → Regeneration → Punctuation → Title`:
  - `finalBody` определяется как `punctuation.correctedText` (если `punctuation.status === "done"` и текст непустой), иначе `textBeforePunctuation` (`regeneration.regeneratedText` при `status === "done"`, иначе `gen.body`);
  - на шаге 11 `updateRun()` переводит `PipelineRun` в `status: "generated"` и записывает `finalTitle`, `finalBody`, `stepErrors` (или `null`), `durationMs` и `finishedAt`;
  - `GeneratedPost.title` продолжает обновляться через `savePostTitle()` для обратной совместимости;
  - в блоке `catch` при любом сбое фиксируются `status: "failed"`, `error` с префиксом `[${lastStep}]`, `stepErrors`, `durationMs`, `finishedAt`, при этом `finalBody` и `finalTitle` остаются незаполненными.
- CLI-входы `src/features/pipeline/index.ts` (`main()`) и `src/features/pipeline/scripts/run-batch.ts` принимают флаги `--source=dev|cron|calibration` и `--profile=base|gemini|claudehub` и пробрасывают их в `runWithModelProfile()` и `runPipeline()`.

#### Раздельные `stepErrors` и политика строгости (Вариант А)

Контракты в `src/shared/lib/step-errors.ts` жёстко разводят два журнала:

- `PipelineRun.stepErrors` (`PipelineStepError[]`): только шаги пайплайна (`bundle | eval | assembled | cleaned | drafts | judge | regeneration | punctuation | title | timeout`). Функция `toPipelineErrorStep("validation")` возвращает `null`, поэтому детальные ошибки валидации сюда не попадают.
- `ValidationRun.stepErrors` (`ValidationStepError[]`): автономный журнал 7 подэтапов валидации (`subStep`, `slot?: "A" | "B"`, `attempt?`, `message`, `fatal`, `model?`, `at`), собираемый в `analyzeText()`, `runSingleAttemptCycle()` чекеров и при `summary.degraded` синтезатора.

Поведение оркестратора при сбоях (Вариант А):

| Шаг / событие | Что пишется в `stepErrors` | Итоговый статус `PipelineRun` | `finalBody` / `finalTitle` |
|---|---|---|---|
| `Cleaner ok = false` (откат на `assembled`) | `PipelineRun.stepErrors`: `{ step: "cleaned", fatal: false }` | Прогон продолжается | Заполняются при успехе остальных шагов |
| Ошибка/ретрай подэтапа `Validation` или `Synthesizer degraded` | `ValidationRun.stepErrors` (`fatal: false` на ретраях/деградации, `fatal: true` на исчерпании) | При успехе валидации прогон продолжается | — |
| Падение `Validation` (исключение или `validation.error`) | Только `ValidationRun.stepErrors` + `ValidationRun.error` (в `PipelineRun.stepErrors` не дублируется) | `failed`, `error = "[validation] ..."` | `null` |
| Падение `Regeneration` (исключение или `status === "failed"`) | `PipelineRun.stepErrors`: `{ step: "regeneration", fatal: true }` (+ `RegenerationRun.status = "failed"`) | `failed`, `error = "[regeneration] ..."` | `null` |
| Падение `Punctuation` (исключение или `status === "failed"`) | `PipelineRun.stepErrors`: `{ step: "punctuation", fatal: false }` (+ `PunctuationRun.status = "failed"`) | Прогон продолжается → `generated` | `finalBody = textBeforePunctuation` |
| Превышение общего таймаута (`AbortSignal`) | `PipelineRun.stepErrors`: `{ step: "timeout", fatal: true }` | `failed`, `error = "[lastStep] Превышен общий таймаут прогона"` | `null` |

#### Автономность `ValidationRun`

В `runValidation()` (`src/features/validation/Validation/index.ts`):

- `startValidationRun()` принимает опциональные `postId` и `targetKind` (по умолчанию `"generated"`) и инициализирует `costs: {}`, `durationMs: null`, `error: null`, `stepErrors: DbNull`.
- После аналитика, каждого чекера (в `finally` блока `runTrackedChecker`, включая частичные траты при отмене через `groupCtrl.abort()`) и синтезатора вызывается `recordSubCost()` → атомарный `recordValidationRunCost()`.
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
3. **Stale Sweep (`sweepStaleRuns` / `maybeSweepStaleRuns`):** страховка от `SIGKILL` / OOM. SQL-апдейт закрывает прогоны в статусах `pending | retrieved | evaluated` с `updatedAt < now() - 70m` в `failed` (`[timeout] Прогон прерван (таймаут или рестарт процесса)`), вычисляя `durationMs` через `EXTRACT(EPOCH FROM (now - "createdAt")) * 1000`. Обёртка `maybeSweepStaleRuns()` троттлит запуск (не чаще раза в `30_000` мс) и вызывается перед чтением в функциях `src/features/analytics/server/aggregations.ts` (ошибки sweep логируются в `console.warn` и не ломают чтение).

### 4.6. Серверный слой агрегаций и контракты API

#### Агрегации (`src/features/analytics/server/aggregations.ts`)

Все функции работают поверх лёгких `select` (без загрузки `RetrievalBundle.context`, `GeneratedPost.prompt*`, `DraftJudge.drafts`, `ValidationRun.analysis/checks`), без жёсткого `LIMIT 100`, с единым фильтром `AnalyticsFilter` (`from`, `to`, `source`, `pillar`, `modelProfile`, `status`) и фильтром `targetKind: "generated"` для `ValidationRun`:

- `listPipelineRuns(opts)` — список прогонов с пагинацией (`limit`, `offset`), общим счётчиком `total`, совмещёнными `costs` (`mergePipelineAndValidationCosts`) и краткими метаданными якоря из `Chunk`.
- `getPipelineOverviewStats(filter)` — `totalRuns`, `byStatus`, `successRate`, `totalCost`, `avgCostPerRun`, статистика длительности (`count`, `avg`, `p50`, `p95`), агрегаты `byStep` (`totalCost`, `runsCount`, `fallbackCount`, `fallbackRate`, `totalAttempts`, `avgDurationMs`) и объединённый рейтинг ошибок `errors` из `PipelineRun.stepErrors` + `ValidationRun.stepErrors` (с полем `source: "pipeline" | "validation"`).
- `getValidationQualityStats(filter)` — распределение `byVerdict` (`pass | warn | fail | none`), суммарная стоимость валидации, разбивка `bySubStep` по 7 подэтапам и ошибки валидации.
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
    │       ├── analyst + 5 чекеров x2 (slots A/B) + synthesizer (onCost)
    │       │   → recordValidationRunCost() (атомарный JSONB-merge в ValidationRun.costs)
    │       │   → сбор ValidationRun.stepErrors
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
    ↓ prisma.$transaction + SELECT ... FOR UPDATE (рабочая таблица)
    ├── contentHash === activeRev.contentHash → return { status: "unchanged" } (NO-OP)
    ├── contentHash найден в PromptRevision (existingRev)
    │     ├── changeSource === "seed" && !forceRestore → throw PromptStaleSeedError
    │     └── иначе → append switchEvents("restored") → UPDATE рабочей таблицы → { status: "restored" }
    └── новый contentHash
          → nextVersion = COALESCE(MAX(version), 0) + 1
          → baseVersion = activeRev?.version ?? null, diffFromPrev = computeUnifiedDiff(...)
          → INSERT PromptRevision + UPDATE рабочей таблицы (activeRevisionId, fileVersion, text)

rollbackPrompt(registry, name, { targetVersion? | oneStepBack, reason })
    ↓ prisma.$transaction + SELECT ... FOR UPDATE
    ↓ targetVersion = opts.targetVersion ?? fromRev.baseVersion
    ↓ append switchEvents("rolled_back" на fromRev, "activated_via_rollback" на toRev)
    ↓ UPDATE рабочей таблицы на toRev

npm run prompts:export → exportPromptsToFiles() → чтение активных строк БД → запись в канонические .md
```

### Поток 3: Чтение прогона и серверные агрегации

```
GET /api/runs?...  /  getPipelineOverviewStats(filter)  /  getValidationQualityStats(filter)
    ↓ maybeSweepStaleRuns() (троттлинг 30s → SQL UPDATE зависших > 70m в failed)
    ↓ Prisma findMany (лёгкий select + ValidationRun where targetKind="generated")
    ↓ mergePipelineAndValidationCosts(run.costs, validation?.costs)
    ↓ нормализация и объединение PipelineRun.stepErrors + ValidationRun.stepErrors
    ↓ возврат агрегированных метрик / списка { runs, total }

GET /api/runs/[id] → getRunFromDb(id)
    ↓ PipelineRun + ValidationRun(targetKind="generated") + RegenerationRun + PunctuationRun
    ↓ promptFilesFromSnapshot(run.promptSnapshot) + mergePipelineAndValidationCosts()
    ↓ from-db.ts: приоритет PipelineRun.finalTitle / finalBody (fallback на applyPunctuationEdits при null)
```

## 6. Граничные случаи и обработка ошибок

- **Забытый `.md` после отката промпта:** если в БД активна откатанная версия `v7`, а локальный `.md` ещё содержит текст откатаной `v8`, повторный запуск сид-скрипта находит `contentHash` в `PromptRevision` и завершается ошибкой `PromptStaleSeedError` с подсказкой выполнить `npm run prompts:export` или передать `--force-restore`. Откат защищён от тихой перезаписи.
- **Гонка параллельных правок одного промпта:** `SELECT ... FOR UPDATE` на строке в `PromptGenerationsFiles` / `ValidationFiles` сериализует конкурирующие транзакции, а `@@unique([registry, name, version])` и `@@unique([registry, name, contentHash])` страхуют инварианты на уровне PostgreSQL.
- **Откат на корневой ревизии (`baseVersion === null`) или на саму себя:** при `opts.oneStepBack` без `baseVersion` `rollbackPrompt()` выбрасывает явную ошибку; при совпадении `fromRev.id === toRev.id` возвращает `{ status: "unchanged" }` без модификации `switchEvents`.
- **Обратная совместимость с прогонами до миграции:**
  - исторические `PipelineRun` с `finalBody === null` в `run-from-db.ts` и `from-db.ts` автоматически переходят на fallback-реконструкцию из `GeneratedPost.body` / `RegenerationRun.regeneratedText` + `applyPunctuationEdits()`;
  - исторические `PipelineRun.costs` в плоском числовом формате (`{ eval: 0.01, validation: 0.03 }`) и `localStorage`-снапшоты стора читаются тем же нормализатором `flattenStepCosts()` / `normalizeStepCostsMap()`; при `ValidationRun.costs === null` в `mergePipelineAndValidationCosts()` и `getPipelineOverviewStats()` сохраняется старое значение `PipelineRun.costs.validation`;
  - при отсутствии `promptSnapshot` `promptFilesFromSnapshot()` возвращает `[]`.
- **Частичная стоимость упавших шагов:** при сбое внутри `runGeneration()` (блок `catch`), на шаге `title` (блок `catch`), внутри `evalRetrieve()` (через `err.cost`), в `runTrackedChecker()` (`finally` с `groupCtrl.abort()`) и при сбое `analyst` уже накопленные через `onCost` суммы записываются в `PipelineRun.costs` / `ValidationRun.costs`, чтобы расходы на сгоревших попытках не терялись.
- **Удалённый родительский `PipelineRun`:** если пользователь удалил карточку прогона во время выполнения, `updatePipelineRun()`, `recordPipelineRunCost()`, `recordValidationRunCost()` и `updateValidationRunPartial()` перехватывают `isMissingParentError()` и завершаются предупреждением без необработанного исключения.
- **Профиль `Gemini` и нулевая цена:** `extractEntryCost()` и `normalizeStepCostEntry()` принимают `cost === 0` как валидное значение (`>= 0`), поэтому бесплатные вызовы профиля `Gemini` фиксируются в `StepCostsMap` вместе с фактической `model`, `attempts`, `fallback` и `durationMs`.
- **Изоляция DI-тестов в `executePipeline`:** если в `runPipeline` передан мок `deps.createRun` без `deps.warmupPromptCache`, прогрев БД и регистрация в `zombie-guard` пропускаются, чтобы unit-тесты не требовали живого подключения к PostgreSQL и не вешали глобальные shutdown-хуки.
