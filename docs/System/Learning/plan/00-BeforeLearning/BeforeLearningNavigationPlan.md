> **Статус: РЕАЛИЗОВАН (25.12.2026; баннер актуализирован 26.12.2026).**
> Фактическая реализация: [BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md). Дельта последующего рефакторинга (`costs`, `StepErrorEntry`, `ValidationTargetKind.regenerated`, перенос `.md`, `db-retry.ts`, удаление `format`): [BeforeLearningRefactoringPlan.md](./BeforeLearningRefactoringPlan.md).
> **Парный документ к [BeforeLearningPlan.md](./BeforeLearningPlan.md):** в тексте ниже сохранена исходная навигация треков (факт: из кода вынесены **5 объединённых файлов** — всего **32 файла** 23+9, а не 8 отдельных; `maybeSweepStaleRuns` вызывается в `analytics` перед чтением).

---

# Навигатор реализации Этапа 0 (`BeforeLearning`)

> **Обязательный старт (правило `AGENTS.md`):** перед любыми правками прочитай:
> 1. [`docs/PROJECT_MAP.md`](../../../../PROJECT_MAP.md) — карта документации проекта (актуальный канон по частям системы).
> 2. [`docs/DB_MIGRATIONS.md`](../../../../DB_MIGRATIONS.md) — **критично для БД**: `prisma migrate dev` и `prisma db push` виснут на пулере Supabase `:6543`; применять миграции **только** по ручному протоколу (§3).
> 3. [`BeforeLearningPlan.md`](./BeforeLearningPlan.md) — полная архитектурная спецификация Этапа 0, схема таблиц БД, живые примеры и 5 железных правил промптов.

---

## 1. Контекст проекта (что изучить перед работой — строго по задаче)

Файлы сгруппированы по трекам из §7 `BeforeLearningPlan.md` (чтобы параллельные агенты не пересекались по файлам).

### Трек 0 — Схема БД и миграции (общий фундамент, делается первым)
- `prisma/schema.prisma` — текущие модели `Post`, `PipelineRun`, `GeneratedPost`, `DraftJudge`, `PromptFileUsage`, `ValidationRun`, `RegenerationRun`, `PunctuationRun`, `PromptGenerationsFiles`, `ValidationFiles`, `Chunk`. Здесь добавляются enum'ы, `PromptRevision`, новые колонки и индексы, удаляется `PromptFileUsage`.
- `docs/DB_MIGRATIONS.md` и `scripts/apply-migration.mjs` — протокол генерации локального diff-SQL и применения в транзакции через `pg` с регистрацией в `_prisma_migrations`.
- `src/db/prisma.ts` — точка подключения `PrismaPg` + `pg.Pool` (менять не нужно, использовать как есть).

### Трек 1 — Промпты, `PromptRevision` и вынос 8 хардкодов (Агент A)
- `src/shared/lib/prompt-cache.ts` — run-scoped кэш `AsyncLocalStorage` (`runWithPromptCache`, `getGenerationFilesMap`, `getValidationFilesMap`, `getGenerationFile`, `getValidationFile`). Расширяем его хелпером прогрева и сборки `promptSnapshot` — **не создаём второй кэш**.
- `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` — текущий сид 19 файлов `PromptGenerationsFiles` (здесь баг `&& !only` на строке 43 и наивный `parseInt + 1`).
- `src/features/validation/scripts/seed-validation-files.ts` — текущий сид 8 файлов `ValidationFiles`.
- `src/shared/lib/marker-dicts.ts` и `src/scripts/chunking/lib/markers/regex-markers.ts` — готовый парсер 4 словарей маркеров (`anti_markers`, `biomarkers`, `emotional_markers`, `fear_markers`); переиспользовать для валидации перед записью ревизии.
- **8 точек с захардкоженными промптами в коде (выносим в БД + `docs/Info_ForGeneration/*.md`):**
  - `src/features/generation/BodyGeneration/prompt/base/sections.ts` (`roleSection`, `outputSection`) и `src/features/generation/BodyGeneration/prompt/assemble.ts` (`buildSections`),
  - `src/features/generation/Generation/config/generation.config.ts` (`DRAFT_ANGLES`, `JUDGE_BASE_PROMPT`) + читатели `src/features/generation/Generation/steps/multi/index.ts` и `src/features/generation/Generation/steps/judge/index.ts`,
  - `src/features/generation/title/prompt/title-assemble.ts` (`roleSection` со строкой «Романа Пузата» + `outputSection`) и `src/features/generation/title/lib/title-files.ts`,
  - `src/features/retrieval/eval/judge.ts` (`SYSTEM_PROMPT`) и `src/features/retrieval/eval/config.ts`,
  - `src/features/regeneration/steps/prompt.ts` (`modeInstruction` и `anchor`-инструкция) и `src/features/regeneration/lib/loaders.ts`.

### Трек 2 — `PipelineRun` финал, раздельные цены и `stepErrors`, `DraftJudge`, «зомби» и агрегации (Агент B)
- `src/shared/lib/llm/openrouter.ts`, `src/shared/lib/llm/llm.ts`, `src/shared/lib/llm/types.ts` — общий SSE-транспорт и `chatWithFallback`; здесь **уже есть** `onCost?: (cost: number) => void` (вызывается до `throw` при пустом ответе и `finish_reason="length"`). Нужно пробросить его в оставшиеся шаги без двойного сложения.
- `src/shared/lib/llm/model-profile-context.ts` и `src/config/model-profiles.ts` — источник `getModelProfile()` (`base | gemini | claudehub`; для `gemini` `$0` — норма).
- `src/features/pipeline/index.ts`, `types.ts`, `events.ts`, `lib/pipeline-run.ts`, `lib/prisma-errors.ts` — оркестратор `runPipeline`/`executePipeline`, запись `PipelineRun`, `recordPipelineRunCost`, `normalizeStepCosts`.
- `src/features/generation/Generation/index.ts`, `steps/cleaner/{index,types}.ts`, `steps/judge/{index,step,draft-judge,types}.ts` — `onCost` для `drafts`/`judge`, проброс `model`/`fallback`/`attempts`, запись `DraftJudge.winnerAngleId` / `winnerInstruction`.
- `src/features/retrieval/eval/{index,judge,llm,types}.ts` — учёт сгоревшей цены `primary` при переходе на `fallback`, проброс `model`/`fallback`/`attempts` для шага `eval`.
- `src/features/validation/Validation/index.ts`, `steps/checkers/{run-checker,types}.ts`, `lib/persist-validation.ts`, `src/app/api/validation/route.ts` — автономные `ValidationRun.costs` (7 подэтапов), `durationMs`, `error`, `stepErrors`, `onCost`, и фильтр `targetKind: "generated"`.
- `src/features/regeneration/index.ts`, `src/features/punctuation/index.ts`, `src/features/generation/title/lib/title.ts` — `onCost`, проброс `model`/`fallback`/`attempts`, строгий Вариант А для `regeneration` и нефатальный `stepErrors` для `punctuation`.
- `src/app/api/pipeline/run/route.ts` и `src/features/pipeline/scripts/run-batch.ts` — замена `Promise.race` на `AbortController` + проброс `signal`/`source`/`modelProfile`, graceful shutdown (`SIGTERM`/`SIGINT`), `GET /api/pipeline/run?id=` (совмещение `PipelineRun.costs` + `ValidationRun.costs`).
- **Все 6 мест парсинга `costs` + чтение прогонов (обратная совместимость):**
  - `src/features/pipeline/lib/pipeline-run.ts` (`normalizeStepCosts`),
  - `src/features/pipeline-run/config/index.ts` (`sumStepCosts`),
  - `src/features/pipeline-run/server/run-from-db.ts` (`getRunFromDb`, `sumCosts`, `serializeRunForCompare`),
  - `src/features/pipeline-run/model/from-db.ts` (`normalizeCosts`, `runFromDbToCompare`, `runFromDbToLoaded`),
  - `src/features/pipeline-run/model/store.ts` (`normalizeCosts`),
  - `src/features/pipeline-run/api/costs.ts` и `src/app/api/runs/route.ts` (используются в `LoadRunsDialog.tsx`, `ComparePicker.tsx`, `RunCard.tsx`, `CompareRunCard.tsx`).

---

## 2. Основные потоки (Flow) и контракты между модулями

### Flow 1 — Сервис промптов: обновление, откат, сид и экспорт (Трек 1)
1. **Вход (`updatePrompt`):** `(registry, name, rawText, { changeSource, comment?, forceRestore? })`.
2. **Нормализация и валидация:** `\r\n → \n`, `trim()`, расчёт `contentHash = sha256(normalized)`. Для 4 словарей маркеров — проверка парсером `marker-dicts`; для `Draft_Angles` — проверка JSON/схемы (6 углов, непустые `id`/`pillars`/`instruction`); для `Body_Role_Prompt`/`Title_Role_Prompt` — проверка наличия обязательных плейсхолдеров.
3. **Транзакция с блокировкой:** `SELECT ... FOR UPDATE` по строке `(name)` в рабочей таблице (`PromptGenerationsFiles` / `ValidationFiles`) → чтение `activeRevisionId` и проверка 4 ветвлений:
   - `contentHash === activeRev.contentHash` → возврат `{ status: "unchanged" }` (версия не растёт; баг `&& !only` в `seed-prompt-files.ts` убран).
   - `contentHash` найден в другой строке `PromptRevision` (`existingRev`):
     - вызов из сид-скрипта без `forceRestore` → явная ошибка/предупреждение (защита от забытого `.md` поверх отката);
     - явный `forceRestore` → дубль не создаётся; в `existingRev.switchEvents` дописывается `{ action: "restored", fromVersion, reason, at }`; рабочая таблица обновляется на `existingRev`.
   - `contentHash` уникален → `nextVersion = COALESCE(MAX(version), 0) + 1` по `PromptRevision` (никогда `active + 1`!); `baseVersion = activeRev.version`; `diffFromPrev = unifiedDiff(activeRev.text, normalized)`; вставка новой строки в `PromptRevision` (`switchEvents = null`); обновление рабочей таблицы (`activeRevisionId`, `fileVersion`, `text`).
4. **Откат (`rollbackPrompt`):** вход `(registry, name, { targetVersion? | oneStepBack, reason })`. Под `FOR UPDATE`: если `oneStepBack`, цель строго **`activeRev.baseVersion`** (никогда `version - 1`!); в `activeRev.switchEvents` пишется `{ action: "rolled_back", toVersion, reason, at }`, в `targetRev.switchEvents` — `{ action: "activated_via_rollback", fromVersion, reason, at }`; рабочая таблица переводится на `targetRev` (`v8` не удаляется, номера не меняются).
5. **Экспорт (`prompts:export`):** читает активные строки обеих рабочих таблиц и записывает их в канонические `.md` пути (по единому реестру путей сида).

### Flow 2 — Прогрев `prompt-cache` и запись `promptSnapshot` (Стыковка Трека 1 и Трека 2)
1. В начале `executePipeline` (`src/features/pipeline/index.ts`, внутри `runWithPromptCache`) прогреваются обе таблицы: `Promise.all([getGenerationFilesMap(), getValidationFilesMap()])`.
2. Собирается компактный объект `promptSnapshot = { generation: Record<string, number>, validation: Record<string, number> }` из целочисленных `fileVersion` кэша.
3. `createPipelineRun` сразу записывает `PipelineRun` с `source`, `modelProfile = getModelProfile()`, `promptSnapshot`, `status = "pending"`. Все 11 шагов читают промпты из этого же кэша, а при падении на любом шаге `promptSnapshot` уже в БД.

### Flow 3 — Честные цены, раздельные `stepErrors` и финал `PipelineRun` (Трек 2)
1. **Единый учёт `onCost`:** на каждом шаге создаётся локальный счётчик попыток и затрат (`cost`, `attempts`, `fallback`, `model`/`models`, `startedAt`). Все LLM-вызовы шага получают `onCost`, а после возврата `ChatResult` цена **не складывается повторно** (в `llm.ts` проверить инвариант: `onCost` вызывается ровно 1 раз на каждую реальную HTTP-попытку).
2. **Единый взаимозаменяемый контракт `StepCostsMap` для `PipelineRun.costs` и `ValidationRun.costs`:** обе таблицы используют **один и тот же плоский формат** `{ [stepKey]: { cost, model?, fallback, attempts, durationMs, slots? } }` без обёрток `total`/`subSteps` (у `drafts` `slots: { "1", "2", "3" }`, у чекеров валидации `slots: { "A", "B" }`), единый атомарный JSONB-merge (`jsonb_set` / `||`) и одни и те же `normalizeStepCosts`/`sumStepCosts`.
   - `PipelineRun.costs` хранит 7 собственных шагов (`eval | cleaned | drafts | judge | regeneration | punctuation | title`). **Ключ `validation` в новые `PipelineRun.costs` НЕ пишется.**
3. **`ValidationRun` (автономно, тот же контракт):** `runValidation` атомарно пишет в `ValidationRun.costs` каждый из 7 подэтапов (`analyst`, 5 чекеров с `slots: { A, B }`, `synthesizer`), накапливает `stepErrors` и фиксирует `durationMs` + `error` прямо в `ValidationRun` — как при успехе, так и при падении.
4. **Строгость и разделение ошибок:**
   - Сбой `Validation` → детальные ошибки/ретраи **только** в `ValidationRun.stepErrors` + `ValidationRun.error`; `executePipeline` пробрасывает ошибку в общий `catch`, переводя `PipelineRun` в `status = "failed"`, `error = "[validation] ..."` (БЕЗ копирования деталей валидации в `PipelineRun.stepErrors`).
   - Сбой `Regeneration` → запись `fatal: true` в `PipelineRun.stepErrors` + `PipelineRun` в `status = "failed"`, `error = "[regeneration] ..."`.
   - Сбой `Punctuation` → `PunctuationRun.status = "failed"` + запись `fatal: false` в `PipelineRun.stepErrors`, пайплайн идёт дальше с `textBeforePunctuation`.
   - `Cleaner ok = false` → запись `fatal: false` в `PipelineRun.stepErrors`.
5. **Финализация:** на шаге 6 `setDraftJudgeWinner` пишет `winnerLabel`, `winnerAngleId`, `winnerInstruction`. На шаге 10–11 `executePipeline` пишет `GeneratedPost.title` (совместимость) и обновляет `PipelineRun`: `status = "generated"`, `finalTitle`, `finalBody`, `durationMs`, `finishedAt`. В `finally` при любом исходе (`generated` или `failed`) фиксируются `durationMs` и `finishedAt`.
6. **Защита от «зомби»:** `POST /api/pipeline/run` создаёт `AbortController` на `RUN_TIMEOUT_MS` и передаёт `signal` в `runPipeline`; процесс хранит `Set<runId>` активных прогонов и закрывает их на `SIGTERM`/`SIGINT`; Stale Sweep (при старте и перед чтением списков/агрегаций) переводит `pending | retrieved | evaluated` с `updatedAt < now() - 70m` в `failed` с `[timeout]`.

### Flow 4 — Совмещение данных на чтении и серверные агрегации (Трек 2 + Стыковка)
1. **Обратная совместимость `costs`:** единый shared-хелпер (`StepCostEntry` / `StepCostsMap`) извлекает число из `number | { cost: number }` и одинаково работает и с `PipelineRun.costs`, и с `ValidationRun.costs`; серверные роуты совмещают `PipelineRun.costs` + `sumStepCosts(validationRun.costs)` (для `targetKind = "generated"`, fallback на старый `PipelineRun.costs.validation`, если `ValidationRun.costs` пуст). Используется в `GET /api/pipeline/run?id=`, `GET /api/runs`, `run-from-db.ts` и во всех 6 точках клиента/сервера.
2. **Чтение финала и промптов в `run-from-db.ts` / `from-db.ts`:**
   - `ValidationRun` всегда читается с фильтром `targetKind: "generated"` (и в `GET /api/validation`).
   - `finalTitle` / `finalBody` берутся из `PipelineRun` (fallback на `GeneratedPost.body` / `RegenerationRun.regeneratedText` + `applyPunctuationEdits` только если `PipelineRun.finalBody === null`).
   - `promptFiles` для `AssembledBlock` формируются из `PipelineRun.promptSnapshot` (вместо удалённой `PromptFileUsage`).
3. **Серверный слой агрегации:** чистые серверные функции чтения поверх Prisma/SQL с фильтрами `{ from, to, source, pillar, modelProfile }`, без выгрузки тяжёлых полей (`RetrievalBundle.context`, `GeneratedPost.prompt*`, `DraftJudge.drafts`, `ValidationRun.analysis/checks`) и без лимита `LIMIT 100`. Объединяют `PipelineRun.costs` + `ValidationRun.costs` и `PipelineRun.stepErrors` + `ValidationRun.stepErrors` по `pipelineRunId`.

---

## 3. Опора на существующую архитектуру (FSD и что переиспользовать)

- **Не дублировать существующую инфраструктуру:**
  - `prompt-cache.ts` — расширяем, не пишем новый кэш.
  - `openrouter.ts` / `llm.ts` (`onCost`) — используем уже существующий колбэк.
  - `marker-dicts.ts` / `regex-markers.ts` — переиспользуем для валидации словарей маркеров при записи промпта.
  - `model-profile-context.ts` (`getModelProfile`) — источник `PipelineRun.modelProfile`.
  - `prisma-errors.ts` (`isMissingParentError`) — переиспользуем при безопасных апдейтах `PipelineRun`/`ValidationRun`.
- **Границы FSD:**
  - `src/shared/lib/*` — только переиспользуемые утилиты/инфраструктура (кэш промптов, LLM-транспорт, единый парсер `costs`, валидатор словарей). Не тянет доменные фичи.
  - `src/features/<domain>/{config,lib,steps,types,scripts}` — бизнес-логика конкретной фичи (`pipeline`, `generation`, `validation`, `regeneration`, `punctuation`, новый сервис промптов, серверный слой агрегаций).
  - `src/app/api/*` — тонкие HTTP/SSE-обработчики, делегирующие логику в `src/features/*`.
  - Клиентская часть `src/features/pipeline-run/{model,api,ui}` не импортирует Prisma/серверные модули напрямую (сохраняем текущее разделение `server/run-from-db.ts` vs `model/from-db.ts`).

---

## 4. Требования к организации кода

- **Типы и интерфейсы:** размещать строго в предназначенных для них файлах проекта (`types.ts`, `*.types.ts`, `events.ts`, `model/types.ts`) — не размазывать интерфейсы по оркестраторам и роутам.
- **Конфигурация отдельно от бизнес-логики:** константы, реестры имён/путей файлов промптов, таймауты, пороги Stale Sweep — только в `config/*.config.ts` или `src/config/*`.
- **Без лишнего дробления:** расширять существующие модули (`pipeline-run.ts`, `persist-validation.ts`, `draft-judge.ts`, `run-from-db.ts`), а новые подмодули создавать только там, где появляется реально новая зона ответственности (единый сервис `PromptRevision` и серверный слой агрегации статистики).

---

## 5. Требования к комментариям

- Писать комментарии **только для неочевидных решений, инвариантов и границ**, например:
  - почему номер следующей ревизии считается через `MAX(version) + 1` под `FOR UPDATE`, а не `active + 1`;
  - почему «откат на 1 шаг» идёт строго на `baseVersion`, а не `version - 1`;
  - почему `onCost` не приводит к двойному сложению между `chatText` и `chatWithFallback`;
  - почему `ValidationRun.costs` и `ValidationRun.stepErrors` не дублируются в `PipelineRun`;
  - почему в `GET /api/validation` и `run-from-db.ts` обязателен фильтр `targetKind: "generated"`.
- **Не комментировать** очевидные действия и не пересказывать код словами.

---

## 6. Минимальное тестирование (в самом конце реализации)

Не раздувать тестовую инфраструктуру — только обязательная проверка сборки и ключевых граничных случаев:
1. **Штатная проверка проекта:** `npm run typecheck`, `npm run test:generation`, `npm run test:pipeline`, `npm run test:validation`, `npm run test:regeneration`.
2. **Минимальные точечные unit-тесты на критические инварианты Этапа 0:**
   - **Промпты (`PromptRevision`):** сценарий `v7 → v8 → rollback на v7 → v9 (проверка MAX+1 и baseVersion=7) → rollback на шаг назад попадает в v7 (пропуская v8)`; no-op при совпадении `contentHash` (`trim`/`\r\n`); блокировка сида при совпадении `.md` с откатаной `v8`.
   - **Цены (`costs`):** обратно совместимый нормализатор `StepCostsMap` (плоское число vs `StepCostEntry`, одинаково для `PipelineRun.costs` и `ValidationRun.costs`); совмещение `PipelineRun.costs` + `sumStepCosts(validationRun.costs)` (и fallback для старых прогонов); отсутствие двойного сложения `onCost` при обрыве/фоллбеке.
   - **Ошибки и строгость:** падение `Validation` / `Regeneration` переводит `PipelineRun` в `failed` (без дублирования деталей валидации в `PipelineRun.stepErrors`), падение `Punctuation` сохраняет `finalBody` и пишет `fatal: false`.
3. **Смок-проверка миграции по `DB_MIGRATIONS.md`:** `prisma validate` → применение миграции → `create`/`findUnique`/`delete` тестовой строки без оставления мусора.

---

## 7. Документация — НЕ входит в задачи реализации

- Во время реализации Этапа 0 **не создавать и не обновлять** README, feature-заметки, `PROJECT_MAP.md` и прочую документацию — она обновляется отдельным проходом после реализации и рефакторинга.
