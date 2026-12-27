> **Статус: НЕ РЕАЛИЗОВАНО (план реализации для исполнителя, создан 27.12.2026).**
> **Подэтап 2B** в системе [StatisticsPlan.md](./StatisticsPlan.md) / [LearningPlan.md](../LearningPlan.md).
> **Предусловие:** Подэтап 2A ([StatisticsPlanA.md](./StatisticsPlanA.md)) должен быть полностью реализован и проверен — в БД уже есть `PipelineRun.promptConfigHash`, строгие `StepCostEntry` (`cost / goodCost / wastedCost`) и строгие `StepErrorEntry` с обязательным `code: ErrorCode`. Никаких legacy-адаптеров для старых данных писать не нужно.

---

# План реализации 2B — Движок статистики, роллапы, API, `localStorage`-кэш и живой UI

## 1. Контекст проекта (что изучить перед началом)

Перед началом работы необходимо изучить следующие модули проекта:

### БД и миграции
- `prisma/schema.prisma` — актуальные таблицы `PipelineRun` (с `promptConfigHash`, `source`, `modelProfile`, `type`, `status`, `costs`, `stepErrors`, `durationMs`, `finalTitle`, `finalBody`), `RetrievalBundle`, `EvalRun`, `GeneratedPost`, `DraftJudge` (`winnerAngleId`, `winnerInstruction`), `ValidationRun` (`targetKind = "generated"`, `verdict`, `checks`, `summary`, `costs`, `stepErrors`, `durationMs`), `RegenerationRun` (`status`, `mode`, `usedFullBundle`, `diff`), `PunctuationRun` (`status`, `errorCount`, `score`, `durationMs`), `Chunk`, `PromptRevision`.
- `docs/DB_MIGRATIONS.md` — обязательный ручной протокол миграций через `migrate diff` → `pg` → `_prisma_migrations` → `prisma generate`.
- `src/db/prisma.ts` и `src/shared/lib/net/db-retry.ts` — синглтон `prisma`, `withDbRetry()` (оборачивать транзакции синхронизации целиком, не отдельные запросы внутри транзакции).

### Общие контракты (результат Подэтапа 2A) и авторизация
- `src/shared/lib/error-codes.ts` (или `src/shared/lib/error-codes/`) — `ErrorCode`, `ErrorGroup`, `ERROR_CATALOG` (используется и на бэкенде, и на фронте для лейблов/групп/цветов ошибок).
- `src/shared/lib/costs.ts` и `src/shared/lib/step-errors.ts` — строгие контракты `StepCostEntry` (`cost`, `goodCost`, `wastedCost`), `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS`, `MERGED_COST_STEPS`, `StepErrorEntry`.
- `src/features/pipeline/lib/zombie-guard.ts` — `maybeSweepStaleRuns()` (вызывается в начале `updateStatistics()` до проверки маркера свежести).
- `src/shared/lib/auth/server.ts` и `src/proxy.ts` — текущая проверка сессии (`getServerSession()`, `requireDevSession()`). Для `/api/studio/*` требуется доступ обеим ролям (`user` и `dev`), поэтому рядом с `requireDevSession()` нужно добавить `requireStudioSession()`.

### Существующий слой аналитики и UI-макет вкладки «Статистика»
- `src/features/analytics/server/aggregations.ts` и `src/features/analytics/types/analytics.types.ts` — базовый черновик агрегаций из Этапа 0 (понять текущие сигнатуры и `listPipelineRuns`, решить судьбу модуля: развить в полноценный модуль статистики или заменить единым `src/features/statistics/` без дублирования).
- `src/app/studio/stats/page.tsx` — входная страница User Studio.
- `src/features/studio/ui/stats/*` (`StatsView.tsx`, `KpiRow.tsx`, `SpendSection.tsx`, `ReliabilitySection.tsx`, `QualitySection.tsx`, `InventorySection.tsx`, `ReservedSection.tsx`) — существующий визуальный каркас на моках в стиле «Editorial Studio».
- `src/features/studio/ui/common/*` (`StudioCard.tsx`, `StudioPageHeader.tsx`, `PillTabs.tsx`, `DemoBadge.tsx`) и `src/features/studio/lib/format.ts` — переиспользуемые UI-примитивы и форматтеры (`formatUsd`, `formatDuration`).
- `src/features/studio/model/stats.types.ts` и `src/features/studio/mocks/stats.mock.ts` — текущие типы и моки (понять, что заменяется на реальные типы и удаляется).
- `src/features/pipeline-run/model/store.ts` — принятый в проекте паттерн клиентского стора (`useSyncExternalStore` + `localStorage`), на который нужно опереться при создании клиентского стора статистики.
- `src/app/globals.css` и `package.json` — дизайн-токены темы (`bg-surface`, `bg-surface-2`, `text-ink`, `text-primary`, `divide-line`, светлая и белая темы) и список установленных зависимостей (для выразительных диаграмм планируется подключить специализированную библиотеку графиков, например `recharts`, с проверкой совместимости с React 19).

### Типы доменных JSON-полей, которые будет читать роллап-билдер
- `src/features/validation/Validation/steps/checkers/types.ts` — `CheckerEntry` (`checkerId`, `score`, `issues[].agreedByBoth`, `droppedQuotes`).
- `src/features/validation/Validation/steps/synthesizer/types.ts` — `ValidationSummary` (`degraded`, `inputCount`, `issues[]` с `checkers`, `severity`, `agreedByBoth`, `reason`).
- `src/features/regeneration/types/regeneration.types.ts` — `RegenerationDiff` (`antiCountBefore`, `antiCountAfter`, `editRatio`).

---

## 2. Поток работ и поведение системы (Flow)

### Шаг 1. Схема БД (2 таблицы: `StatsDailyRollup` и `StatsSyncState`)

В `prisma/schema.prisma` добавить 2 модели и применить миграцию по протоколу `docs/DB_MIGRATIONS.md`:

1. **`StatsDailyRollup`** — разреженный дневной агрегат завершённых прогонов (`status IN ('generated', 'failed')`). Строка создаётся только для реально встретившихся комбинаций:
   - **Ключ уникальности:** `(bucketDate @db.Date, source: RunSource, modelProfile: String, pillar: PostType)` (если `PipelineRun.modelProfile === null`, писать `"unknown"`). Индексы: `(source, bucketDate)` и `(bucketDate)`.
   - **Скалярные счётчики прогонов:** `totalRuns`, `generatedRuns`, `failedRuns`, `zombieRuns` (прогон содержит ошибку с `code === "timeout_zombie"`).
   - **Скалярные деньги (USD):** `totalCost`, `goodCost`, `wastedCost`, `failedRunCost` (полная сумма `totalCost` прогонов со статусом `failed`), `retryWasteCost` (`wastedCost` внутри прогонов со статусом `generated`), `reworkCost` (сумма шагов `validation` + `regeneration`).
   - **Скорость:** `durationSumMs` (`BigInt`), `durationCount` (`Int`), `durationsMs` (`Json` — массив чисел `number[]` для точного расчёта `p50`/`p95` при суммировании любого периода 7/30/90 дней).
   - **6 аддитивных JSON-полей:**
     - `stepsJson`: разбивка по 7 шагам `pipeline` и 7 подэтапам `validation` (`runs`, `cost`, `goodCost`, `wastedCost`, `attempts`, `fallbacks`, `durationSumMs`, `durationCount`).
     - `modelsJson`: словарь по фактическому имени модели (`calls`, `cost`, `goodCost`, `wastedCost`, `attempts`, `fallbacks`, `errorsTotal`, `errorsFatal`, `errorCodes`, `durationSumMs`, `durationCount`).
     - `pipelineErrorsJson` и `validationErrorsJson`: строго раздельные словари (`total`, `fatal`, `nonFatal`, `byCode`, `byStep` с вложенным `byCode`).
     - `qualityJson`: `verdicts` (`pass/warn/fail/none`), `checkers` (5 чекеров: `scoreSum`, `scoreCount`, `issuesTotal`, `agreedByBothCount`, `droppedQuotesSum`), `synthesizer` (`runs`, `degradedCount`, `inputIssuesSum`, `finalIssuesSum`), `topIssues` (счётчик нормализованных кодов маркеров `M01..M22`, `C01..C08` и `checker:severity`), `eval` (`count`, `errorCount`, суммы 4 шкал + `composite`), `bundle` (`count`, `truncatedCount`), `draftAngles` (`winnerAngleId → { wins, instruction }`), `regeneration` (`done`, `skipped`, `failed`, `surgical`, `deep`, `usedFullBundle`, `antiDeltaSum`, `antiDeltaCount`, `editRatioSum`, `editRatioCount`), `punctuation` (`done`, `clean`, `failed`, `errorCountSum`, `scoreSum`, `scoreCount`, `durationSumMs`, `durationCount`).
     - `promptConfigsJson`: словарь по `promptConfigHash` (`runs`, `generated`, `failed`, `totalCost`, `goodCost`, `wastedCost`, `durationSumMs`, `durationCount`, `verdicts`, `checkerScoreSum`, `checkerScoreCount`, `topIssues`, `firstRunAt`, `lastRunAt`, `sampleRunId`).
2. **`StatsSyncState`** — всегда 1 глобальная строка (`id = "global"`):
   - Версия схемы расчёта и клиентский токен кэша: `rollupSchemaVersion` (инкремент версии форсирует автоматический полный rebuild), `syncToken` (короткий хэш, меняющийся при любом реальном обновлении данных), `lastSyncedAt`.
   - Маркер свежести `PipelineRun` (строго среди `status IN ('generated', 'failed')`): `lastRunId`, `lastTerminalUpdatedAt`, `terminalRunsCount`.
   - Снапшот базы чанков: `chunksFingerprint` + `inventorySnapshot` (`Json?`).
   - Снапшот ревизий промптов: `revisionsFingerprint` + `promptRevisionsSnapshot` (`Json?`).

> **Принцип разделения:** статистика **не вызывается** из `runPipeline`. Всё обновление идёт исключительно через отдельный серверный модуль статистики по запросу.

---

### Шаг 2. Бэкенд как самостоятельный подэтап (`src/features/statistics/`)

Построить серверную часть как **отдельный самостоятельный подэтап** по тем же архитектурным принципам FSD, что уже приняты в `retrieval`, `validation`, `regeneration` и `punctuation`: чёткое разделение на `config/` (константы, пороги, регулярки), `types/` (все контракты), `steps/` или `lib/` (чистые шаги сборки и слияния бакетов), `server/` (персистенция, снапшоты, единый оркестратор `updateStatistics()` и функции чтения) и `index.ts` (публичный фасад подэтапа). Модуль `src/features/analytics/` после переноса `listPipelineRuns` либо перевести на реэкспорт из `statistics`, либо удалить мёртвые функции, чтобы не было двух конкурирующих источников аналитики.

#### 2.1. Конфигурация и типы (`config/`, `types/`)
- В `config/` вынести: `ROLLUP_SCHEMA_VERSION`, `STATS_PERIODS`, `WEEKLY_CRON_TARGET_RUNS = 21`, `MONTHLY_CRON_TARGET_RUNS = 90`, `FRESH_DEPLETION_THRESHOLD = 0.7`, `WEEKLY_APPROVED_POSTS = 7`, regex-правила нормализации маркеров `M01..M22` / `C01..C08` (с приведением кириллицы/латиницы `М→M`, `С→C`), лейблы шагов и пилларов.
- В `types/` вынести все контракты роллапов, снапшотов, фильтров, ответов API и данных диаграмм.

#### 2.2. Сборщик дневных бакетов (`lib/rollup-builder.ts` — чистая функция без БД)
- **Вход:** массив завершённых `PipelineRun` за выбранные даты вместе с дочерними полями (`bundle.truncated`, `eval`, `post.draftJudge.{winnerAngleId, winnerInstruction}`, последний `validations[0]` с `targetKind = "generated"`, последний `regenerations[0]`, последний `punctuations[0]`).
- **Логика для каждого прогона:**
  1. Определяет ключ бакета: UTC-дата `createdAt` (`YYYY-MM-DD`), `source`, `modelProfile ?? "unknown"`, `type` (пиллар).
  2. Извлекает `PipelineRun.costs` (7 шагов) и `ValidationRun.costs` (7 подэтапов) строгими парсерами `costs.ts` — суммирует `totalCost`, `goodCost`, `wastedCost`, `reworkCost` (`validation` + `regeneration`), а также `failedRunCost` (если `status === "failed"`) и `retryWasteCost` (если `status === "generated"`).
  3. Заполняет `stepsJson` (отдельно `pipeline` и `validation`) и `modelsJson`:
     - для `drafts` при наличии `slots["1"|"2"|"3"]` в `modelsJson` учитывать каждый слот с его фактической `model`;
     - для x2-чекеров, где в `ValidationRun.costs[checker].model` записано `"modelA + modelB"`, разделить пару по `" + "` (если 2 разные модели — распределить вызов и долю стоимости 50/50 между обеими моделями, если одинаковые — записать на одну модель), а ошибки из `ValidationRun.stepErrors` атрибутировать на конкретную `entry.model` упавшего слота.
  4. Строго раздельно агрегирует `PipelineRun.stepErrors` в `pipelineErrorsJson` и `ValidationRun.stepErrors` в `validationErrorsJson` (по `code` и по `step`/`subStep`). Наличие ошибки с `code === "timeout_zombie"` инкрементит `zombieRuns`.
  5. Агрегирует `qualityJson`: вердикты, 5 чекеров (`score`, `issues.length`, количество находок с `agreedByBoth === true`, `droppedQuotes`), синтезатор (`degraded`), извлечённые коды проблем `topIssues` из `summary.issues[]`, `eval`, `bundle.truncated`, `draftAngles` (`winnerAngleId` + `winnerInstruction`), `regeneration` (включая `antiCountAfter - antiCountBefore` и `editRatio`), `punctuation`.
  6. Обновляет `promptConfigsJson[promptConfigHash]` (при `null` ключ `"unknown"`), фиксируя `firstRunAt`, `lastRunAt` и `sampleRunId`.
- **Выход:** массив готовых бакетов для записи в `StatsDailyRollup`.

#### 2.3. Снапшоты базы чанков и ревизий (`server/snapshots.ts`)
- **`computeChunksFingerprint()` и `buildInventorySnapshot()`:**
  - Fingerprint: 1 лёгкий агрегатный SQL по `Chunk` (`COUNT(*)`, `SUM("useCount")`, `ROUND(SUM(depletion)::numeric, 4)`, `MAX("lastUsedAt")`, `COUNT(*) FILTER (WHERE "isHumanFinal")`).
  - При изменении fingerprint собирает `inventorySnapshot`:
    - сводка по 6 типам чанков (`total`, `avgDepletion`, `availableCount`, для `best` — отдельно исходные и `isHumanFinal`);
    - запас свежего ядра (`type IN ('case', 'knowledge')`, `depletion <= 0.7`, `cooldownUntil IS NULL OR cooldownUntil <= now()`) по 4 пилларам (`pillar` в `Chunk` — JSON-массив, проверять вхождение пиллара) + расчёт ориентировочного Runway в неделях;
    - топ-10 наиболее используемых / изношенных чанков ядра (`id`, `type`, `topic`, `useCount`, `depletion`).
- **`computeRevisionsFingerprint()` и `buildPromptRevisionsSnapshot()`:**
  - Fingerprint: 1 лёгкий запрос по `PromptRevision` (`COUNT(*)`, `MAX("createdAt")`, суммарная длина `switchEvents`) + количество активных привязок в `PromptGenerationsFiles` / `ValidationFiles`.
  - При изменении собирает `promptRevisionsSnapshot`: компактная лента событий изменений и откатов (`registry`, `name`, `version`, `baseVersion`, `changeSource`, `comment`, дата, `switchEvents`) для вертикальных маркеров на графиках тренда + текущие активные версии 32 файлов. Тексты промптов и тяжёлые `diffFromPrev` в снапшот не кладутся (подгружаются точечно при сравнении хэшей).

#### 2.4. Движок ленивой синхронизации `updateStatistics()` (`server/sync.ts`)
- **Защита от параллельных запусков:** дедупликация в памяти процесса (`inFlightPromise`) + `pg_try_advisory_xact_lock` внутри транзакции записи.
- **Поток выполнения:**
  1. Вызвать `maybeSweepStaleRuns()` — зависшие прогоны старше 70 минут закрываются в `failed` до проверки маркера.
  2. Одним SQL-запросом по `PipelineRun WHERE status IN ('generated', 'failed')` получить текущую тройку `(lastRunId, terminalRunsCount, lastTerminalUpdatedAt)` + параллельно получить `chunksFingerprint`, `revisionsFingerprint`, текущую строку `StatsSyncState(id = "global")` и счётчик активных прогонов (`status IN ('pending', 'retrieved', 'evaluated')` по `source`).
  3. **Проверка точного равенства маркеров:**
     - `runsFresh`: `state != null`, `state.rollupSchemaVersion === ROLLUP_SCHEMA_VERSION`, `state.lastRunId === cur.lastRunId`, `state.terminalRunsCount === cur.terminalRunsCount`, `state.lastTerminalUpdatedAt?.getTime() === cur.lastTerminalUpdatedAt?.getTime()`.
     - `chunksFresh`: `state?.chunksFingerprint === curChunksFingerprint && state?.inventorySnapshot != null`.
     - `revisionsFresh`: `state?.revisionsFingerprint === curRevisionsFingerprint && state?.promptRevisionsSnapshot != null`.
  4. **Если все 3 флага `true`** → мгновенный возврат `{ updated: false, syncToken: state.syncToken, lastSyncedAt: state.lastSyncedAt, activeRunsBySource }`.
  5. **Если `runsFresh === false`:**
     - определить режим пересчёта:
       - *полный rebuild*, если `state === null`, изменилась `rollupSchemaVersion` или `cur.terminalRunsCount < state.terminalRunsCount` (было удаление прогонов);
       - *инкрементальный (Dirty-Bucket Recompute)* в штатном случае: найти `DISTINCT DATE("createdAt" AT TIME ZONE 'UTC')` для завершённых прогонов с `"updatedAt" > state.lastTerminalUpdatedAt` (обычно 1–2 даты).
     - загрузить все завершённые `PipelineRun` (+ нужные поля дочерних таблиц, без тяжёлых текстов `context`/`prompt`/`body`/`oldText`) строго за выбранные даты и прогнать через `rollup-builder.ts`.
  6. Если `chunksFresh === false` → собрать новый `inventorySnapshot`; если `revisionsFresh === false` → собрать новый `promptRevisionsSnapshot`.
  7. В одной транзакции (обёрнутой в `withDbRetry`):
     - при полном rebuild: очистить `StatsDailyRollup` и вставить новые бакеты; при инкрементальном: удалить старые строки `StatsDailyRollup` за грязные даты и вставить свежие;
     - обновить `StatsSyncState` новым `syncToken`, новыми маркерами и обновлёнными снапшотами.
  8. Вернуть `{ updated: true, updatedDays, syncToken, lastSyncedAt, activeRunsBySource }`.
- Дополнительно сделать CLI-скрипт `npm run stats:rebuild` (принудительный полный rebuild роллапов и снапшотов).

#### 2.5. Суммирование за период и серверные запросы (`lib/rollup-merger.ts`, `server/queries.ts`)
- **`mergeRollupRows(rows)` (чистая функция):**
  - Принимает отфильтрованные строки `StatsDailyRollup` (уже отсечённые SQL по `bucketDate`, `source`, `modelProfile`, `pillar`).
  - Складывает все скалярные счётчики, `stepsJson`, `modelsJson`, `pipelineErrorsJson`, `validationErrorsJson`, `qualityJson`, `promptConfigsJson`, склеивает `durationsMs` и сортирует их для точных `p50`/`p95`.
  - Строит дневной тренд (группировка по `bucketDate`, при периодах 90d/all возможна группировка по неделям) с разделением трат на `goodCost` и `wastedCost`.
  - Считает производные метрики:
    - `%` доли бюджета каждого из 7 шагов пайплайна и 7 подэтапов валидации;
    - соотношение `%` `goodCost` / `retryWasteCost` / `failedRunCost` / `reworkCost`;
    - эффективная цена 1 успешного поста (`totalCost / generatedRuns`), средняя цена (`(totalCost - failedRunCost) / generatedRuns`), прогноз недели (`×21`) и месяца (`×90`);
    - `Success Rate %`, `fallbackRate %`, среднее `attempts`, доли и частоты кодов ошибок отдельно по `Pipeline` и `Validation`;
    - радар моделей с разбивкой по `modelProfile` (для свитчера `Все | Base | Gemini | ClaudeHub` отдавать как общую карту моделей, так и сгруппированную по профилям — либо фильтровать уже отданным списком на клиенте, чтобы переключение свитчера было мгновенным без запроса!);
    - по 5 чекерам: `avgScore` и `agreedByBothPct`; по `DraftJudge`: процентное соотношение побед (`winRatePct`) каждой инструкции с текстом `instruction`; по `EvalRun`: средние 4 шкалы + `composite`; по `Regeneration`/`Punctuation`: распределения и средние дельты;
    - сводку по `promptConfigHash` (отсортирована по `lastRunAt DESC`).
  - Для режима **`summary` (`Общий`)**: дополнительно формирует компактное сравнение 3 контуров (`cron` vs `dev` vs `calibration`: доля бюджета %, прогоны, `Success Rate`, `wasted + failed $`).
- **Запросы `server/queries.ts`:**
  - `getStatsDashboard(params)` — читает нужные строки `StatsDailyRollup`, вызывает `mergeRollupRows`, приклеивает готовые `inventorySnapshot` и `promptRevisionsSnapshot` из `StatsSyncState` (обрезая маркеры ревизий по выбранному периоду), и для подробных режимов `cron`/`dev` добавляет 1 лёгкий запрос последних 10 записей с ошибками (`PipelineRun` + `ValidationRun` с непустыми `stepErrors` за срез — для быстрого перехода в `/dev`). Если строк роллапов `0`, возвращает структуру с нулями и `isEmpty: true`.
  - `getPromptConfigComparison(hashA, hashB)` — по `sampleRunId` обоих хэшей читает их `promptSnapshot` из `PipelineRun`, находит изменившиеся файлы из 32 и подтягивает релевантные `PromptRevision` (включая `diffFromPrev`, `comment`, `changeSource`).
  - `listStatisticsRuns(params)` — постраничный реестр `PipelineRun` (фильтры: `source` под режим, `period`, `pillar`, `modelProfile`, `status`, `errorCode`, `promptConfigHash`, поиск по заголовку/теме/якорю, `page`/`limit`), с merged стоимостью (`total` + `wasted`), вердиктом валидации, статусами регенерации и пунктуации.
  - `getRunPreview(runId)` — отдача `finalTitle`, `finalBody`, метаданных и ошибок для модального предпросмотра из реестра.

---

### Шаг 3. Авторизация и API-роуты (`src/app/api/studio/stats/*`)

1. В `src/shared/lib/auth/server.ts` добавить `requireStudioSession()` по аналогии с `requireDevSession()`: пропускает валидную сессию с ролью `user` или `dev`, возвращает `401` / `503` при отсутствии/ошибке конфигурации.
2. Создать тонкие Route Handlers (вся логика в `src/features/statistics/`):
   - `POST /api/studio/stats/update` — запускает `updateStatistics()`, возвращает `{ updated, syncToken, lastSyncedAt, activeRunsBySource }`.
   - `GET /api/studio/stats/dashboard` — принимает `mode=cron|dev|summary`, `period=7d|30d|90d|all|custom`, `from`, `to`, `pillar`, `profile`, `includeCalibration=0|1`; возвращает готовый payload дашборда + `syncToken`.
   - `GET /api/studio/stats/prompt-compare` — принимает `hashA`, `hashB`; возвращает отличия промптов и `diffFromPrev`.
   - `GET /api/studio/stats/runs` — пагинированный реестр прогонов.
   - `GET /api/studio/stats/runs/[id]/preview` — предпросмотр `finalTitle` / `finalBody` прогона.

---

### Шаг 4. Клиентский стор, 4-шаговый цикл обновления, дизайн и диаграммы (`src/features/studio/`)

#### 4.1. Клиентский стор, API-клиент и `localStorage`-кэш
Разнести логику фронта по принятому в проекте паттерну (`useSyncExternalStore` + `localStorage`, как в `src/features/pipeline-run/model/store.ts`), не смешивая загрузку, кэширование и рендер в одном компоненте:
- `src/features/studio/api/stats.api.ts` — чистый API-клиент с 1 функцией запуска пересчёта (`requestStatisticsUpdate()`) и функциями получения готовых срезов (`fetchStatsDashboard()`, `fetchStatsRuns()`, `fetchRunPreview()`, `fetchPromptCompare()`).
- `src/features/studio/lib/stats-cache.ts` — версионированный кэш `localStorage` (`cf.studio.stats.v1`, до 12 записей фильтров, безопасный `try/catch` на `QuotaExceededError` / SSR).
- `src/features/studio/model/stats.store.ts` — единый внешний стор (`useSyncExternalStore`): хранит активный режим (`cron | dev | summary`), фильтры (`period`, `pillar`, `profile`, `includeCalibration`), фазу цикла (`idle | syncing | loading | ready | error`), `syncToken`, `lastSyncedAt`, `activeRunsBySource`, данные дашборда и текущую страницу реестра прогонов.

**Строгий 4-шаговый цикл взаимодействия фронт ↔ бэк (при открытии `/studio/stats`, после F5 и по кнопке «Обновить»):**
1. **Запрос сделать:** фронт (стор) поднимает мгновенное состояние из `localStorage` (если есть кэш под текущий фильтр — экран отрисовывается сразу) и вызывает **одну функцию/ручку** `POST /api/studio/stats/update`.
2. **Бэк делает:** на сервере единый оркестратор `updateStatistics()` сам проверяет свежесть всех 3 маркеров (`PipelineRun`, `Chunk`, `PromptRevision`), при необходимости пересчитывает грязные дни в `StatsDailyRollup` и обновляет снапшоты в `StatsSyncState`, возвращая `{ updated, syncToken, lastSyncedAt, activeRunsBySource }`.
3. **Запрос на получение:** стор сравнивает `response.syncToken` с кэшированным `syncToken`:
   - если токен совпал и кэш под активный фильтр уже есть в `localStorage` → повторные GET-запросы **не отправляются** (обновляются только `lastSyncedAt` и `activeRunsBySource`);
   - если `syncToken` изменился (или под новый выбранный фильтр в кэше нет данных) → при смене `syncToken` устаревший кэш очищается, и стор делает запрос на получение готовых данных (`GET /api/studio/stats/dashboard`, а при открытом/видимом реестре — `GET /api/studio/stats/runs`).
4. **Обновление UI:** стор сохраняет полученные данные в состояние и в `localStorage` под актуальным `syncToken`, а подписанные UI-компоненты и диаграммы реактивно обновляются.

#### 4.2. Обновление визуального дизайна, типографики и декомпозиция компонентов (`src/features/studio/ui/stats/`)
Поверх существующего каркаса `Editorial Studio` освежить визуальную подачу и разнести экран на чистые переиспользуемые компоненты:
- **Типографика и дизайн текста:** усилить визуальную иерархию — выразительные заголовки секций и карточек (Spectral / display), чёткие акцентные KPI-числа с `tabular-nums`, контрастные и аккуратные подписи осей, легенд и бейджей (без мелкого нечитаемого текста и перегруза), полная поддержка обеих тем (`light` и `[data-theme="white"]` из `globals.css`).
- **Декомпозиция UI:**
  - `ui/stats/StatsView.tsx` — тонкий контейнер-композиция, читающий состояние из `stats.store.ts`;
  - `ui/stats/StatsControls.tsx` + `ui/stats/StatsAnchorNav.tsx` — верхний переключатель 3 режимов, фильтры, статус свежести + кнопка «Обновить» и липкая якорная навигация;
  - `ui/stats/charts/*` — изолированные переиспользуемые компоненты диаграмм на базе специализированной библиотеки графиков (см. ниже);
  - `ui/stats/sections/*` — отдельные секции (`SummaryOverviewSection`, `EconomicsSection`, `ReliabilitySection`, `ModelRadarSection`, `QualitySection`, `PromptCompareSection`, `InventorySection`, `RunsRegistrySection`, `ReservedSection`);
  - модальные окна/панели для предпросмотра `finalBody` и сравнения `promptConfigHash` (`diffFromPrev`).
- **Верхняя панель управления:**
  - Переключатель 3 режимов (`PillTabs`): **`Cron`** (подробно) | **`Dev`** (подробно, рядом компактный чекбокс «+ calibration») | **`Общий`** (кратко).
  - Фильтры: период (`7d | 30d | 90d | all | свой диапазон`), пиллар (`Все | PROOF | METHOD | TRUST | HUMAN`, только в `Cron`/`Dev`), профиль (`Все | Base | Gemini | ClaudeHub`, только в `Cron`/`Dev`), бейдж свежести + кнопка «Обновить» + бейдж активных прогонов в работе (если > 0).
  - **Липкая якорная мини-навигация** (в подробных режимах `Cron` и `Dev`): `Экономика · Ошибки и модели · Качество и промпты · База чанков · Все прогоны · Обучение` — плавный скролл к `<section id="...">` на единой прокручиваемой странице.
- **Пустое состояние:** если `dashboard.isEmpty === true` (например, в `Cron` до запуска Этапа 5), показать аккуратную карточку-заглушку («Прогонов в этом режиме пока нет»), при этом секция «База чанков» из `inventorySnapshot` остаётся видимой.
- **Режим `Общий` (кратко):**
  - 4 верхних KPI (общие $, потери `wasted + failed $`, всего прогонов, общий Success Rate);
  - сравнительный блок контуров (`Cron` vs `Dev` vs `Calibration`): **круговая/кольцевая диаграмма (Pie/Donut)** долей бюджета (%) + компактная таблица + быстрые кнопки перехода в `Cron` / `Dev`;
  - компактный дневной график общих трат;
  - краткая карточка запаса базы чанков и минимального Runway.
- **Подробные режимы `Cron` и `Dev` — чёткие и выразительные диаграммы на базе специализированной библиотеки (`recharts` или совместимого с React 19 аналога):**
  - вместо примитивных CSS-полосок использовать полноценную библиотеку графиков с чёткими осями, сеткой, контрастной палитрой в токенах «Editorial Studio», подписями значений и интерактивными кастомными тултипами при наведении;
  1. **Экономика и потери (`#economics`):**
     - KPI-ряд (общие $, `goodCost` vs `wastedCost`, средняя и эффективная цена, прогноз недели ×21 / месяца ×90 для `Cron`, `Success Rate`, `avg / p50 / p95` скорости).
     - **Круговая / кольцевая диаграмма (Donut Chart) + чёткая легенда с `%` долями и `$` по этапам:** сразу видно, какой из 7 шагов пайплайна тратит больше всего бюджета, с переключателем/раскрытием `validation` на 7 подэтапов (`analyst`, 5 чекеров, `synthesizer`).
     - **Круговая или 100% стековая диаграмма структуры потерь (`%` и `$`):** `goodCost` vs `retryWasteCost` vs `failedRunCost` + индикатор доли переделки `reworkCost` (`validation + regeneration`).
     - **Комбинированный график тренда по дням (Composed Stacked Bar + Line Chart):** столбики расходов стеком (`goodCost` + `wastedCost`), линия кол-ва прогонов / скорости, вертикальные референс-линии дат изменений и откатов из `promptRevisionsSnapshot` с интерактивным тултипом.
  2. **Надёжность, раздельные ошибки и радар моделей (`#reliability`):**
     - Воронка статусов + счётчик `zombieRuns`.
     - **Две раздельные секции/вкладки ошибок — «Ошибки пайплайна» и «Ошибки валидации»:** чёткие горизонтальные столбчатые диаграммы по `ErrorCode` (названия, группы и цвета из `ERROR_CATALOG`, % от всех ошибок, стек `fatal` / `nonFatal`) + разбивка «Шаг × Код ошибки» + лента последних 10 сбоев со ссылкой на `/dev` (для роли `dev`).
     - **Радар моделей со свитчером `Все | Base (OpenRouter) | Gemini | ClaudeHub`:** наглядная таблица с графическими индикаторами (`% ошибок`, `% фоллбеков`, доля `wastedCost %`, топ-коды ошибок, среднее `attempts`, средняя длительность и цена вызова).
     - Компактные диаграммы долей пост-обработки: `Regeneration` (`done / skipped / failed`, круговая/долевая `surgical vs deep`, дельта `antiCount`, `editRatio`) и `Punctuation` (`done / clean / failed`, средний `score`, `errorCount`, `durationMs`).
  3. **Качество, чекеры, инструкции драфтов и эффект промптов (`#quality`):**
     - **Круговая диаграмма общих вердиктов (`pass / warn / fail`)** + **100% stacked-бары вердиктов по 4 пилларам**.
     - **Парная столбчатая диаграмма 5 чекеров валидации:** средний `score` и **`% согласия x2-ансамбля (agreedByBoth %)`** + карточка синтезатора (`degraded %`).
     - Горизонтальный рейтинг **Топ-10 маркеров** (`M01..M22`, `C01..C08`, `checker:severity`).
     - **Горизонтальная процентная диаграмма (или Donut + рейтинг) побед инструкций драфтов (`DraftJudge`):** для каждого `winnerAngleId` чётко показываются `%` побед, количество побед и сам текст `winnerInstruction` (реагирует на фильтр пиллара!).
     - Диаграмма 4 шкал `EvalRun` (0–3) + % обрезанных бандлов (`truncated`).
     - Сравнительная таблица профилей (`Base` vs `Gemini` vs `ClaudeHub`) и таблица сравнения **`promptConfigHash`** (выбор двух хэшей → запрос `GET /prompt-compare` → показ изменившихся файлов из 32 и их `diffFromPrev`).
  4. **База знаний и Runway (`#inventory`):** карточки по 6 типам чанков (для `best` — отдельно исходные и `isHumanFinal`), чёткие горизонтальные полосы Runway по 4 пилларам, топ-10 изношенных чанков.
  5. **Реестр прогонов (`#runs`):** пагинированная таблица с фильтрами (статус, `ErrorCode`, `promptConfigHash`, поиск), колонками `total / wasted $`, вердикта, статусов пост-обработки, кнопкой предпросмотра `finalBody` и (для роли `dev`) переходами в `/dev` и `/dev/compare`.
  6. **Слоты Этапов 3–6 (`#learning`):** сохранить переиспользуемый `ReservedSection.tsx` с каркасами будущих метрик копирайтера и самообучения.
- Удалить мок-файлы `src/features/studio/mocks/stats.mock.ts` и бейдж `DemoBadge` со страницы «Статистика» после переключения на реальные API.

---

## 3. Архитектурные требования, организация кода и комментарии

- **Границы FSD:**
  - Серверная логика статистики строится как самостоятельный подэтап в `src/features/statistics/` (по образцу `retrieval` / `validation` / `regeneration` / `punctuation`: `config/`, `types/`, `lib/`, `server/`, публичный фасад `index.ts`).
  - Клиентская часть разнесена в `src/features/studio/`: API-клиент (`api/stats.api.ts`), кэш (`lib/stats-cache.ts`), внешний стор на `useSyncExternalStore` (`model/stats.store.ts`), типы (`model/stats.types.ts`), изолированные диаграммы (`ui/stats/charts/*`) и секции (`ui/stats/sections/*`).
  - Route Handlers в `src/app/api/studio/stats/` остаются тонкими обёртками: проверка сессии (`requireStudioSession`), валидация query/body (Zod), вызов `src/features/statistics/server/*`, возврат JSON.
  - Переиспользовать `StudioCard`, `StudioPageHeader`, `PillTabs`, `formatUsd`/`formatDuration`, `ERROR_CATALOG`, `withDbRetry`, `maybeSweepStaleRuns` — не дублировать.
- **Организация типов и конфигов:**
  - Все типы и интерфейсы располагать строго в `src/features/statistics/types/` и `src/features/studio/model/stats.types.ts`.
  - Константы, пороги, регулярки маркеров и настройки периодов держать в `src/features/statistics/config/` отдельно от логики расчёта.
- **Комментарии:**
  - Комментировать **только** важные и неочевидные решения (логику точного равенства Watermark и грязных дат, advisory lock, правило сплита `"modelA + modelB"` в `modelsJson`, нормализацию кодов маркеров `М/M` и `С/C`, политику сброса `localStorage` по `syncToken`). Не комментировать тривиальные операции.

---

## 4. Явно обозначенные неопределённости (проверить перед стартом 2B)

- **Выбор и совместимость библиотеки диаграмм:** утверждено использование специализированной библиотеки диаграмм (ориентир — `recharts` последней версии с проверкой совместимости с React 19 и Next.js 16 в `package.json`, без конфликтов peerDependencies; если у `recharts` возникнут проблемы с React 19 — подобрать ближайший совместимый аналог с поддержкой Pie/Donut, Composed Bar+Line и кастомных тултипов).
- **Формат поля `Chunk.pillar`:** в БД `Chunk.pillar` хранится как `Json?` (массив строк/пилларов или одиночное значение у разных типов чанков). Перед написанием `buildInventorySnapshot()` сверить фактический формат `pillar` у `case` и `knowledge` в `src/scripts/chunking/{case,knowledge}/`.
- **Судьба `src/features/analytics/`:** проверить все импорты `@/features/analytics` в проекте (включая `before-learning.test.ts` и API) и либо перевести их на `@/features/statistics`, либо оставить тонкий реэкспорт, чтобы не сломать существующие потребители.

---

## 5. Минимальное тестирование (выполняется в конце Подэтапа 2B)

1. **Unit-тесты `rollup-builder` и `rollup-merger`:**
   - сборка бакета из 2–3 модельных прогонов (`generated`, `failed`, `zombie`) с проверкой: `totalCost = goodCost + wastedCost`, корректное разделение `pipelineErrorsJson` и `validationErrorsJson`, расчёт `agreedByBoth`, извлечение `M01..M22`/`C01..C08`, учёт `draftAngles` (`winnerAngleId` + `winnerInstruction`) и `promptConfigsJson`;
   - слияние нескольких дневных бакетов за период: точность сумм, процентов долей этапов, точных `p50`/`p95` по склеенным `durationsMs` и режима `summary` (`Cron` vs `Dev`).
2. **Тест синхронизации `updateStatistics()`:**
   - первый вызов строит роллапы и снапшоты (`updated: true`);
   - повторный вызов без изменений в БД делает быстрый выход (`updated: false`, `syncToken` не меняется);
   - добавление нового завершённого прогона пересчитывает только его дату (`updated: true`, новый `syncToken`), при этом незавершённый `pending`-прогон не вызывает пересчёт;
   - удаление прогона триггерит полный rebuild.
3. **Проверка API, кэша и UI:**
   - `requireStudioSession()`: `401` без сессии, `200` для `user` и `dev`;
   - пустое состояние режима `Cron` (0 прогонов → `isEmpty: true`, без `NaN`/`Infinity` в UI);
   - сверка итоговых сумм `StatsDailyRollup` против прямого SQL-запроса по `PipelineRun` на живой БД;
   - проверка в браузере: переключение `Cron / Dev / Общий`, работа якорной навигации, свитчера моделей, сравнения `promptConfigHash`, и сохранение `localStorage`-кэша при перезагрузке страницы (при неизменном `syncToken` повторные `GET /dashboard` не уходят);
   - `npm run typecheck` и `npm run build` проходят чисто.
