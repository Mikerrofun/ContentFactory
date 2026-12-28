---

**Дата:** 27.12.2026 (актуализировано 28.12.2026 после рефакторинга 2B)
**Теги:** #features #statistics #rollups #markers #cache #studio-ui #recharts
**Связанные документы:** [StatisticsPlanB.md](../plan/StatisticsPlanB.md) · [StatisticsPlanAFeature.md](./StatisticsPlanAFeature.md) · [StatisticsPlanBRefactoringFeature.md](../refactoring/StatisticsPlanBRefactoringFeature.md) · [StatisticsPlan.md](../StatisticsPlan.md) · [DB_MIGRATIONS.md](../../../../../DB_MIGRATIONS.md)

---

# Система статистики конвейера (Подэтап 2B)

## 1. Зачем

До реализации Подэтапа 2B вкладка `/studio/stats` работала на статических моках, а черновой серверный модуль `src/features/analytics/` пересчитывал агрегаты «на лету» из сырых таблиц на каждый запрос. При росте истории прогонов такой подход создавал три проблемы:

- повторное сканирование JSON-полей `PipelineRun` и `ValidationRun` на каждый заход в интерфейс замедляло загрузку и нагружало БД;
- не существовало единой витрины, связывающей тройную стоимость (`goodCost / retryWaste / failedRunCost`), раздельные потоки ошибок `Pipeline` vs `Validation` по `ErrorCode`, радар моделей по профилям, точные маркеры валидации `M01..M22` / `C01..C08`, победы углов `DraftJudge`, эффект `promptConfigHash` и запас базы знаний (`Runway`);
- при этом сбор аналитики не должен замедлять или ломать сам `runPipeline()`.

Подэтап 2B (включая рефакторинг 28.12.2026) решает задачу через ленивую систему дневных роллапов (`StatsDailyRollup`), лёгкий координатор синхронизации (`StatsSyncState`), прямое чтение компактных справочников (`Chunk`, `PromptRevision`), чистый серверный модуль `src/features/statistics/`, авторизованное API `/api/studio/stats/*`, клиентский кэш `localStorage` (`cf.studio.stats.v2`) с 3-минутным auto-cooldown и живой интерфейс User Studio в 3 режимах (`Cron`, `Dev`, `Общий`).

---

## 2. Где/что уже было

Реализация встроена поверх контрактов Этапа 0 (`BeforeLearning`), Этапа 1 (`FrontendSplit`) и Подэтапа 2A (`StatisticsPlanA`) без дублирования инфраструктуры:

- **Строгие контракты телеметрии (`src/shared/lib/costs.ts`, `src/shared/lib/step-errors.ts`, `src/shared/lib/error-codes/`):** переиспользуются `PIPELINE_COST_STEPS`, `VALIDATION_COST_STEPS`, `normalizeStepCostsMap()`, `sumStepCostBreakdown()`, `mergePipelineAndValidationCosts()`, `roundUsd()`, `normalizeStepErrors()`, `ERROR_CATALOG`, `isValidErrorCode()`.
- **Хэш конфигурации промптов (`PipelineRun.promptConfigHash`, `PipelineRun.promptSnapshot`):** используется для группировки когорт промптов и диффа изменившихся файлов через `PromptRevision`.
- **Защита от зависших прогонов (`src/features/pipeline/lib/zombie-guard.ts`):** `maybeSweepStaleRuns()` вызывается в начале `updateStatistics()` и `listPipelineRuns()`, чтобы «зомби-прогоны» закрывались до проверки Watermark.
- **Устойчивость БД (`src/shared/lib/net/db-retry.ts`, `db-transient.ts`):** `withDbRetry()` оборачивает транзакцию записи роллапов целиком, а чистый `isTransientDbError()` вынесен в `db-transient.ts` (без `node:async_hooks`), чтобы `error-codes` безопасно попадал в клиентский бандл.
- **Авторизация (`src/shared/lib/auth/server.ts`, `src/features/auth/model/use-session.ts`):** добавлен хелпер `requireStudioSession()` (пускает `user` и `dev`), а роль `dev` на клиенте читается из кэшированного `useSession()`.
- **Замена старого модуля `analytics`:** черновик `src/features/analytics/` удалён целиком; `/api/runs` переведён на `listPipelineRuns()` из `src/features/statistics/server/queries.ts`.

---

## 3. Архитектура

Система построена как 4 строго разделённых слоя по границам FSD. Статистика полностью изолирована от `runPipeline()` — пайплайн не знает о таблицах `StatsDailyRollup` и `StatsSyncState`.

```text
Statistics Subsystem (2B)
├── [1] Database Layer (prisma/schema.prisma)
│   ├── StatsDailyRollup      — разреженные дневные агрегаты (date × source × modelProfile × pillar)
│   └── StatsSyncState        — 1 строка "global": Watermark + chunksFingerprint + revisionsFingerprint + syncToken
│
├── [2] Domain & Server Layer (src/features/statistics/)
│   ├── config/
│   │   ├── statistics.config.ts  — ROLLUP_SCHEMA_VERSION=3, пороги, регулярки M/C, подписи этапов/пилларов
│   │   └── issue-markers.ts      — клиент-безопасный справочник M01..M22, C01..C08, checker:severity + describeIssueCode()
│   ├── types/statistics.types.ts — все серверные контракты (роллапы, дашборд, реестр, prompt-compare)
│   ├── lib/
│   │   ├── markers.ts            — нормализация M01..M22 / C01..C08, UTC-даты/недели, перцентили p50/p95
│   │   ├── rollup-builder.ts     — чистая сборка дневных бакетов из завершённых прогонов (без БД)
│   │   └── rollup-merger.ts      — чистое сложение бакетов в срезы подробных режимов и режима «Общий»
│   ├── server/
│   │   ├── snapshots.ts          — computeChunksFingerprint(), computeRevisionsFingerprint(),
│   │   │                           buildInventorySnapshot(), fetchRevisionMarkers()
│   │   ├── sync.ts               — updateStatistics() (inFlightSync + Watermark + Dirty-Bucket + advisory lock)
│   │   └── queries.ts            — getStatsDashboard(), getPromptConfigComparison(), listStatisticsRuns(),
│   │                               getRunPreview(), listPipelineRuns()
│   └── scripts/rebuild-stats.ts  — CLI npm run stats:rebuild (принудительный полный rebuild)
│
├── [3] API Layer (src/app/api/studio/stats/ — под requireStudioSession())
│   ├── POST /update              — проверка свежести и ленивый пересчёт
│   ├── GET  /dashboard           — срез дашборда (mode, period, from, to, pillar, profile, includeCalibration)
│   ├── GET  /runs                — пагинированный реестр прогонов с фильтрами
│   ├── GET  /runs/[id]/preview   — finalTitle, finalBody, цены и ошибки одного прогона
│   └── GET  /prompt-compare      — дифф изменившихся файлов и diffFromPrev между двумя promptConfigHash
│
└── [4] Client Studio Layer (src/features/studio/)
    ├── api/stats.api.ts          — типизированные HTTP-вызовы к /api/studio/stats/*
    ├── lib/
    │   ├── stats-cache.ts        — localStorage кэш cf.studio.stats.v2 (dashboard + defaultRuns, 12 LRU)
    │   └── format.ts             — formatUsd ($), formatCents (¢), formatPct, formatDuration, formatMs
    ├── model/
    │   ├── stats.types.ts        — клиентские типы стора и фильтров (реэкспорт серверных контрактов)
    │   └── stats.store.ts        — внешний стор (useSyncExternalStore) + 3m AUTO_SYNC_COOLDOWN_MS
    └── ui/
        ├── common/StudioSelect.tsx — переиспользуемый выпадающий список (замена нативного <select>)
        └── stats/                — StatsView, StatsControls, StatsAnchorNav, 5 графиков Recharts, 8 секций
```

### Связи таблиц и источников данных

```mermaid
erDiagram
    PipelineRun ||--o{ ValidationRun : "targetKind=generated"
    PipelineRun ||--o| RetrievalBundle : "truncated"
    PipelineRun ||--o| EvalRun : "4 шкалы + composite"
    PipelineRun ||--o| GeneratedPost : "draftJudge"
    PipelineRun ||--o{ RegenerationRun : "status/mode/diff"
    PipelineRun ||--o{ PunctuationRun : "status/score/errorCount"

    StatsDailyRollup {
        date bucketDate
        RunSource source
        string modelProfile
        PostType pillar
        json stepsJson
        json modelsJson
        json pipelineErrorsJson
        json validationErrorsJson
        json qualityJson
        json promptConfigsJson
    }

    StatsSyncState {
        string id PK "global"
        int rollupSchemaVersion
        string syncToken
        string lastRunId
        datetime lastTerminalUpdatedAt
        int terminalRunsCount
        string chunksFingerprint
        string revisionsFingerprint
    }
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Где используется / взаимодействия |
|---|---|---|---|
| `updateStatistics()` (`statistics/server/sync.ts`) | Ленивая сверка 3 маркеров, Dirty-Bucket Recompute, транзакционное обновление БД | `{ forceRebuild? }` → `Promise<UpdateStatisticsResult>` | `POST /api/studio/stats/update`, `scripts/rebuild-stats.ts` |
| `computeChunksFingerprint()` (`statistics/server/snapshots.ts`) | Единый SQL-отпечаток `Chunk` (включая `cooldownUntil > now()`) | `()` → `Promise<string>` | `server/sync.ts` |
| `computeRevisionsFingerprint()` (`statistics/server/snapshots.ts`) | Единый SQL-отпечаток `PromptRevision` (count, max createdAt, switchEvents) | `()` → `Promise<string>` | `server/sync.ts` |
| `buildInventorySnapshot()` (`statistics/server/snapshots.ts`) | Прямое чтение агрегатов `Chunk`: 6 типов, `best` base/human, Runway, топ-10 изношенных | `()` → `Promise<InventorySnapshot>` | `server/queries.ts` (`getStatsDashboard`) |
| `fetchRevisionMarkers()` (`statistics/server/snapshots.ts`) | Прямое чтение метаданных `PromptRevision` за диапазон дат (без `text`/`diffFromPrev`) | `(fromDate, toDate)` → `Promise<PromptRevisionEventItem[]>` | `server/queries.ts` (`getStatsDashboard`) |
| `buildDailyRollups()` (`statistics/lib/rollup-builder.ts`) | Чистая агрегация завершённых прогонов в дневные бакеты, сплит x2-моделей, `checks − dropped` | `RawRollupRunInput[]` → `BuiltDailyRollup[]` | `server/sync.ts`, `rollup-builder-merger.test.ts` |
| `mergeDetailedRollups()` / `mergeSummaryRollups()` (`statistics/lib/rollup-merger.ts`) | Чистое сложение бакетов: 100%-разложение потерь, `validationCost`/`regenerationCost`, `p50`/`p95`, радар моделей, тренд | `(StatsDailyRollupRow[], period, recentErrors?)` → срезы дашборда | `server/queries.ts` (`getStatsDashboard`) |
| `describeIssueCode()` (`statistics/config/issue-markers.ts`) | Клиент-безопасная расшифровка `M01..M22`, `C01..C08` и `checker:severity` | `string` → `DescribedIssueCode` | `QualitySection.tsx`, `PromptCompareSection.tsx` |
| `getStatsDashboard()` (`statistics/server/queries.ts`) | Сборка полного ответа дашборда одним параллельным `Promise.all` | `StatsDashboardQuery` → `Promise<StatsDashboardPayload>` | `GET /api/studio/stats/dashboard` |
| `getPromptConfigComparison()` (`statistics/server/queries.ts`) | Дифф версий 32 промптов и истории `diffFromPrev` между двумя `promptConfigHash` | `(hashA, hashB)` → `Promise<StatsPromptComparePayload>` | `GET /api/studio/stats/prompt-compare` |
| `listStatisticsRuns()` / `getRunPreview()` (`statistics/server/queries.ts`) | Пагинированный реестр прогонов и предпросмотр одного прогона | `StatsRunsQuery` / `runId` → `StatsRunsPagePayload` / `StatsRunPreviewPayload` | `GET /api/studio/stats/runs`, `GET /api/studio/stats/runs/[id]/preview` |
| `stats-cache.ts` (`studio/lib/stats-cache.ts`) | Версионированный `localStorage`-кэш `cf.studio.stats.v2` (`dashboard` + `defaultRuns`, 12 LRU) | `filterKey` / `(syncToken, filter, payload)` | `studio/model/stats.store.ts`, `stats-cache.test.ts` |
| `stats.store.ts` (`studio/model/stats.store.ts`) | Внешний стор (`useSyncExternalStore`), 4-шаговый цикл синхронизации, 3m auto-cooldown | `syncAndLoadStats`, `updateStatsFilter`, `updateRunsFilter`, `loadStatsRuns` | `StatsView.tsx`, `StatsControls.tsx`, `RunsRegistrySection.tsx` |
| `StudioSelect<T>` (`studio/ui/common/StudioSelect.tsx`) | Кастомный выпадающий список в стиле Editorial Studio с анимацией и клавиатурной доступностью | `{ options, value, onChange, ariaLabel, menuAlign? }` | `StatsControls.tsx`, `RunsRegistrySection.tsx` |

---

## 4. Реализация

### 4.1. Схема БД и миграции

Применены две ручные миграции по протоколу `docs/DB_MIGRATIONS.md`:
1. `prisma/migrations/20261227230000_add_statistics_rollups/migration.sql` — создание `StatsDailyRollup` и `StatsSyncState`;
2. `prisma/migrations/20261227235500_drop_stats_sync_snapshots/migration.sql` — удаление избыточных JSON-колонок `inventorySnapshot` и `promptRevisionsSnapshot` из `StatsSyncState`.

| Таблица | Зернистость | Поля и индексы |
|---|---|---|
| **`StatsDailyRollup`** | 1 строка на встретившуюся комбинацию `(bucketDate UTC, source, modelProfile, pillar)` | `@@unique([bucketDate, source, modelProfile, pillar])`, `@@index([source, bucketDate])`, `@@index([bucketDate])`. Скаляры: `totalRuns`, `generatedRuns`, `failedRuns`, `zombieRuns`; `totalCost`, `goodCost`, `wastedCost`, `failedRunCost`, `retryWasteCost`, `reworkCost`; `durationSumMs`, `durationCount`, `durationsMs`. 6 JSON-агрегатов: `stepsJson`, `modelsJson`, `pipelineErrorsJson`, `validationErrorsJson`, `qualityJson`, `promptConfigsJson`. |
| **`StatsSyncState`** | Всегда 1 строка (`id = "global"`) | `rollupSchemaVersion` (`3`), `syncToken`, `lastSyncedAt`, Watermark (`lastRunId`, `lastTerminalUpdatedAt`, `terminalRunsCount`), `chunksFingerprint`, `revisionsFingerprint`. |

### 4.2. Ленивая синхронизация (`sync.ts`, `snapshots.ts`)

`updateStatistics({ forceRebuild })` работает вне `runPipeline` и проверяет **3 лёгких маркера свежести** (параллельно в `Promise.all` после `maybeSweepStaleRuns()`):

1. **Прогоны (`PipelineRun` со статусом `generated | failed`):** строгое равенство тройки `(lastRunId, terminalRunsCount, lastTerminalUpdatedAt)` и `rollupSchemaVersion === ROLLUP_SCHEMA_VERSION` (`3`). Активные прогоны (`pending | retrieved | evaluated`) в Watermark не попадают и возвращаются отдельно в `activeRunsBySource`.
2. **База чанков (`Chunk`):** 1 агрегатный SQL (`COUNT(*)`, `SUM("useCount")`, округлённый `SUM(depletion)`, `MAX("lastUsedAt")`, число `isHumanFinal = true`, число активных cooldown `"cooldownUntil" IS NOT NULL AND "cooldownUntil" > now()`).
3. **Ревизии промптов (`PromptRevision`):** 1 агрегатный SQL (`COUNT(*)`, `MAX("createdAt")`, суммарная длина `switchEvents`).

| Событие | Действие `updateStatistics()` |
|---|---|
| Все 3 маркера совпали | Мгновенный выход (`updated: false`), прежний `syncToken` |
| Появился/обновился завершённый прогон | **Dirty-Bucket Recompute:** `findDirtyDateKeys()` находит затронутые UTC-даты, пересчитывает и перезаписывает `StatsDailyRollup` только за эти дни |
| Прогон удалён (`terminalRunsCount` уменьшился), пустой `StatsSyncState`, сменилась `ROLLUP_SCHEMA_VERSION` или `forceRebuild: true` | **Полный rebuild** всех строк `StatsDailyRollup` |
| Изменились только чанки (вкл. истечение `cooldownUntil`) или `PromptRevision` (`runsFresh === true`) | `StatsDailyRollup` не трогаются; обновляются только `chunksFingerprint`, `revisionsFingerprint`, `syncToken`, `lastSyncedAt` в `StatsSyncState` |

Параллельные вызовы защищены дедупликацией в памяти (`inFlightSync`) и Postgres-локом `pg_try_advisory_xact_lock(702411, 2)` внутри единой транзакции, обёрнутой в `withDbRetry()`.

### 4.3. Чистые алгоритмы (`rollup-builder.ts`, `rollup-merger.ts`, `markers.ts`, `issue-markers.ts`)

- **Тройная стоимость и 100%-разложение потерь:** `rollup-builder.ts` суммирует `PipelineRun.costs` + `ValidationRun.costs` строго через `normalizeStepCostsMap()` / `sumStepCostBreakdown()` без legacy-адаптеров; `reworkCost = validationCost + regenerationCost`. В `rollup-merger.ts` вычисляются `goodOnGeneratedCost = totalCost - retryWasteCost - failedRunCost` (3 сегмента всегда дают ровно 100%), `avgSuccessCost`, `effectiveCost`, `validationCost`, `regenerationCost`, а также прогнозы Cron (`×21` неделя, `×90` месяц).
- **Атрибуция моделей:** слоты `"1" | "2" | "3"` шага `drafts` учитываются раздельно по фактической модели каждого слота; пары x2-чекеров `"modelA + modelB"` делят стоимость и время 50/50 между моделями (чтобы сумма по радару моделей совпадала с `totalCost`), а `"modelA + modelA"` пишется одной строкой.
- **Точные маркеры валидации:** `rollup-builder.ts` извлекает коды `M01..M22` и `C01..C08` из сырых `ValidationRun.checks` (последний раунд по каждому чекеру), исключая находки, чья пара `(checkerId, normalizedQuote)` попала в `ValidationRun.summary.dropped`. Для `groundedness`, `compliance`, `voice_tone` пишется `${checkerId}:${severity}`. На клиенте коды расшифровываются через клиент-безопасный `describeIssueCode()` из `config/issue-markers.ts`.
- **Динамический тренд:** `buildTrend()` автоматически переключает группировку с дневной (UTC) на недельную (понедельник UTC), если в периодах `90d` / `all` больше `MAX_DAILY_TREND_POINTS` (45) уникальных дней.

### 4.4. API-слой (`/api/studio/stats/*`)

Все 5 роутов защищены `requireStudioSession()` (пускает роли `user` и `dev`, возвращает `401` без сессии):

| Роут | Назначение | Ключевые особенности |
|---|---|---|
| `POST /api/studio/stats/update` | Проверка маркеров и ленивый пересчёт | Поддерживает `{ forceRebuild?: true }` (только при необходимости); возвращает `{ updated, rebuiltAll, updatedDays, syncToken, lastSyncedAt, activeRunsBySource }` |
| `GET /api/studio/stats/dashboard` | Данные дашборда | В одном `Promise.all` читает `StatsDailyRollup`, `StatsSyncState`, активные прогоны, последние 10 ошибок (для `cron`/`dev`), `buildInventorySnapshot()` и `fetchRevisionMarkers()` |
| `GET /api/studio/stats/runs` | Пагинированный реестр прогонов | Фильтры: `mode`, `period`, `from/to`, `pillar`, `profile`, `includeCalibration`, `status`, `errorCode` (JSONB `array_contains`), `promptConfigHash`, `search`, `page`, `limit` (20 по умолчанию, макс. 100); `finalBody` не передаётся в списке (только флаг `hasFinalBody`) |
| `GET /api/studio/stats/runs/[id]/preview` | Предпросмотр прогона | Загружает `finalTitle`, `finalBody`, `totalCost / goodCost / wastedCost` и оба потока ошибок по требованию при клике «Текст» |
| `GET /api/studio/stats/prompt-compare` | Сравнение 2 конфигураций промптов | Находит эталонные прогоны по `hashA` и `hashB`, сравнивает 32 файла в `promptSnapshot` и загружает промежуточные `PromptRevision` с `diffFromPrev` только для изменившихся файлов |

### 4.5. Клиентский стор, кэш `v2` и форматирование (`src/features/studio/`)

- **`stats-cache.ts` (`cf.studio.stats.v2`):** хранит до 12 срезов по `filterKey` (LRU по `savedAt`). Каждая запись содержит `dashboard` и опциональный `defaultRuns` (первая страница реестра при дефолтном фильтре). Любая смена `syncToken` очищает все записи целиком. При `QuotaExceededError` кэш ступенчато сбрасывает `defaultRuns` со старых срезов → со всех срезов → сокращает число дашбордов до 6 → оставляет метаданные.
- **`stats.store.ts` (`useSyncExternalStore`):**
  - при старте/F5 мгновенно гидратирует `filter`, `dashboard` и `defaultRuns` из `localStorage`, затем сверяет `syncToken` через `POST /update`;
  - при совпадении `syncToken` и наличии кэша не отправляет ни `GET /dashboard`, ни `GET /runs`;
  - при переходе между вкладками Studio действует in-memory cooldown `AUTO_SYNC_COOLDOWN_MS = 180_000` (3 мин) (`syncAndLoadStats({ auto: true })`) — повторные входы в пределах 3 минут делают **0 сетевых запросов**;
  - кнопка «Обновить» вызывает `syncAndLoadStats({ auto: false })` и всегда запрашивает сервер немедленно;
  - `updateStatsFilter()` при кэш-хите по `filterKey` под текущим `syncToken` восстанавливает `dashboard` и `defaultRuns` без сети.
- **`format.ts`:** единый формат цен `formatUsd` с `$` спереди и защитой от обнуления малых сумм (`$0.00`, `$0.0004`, `$0.013`, `$0.17`, `$12.45`), `formatCents` для копеечных шагов (`0.04¢`, `7.4¢`, `17.0¢`), `formatInt`, `formatPct`, `formatScore`, `formatDuration`, `formatMs`.

### 4.6. UI-архитектура User Studio (`/studio/stats`)

Дизайн выполнен в системе **Editorial Studio** (Spectral для заголовков, Inter `font-sans tabular-nums` для цифр и цен, CSS-переменные `globals.css` для светлой и тёмной тем, `<MotionConfig reducedMotion="user">`).

- **Навигация и фильтры:** `StatsControls` (`PillTabs` для 3 режимов `Cron` / `Dev (+ calibration)` / `Общий` и 5 периодов `7д / 30д / 90д / Всё / Даты`, кастомные `StudioSelect` для пиллара и профиля, индикатор активных прогонов, кнопка «Обновить`) + липкий `StatsAnchorNav`.
- **Режим «Общий» (`SummaryOverviewSection`):** 4 KPI-плитки, Donut + таблица сравнения контуров (`Cron` / `Dev` / `Calibration`) с быстрыми переходами, компактный тренд и карточка Runway.
- **Подробные режимы (`Cron`, `Dev`):**
  1. `#economics` (`EconomicsSection`): Hero-карточка + 4 KPI-плитки; Donut + ранжированный рейтинг этапов `#1..#8` / `#1..#7` в центах и `$` (`AnimatePresence`); плотная карточка потерь с 2-сегментным блоком `Rework` (`Validation` + `Regeneration`) и сопоставлением чистой vs эффективной цены на 1 пост; комбинированный тренд `SpendTrendChart` с вертикальными маркерами `PromptRevision`.
  2. `#reliability` (`ReliabilitySection`, `ModelRadarSection`): воронка статусов, 2 раздельных блока ошибок (`PipelineRun` vs `ValidationRun`) с `ErrorCodesBarChart` и матрицей «Шаг × Код», `ModelRadarSection` с клиентским свитчером профилей, карточки `Regeneration` и `Punctuation`, лента последних 10 ошибок (переход в `/dev` только для роли `dev`).
  3. `#quality` (`QualitySection`, `PromptCompareSection`): Donut общих вердиктов + `PillarVerdictsChart` (100% по 4 пилларам), `CheckersPairedChart` (score × `agreedByBoth %`) + статистика синтезатора, аналитический рейтинг «Топ-10 маркеров и проблем» на базе `describeIssueCode()` со сводкой по 5 категориям, карточка `DraftJudge` (рейтинг побед по температуре `t = 0.75 / 0.9 / 1.05` + победы по инструкциям/углам с бейджами температур `byTemperature` и полным текстом `winnerInstruction`), 4 шкалы `EvalRun` + `truncated %`, сравнительная таблица профилей и таблица `promptConfigHash` с раскрываемым `diffFromPrev`.
  4. `#inventory` (`InventorySection`): 6 типов чанков (`best` с разбивкой базовые + `human`), Runway по 4 пилларам, топ-10 изношенных чанков ядра. Остаётся видимой даже при `isEmpty === true`.
  5. `#runs` (`RunsRegistrySection`): поиск, `StudioSelect` для статуса и кода ошибки (`ERROR_CATALOG`), фильтр-чип `promptConfigHash`, таблица прогонов с анимированной модалкой предпросмотра (`Escape` / клик по фону) и ссылками `Dev`/`Diff` для роли `dev`.
  6. `#learning` (`ReservedSection`): зарезервированные слоты для Этапов 3–6.
- **Графики Recharts (`src/features/studio/ui/stats/charts/`):** ровно 5 живых компонентов (`DonutBreakdownChart`, `SpendTrendChart`, `ErrorCodesBarChart`, `CheckersPairedChart`, `PillarVerdictsChart`) с общей темой `chart-theme.tsx` и плавными анимациями (`380–400ms ease-out`).

---

## 5. Потоки данных

### Серверная синхронизация и чтение дашборда

```text
POST /api/studio/stats/update
  ↓ requireStudioSession()
updateStatistics()
  ├── maybeSweepStaleRuns()
  ├── Promise.all([readTerminalWatermark, computeChunksFingerprint, computeRevisionsFingerprint,
  │                statsSyncState.findUnique, readActiveRunsBySource])
  ├── runsFresh && chunksFresh && revisionsFresh → быстрый выход { updated: false, syncToken }
  ├── !runsFresh → Dirty-Bucket Recompute (или полный rebuild) → buildDailyRollups()
  └── withDbRetry → $transaction (pg_try_advisory_xact_lock):
        ├── обновить StatsDailyRollup (только если !runsFresh)
        └── upsert StatsSyncState (Watermark + fingerprints + новый syncToken)

GET /api/studio/stats/dashboard?...
  ↓ requireStudioSession()
getStatsDashboard(query)
  └── Promise.all([
        statsDailyRollup.findMany(rollupWhere),
        statsSyncState.findUnique("global"),
        readActiveRunsBySource(),
        fetchRecentErrors(...) [только cron/dev],
        buildInventorySnapshot() [прямо из Chunk],
        fetchRevisionMarkers(fromDate, toDate) [прямо из PromptRevision],
      ])
  ↓ mergeSummaryRollups() или mergeDetailedRollups()
StatsDashboardPayload
```

### Клиентский цикл (F5, вкладки, фильтры, ручное обновление)

```text
Вход на /studio/stats (StatsView mount → syncAndLoadStats({ auto: true }))
  ├── В памяти уже есть свежий срез (< 3 мин с lastCheckedAtMs) → 0 сетевых запросов
  └── Первая загрузка / F5 / прошло ≥ 3 мин:
        1. Гидратация dashboard + defaultRuns из localStorage (cf.studio.stats.v2) → мгновенный UI
        2. POST /api/studio/stats/update → { syncToken, lastSyncedAt, activeRunsBySource }
        3a. syncToken совпал и кэш полон → обновить метаданные, GET /dashboard и GET /runs НЕ идут
        3b. syncToken изменился → invalidateStatsCache() → GET /dashboard (+ GET /runs) → запись в v2

Смена фильтра (updateStatsFilter)
  ├── Кэш-хит по filterKey под текущим syncToken → восстановить dashboard + defaultRuns (0 запросов)
  └── Промах → GET /dashboard (+ GET /runs) → сохранить в cf.studio.stats.v2 (LRU ≤ 12)

Клик «Обновить» (syncAndLoadStats({ auto: false }))
  └── Обходит 3m cooldown → немедленно запускает POST /api/studio/stats/update
```

---

## 6. Граничные случаи и инженерные решения

- **Runway по пилларам:** считается как `freshCount / (7 / 4)` (`≈ 1,75` поста на пиллар в неделю при плане 7 постов на 4 пиллара) по чанкам `case | knowledge` с `depletion <= 0.7` и без активного cooldown (`cooldownUntil IS NULL OR cooldownUntil <= now()`); поддерживаются как массивы, так и одиночные строки в `Chunk.pillar`. Истечение cooldown автоматически меняет `chunksFingerprint` и `syncToken`.
- **Отсутствие `NaN` / `Infinity` на пустых срезах:** все деления идут через `safePct()` / `safeDiv()` (`lib/markers.ts`); пустой режим `Cron` или пустой фильтр отдаёт корректную заглушку `EmptyModeCard`, сохраняя видимым `#inventory`.
- **Статический пререндер `/studio/stats` (Next.js 16 Cache Components):** страница не вызывает `cookies()` на сервере; авторизация обеспечивается `src/proxy.ts` и `requireStudioSession()` в API, а dev-ссылки показываются по `useSession()`.
- **Автоматическая миграция схемы роллапов:** изменение логики расчёта в `rollup-builder.ts` не требует ручных SQL-скриптов для `StatsDailyRollup` — достаточно инкрементировать `ROLLUP_SCHEMA_VERSION` в `statistics.config.ts` (либо вызвать `npm run stats:rebuild`).
- **Команды эксплуатации и проверки:**
  - `npm run stats:rebuild` — принудительный полный пересчёт всех дневных роллапов и обновление `StatsSyncState`;
  - `npm run test:statistics` — unit-тесты `rollup-builder`, `rollup-merger`, `issue-markers`, `format` и `stats-cache` v2.
