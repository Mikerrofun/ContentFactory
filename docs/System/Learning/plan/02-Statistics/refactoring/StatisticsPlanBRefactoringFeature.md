# `StatisticsPlanBRefactoringFeature` — Упрощение синхронизации, точные маркеры, кэш v2 и редизайн UI

**Дата:** 28.12.2026
**Теги:** #features #statistics #refactoring #rollups #markers #cache #studio-ui
**Связанные документы:** [StatisticsPlanBRefactoringPlan.md](./StatisticsPlanBRefactoringPlan.md) · [StatisticsPlanBFeature.md](../feature/StatisticsPlanBFeature.md) · [StatisticsPlan.md](../StatisticsPlan.md) · [DB_MIGRATIONS.md](../../../../../DB_MIGRATIONS.md)

---

## 1. Зачем

После первой реализации Подэтапа 2B (`StatisticsPlanB`, 27.12.2026) эксплуатация и аудит выявили 6 архитектурных и продуктовых проблем:

1. **Дублирующие JSON-снапшоты в `StatsSyncState`:** таблица хранила сериализованные копии таблиц `Chunk` (`inventorySnapshot`, 413 строк) и `PromptRevision` (`promptRevisionsSnapshot`, 37 строк) вместе с неиспользуемым `activeVersions`, хотя обе выборки лёгкие и читаются напрямую за миллисекунды.
2. **Невидимое истечение `Chunk.cooldownUntil`:** `computeChunksFingerprint()` не учитывал число чанков с активным cooldown (`cooldownUntil > now()`), поэтому при истечении cooldown хэш и `syncToken` не менялись, а `Runway` в клиентском кэше оставался устаревшим.
3. **Потеря точных кодов маркеров `M01..M22` и `C01..C08`:** синтезатор валидации по своему промпту очищает `ValidationRun.summary.issues[].reason` от номеров правил. Чтение `summary.issues[]` превращало почти все маркеры `ai_tells` и `structure` в обезличенные `ai_tells:low` / `structure:low`, хотя сырые заключения с номерами правил уже хранятся в `ValidationRun.checks`, а отброшенные синтезатором находки — в `ValidationRun.summary.dropped`.
4. **Лишние сетевые запросы клиента:** реестр прогонов (`GET /api/studio/stats/runs`) не кэшировался в `localStorage` и повторно запрашивался после каждого F5 даже при совпавшем `syncToken`; переходы между вкладками User Studio (`Посты` ↔ `Статистика`) каждый раз заново дергали `POST /api/studio/stats/update`.
5. **Низкая читаемость цен и карточек:** `Intl.NumberFormat("ru-RU", { currency: "USD" })` выводил `0,003 $` и обнулял малые суммы до `0,000 $`; KPI-цифры набирались курсивным serif; карточка «Топ-10 маркеров» на `RankedHorizontalBarChart` резала длинные подписи (`groundedness:medium`) и оставляла пустое дно; карточка «Структура потерь» имела пустой разрыв между Donut и блоком `Rework`.
6. **Нативные `<select>` и резкие переключения:** в фильтрах (`StatsControls`, `RunsRegistrySection`) использовались 4 системных `<select>`, выпадающих из стиля Editorial Studio, а графики Recharts и переключения режимов/модалок перерисовывались скачком без анимаций.

Рефакторинг закрывает все 6 пунктов без изменения схемы `ValidationRun` и без legacy-адаптеров: превращает `StatsSyncState` в лёгкий координатор Watermark и строковых fingerprints, переводит `topIssues` на `ValidationRun.checks` за вычетом `summary.dropped`, выносит клиент-безопасный справочник маркеров `issue-markers.ts` и универсальный `StudioSelect`, переводит клиентский кэш на `cf.studio.stats.v2` с `defaultRuns` и 60-секундным auto-cooldown, а также обновляет визуальный язык и анимации вкладки «Статистика».

---

## 2. Что было переиспользовано и границы FSD

Рефакторинг сохранил базовую архитектуру 4 слоёв и строго разнёс новые примитивы по границам FSD:

- **`StatsDailyRollup` (`prisma/schema.prisma`):** структура дневного роллапа осталась неизменной; пересборка существующих строк выполнена автоматически за счёт инкремента `ROLLUP_SCHEMA_VERSION` (`1 → 2`).
- **Контур валидации (`src/features/validation/`):** схема `ValidationRun` и промпты чекеров/синтезатора не изменялись. В `synthesizer/validate.ts` и `synthesizer/input.ts` подтверждено, что `SynthesizedDropped.quote` копируется кодом дословно из `CheckerIssue.quote` — это позволило безопасно вычитать `summary.dropped` на уровне `rollup-builder.ts`.
- **Вынос справочника маркеров в `src/features/statistics/config/issue-markers.ts`:** модуль изолирован от `server/` и не импортирует Prisma или `node:*`, поэтому безопасно переиспользуется в клиентских компонентах под Turbopack (`QualitySection.tsx`, `PromptCompareSection.tsx`) и реэкспортируется через фасад `src/features/statistics/index.ts`.
- **Вынос `StudioSelect.tsx` в `src/features/studio/ui/common/`:** размещён рядом с `PillTabs.tsx` и `StudioCard.tsx` (а не внутри `ui/stats/`), чтобы переиспользоваться во всех вкладках User Studio.
- **Переиспользование `DonutBreakdownChart.tsx`:** вместо создания дублирующей диаграммы для ранжированного списка этапов в `DonutBreakdownChart` добавлены опциональные пропы `customLegend` и `secondaryValue` — один компонент обслуживает и стандартные Donut-карточки, и рейтинг этапов в центах.
- **Чистка мёртвого кода:** удалён `src/features/studio/ui/stats/charts/RankedHorizontalBarChart.tsx`, а также неиспользуемые типы `PromptRevisionsSnapshot`, `ActivePromptVersionItem` и функция `buildPromptRevisionsSnapshot()`.

---

## 3. Архитектура и ключевые изменения

### Карта затронутых и вынесенных модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Где используется |
|---|---|---|---|
| `StatsSyncState` (`prisma/schema.prisma`) | Лёгкий координатор Watermark, `chunksFingerprint`, `revisionsFingerprint` и `syncToken` (без JSON-снапшотов) | Строка `id = "global"` | `server/sync.ts`, `server/queries.ts` |
| `computeChunksFingerprint()` (`statistics/server/snapshots.ts`) | 1 агрегатный SQL по `Chunk` с 6-м счётчиком `cooldownUntil > now()` | `()` → `Promise<string>` (16 hex) | `server/sync.ts` (`updateStatistics`) |
| `computeRevisionsFingerprint()` (`statistics/server/snapshots.ts`) | 1 агрегатный SQL строго по `PromptRevision` (без запросов к рабочим таблицам) | `()` → `Promise<string>` (16 hex) | `server/sync.ts` (`updateStatistics`) |
| `fetchRevisionMarkers()` (`statistics/server/snapshots.ts`) | Прямое чтение метаданных `PromptRevision` (без `text`/`diffFromPrev`) за период | `(fromDate, toDate)` → `Promise<PromptRevisionEventItem[]>` | `server/queries.ts` (`getStatsDashboard`) |
| `buildInventorySnapshot()` (`statistics/server/snapshots.ts`) | Прямое чтение агрегатов `Chunk` (6 типов, Runway, топ-10 изношенных) | `()` → `Promise<InventorySnapshot>` | `server/queries.ts` (`getStatsDashboard`) |
| `buildDailyRollups()` (`statistics/lib/rollup-builder.ts`) | Извлечение `topIssues` из `ValidationRun.checks` за вычетом `summary.dropped` | `RawRollupRunInput[]` → `BuiltDailyRollup[]` | `server/sync.ts`, `rollup-builder-merger.test.ts` |
| `mergeDetailedRollups()` (`statistics/lib/rollup-merger.ts`) | Сложение роллапов + проброс `validationCost` и `regenerationCost` в `StatsEconomicsData` | `(rows, period, recentErrors)` → `MergedDetailedStats` | `server/queries.ts` (`getStatsDashboard`) |
| `describeIssueCode()` (`statistics/config/issue-markers.ts`) | Клиент-безопасная расшифровка `M01..M22`, `C01..C08` и `checker:severity` | `string` → `DescribedIssueCode` | `QualitySection.tsx`, `PromptCompareSection.tsx`, тесты |
| `stats-cache.ts` (`studio/lib/stats-cache.ts`) | Кэш `cf.studio.stats.v2` (до 12 срезов LRU): `dashboard` + `defaultRuns`, защита квоты | `filterKey` / `(syncToken, filter, payload)` | `stats.store.ts`, `stats-cache.test.ts` |
| `syncAndLoadStats()` / `updateStatsFilter()` (`studio/model/stats.store.ts`) | 60s auto-cooldown (`AUTO_SYNC_COOLDOWN_MS`), гидратация `dashboard + defaultRuns`, кэш-хит без `GET` | `{ auto?, forceRebuild? }` → `Promise<void>` | `StatsView.tsx`, `StatsControls.tsx` |
| `formatUsd()` / `formatCents()` (`studio/lib/format.ts`) | Современный `$`-формат с защитой от обнуления малых сумм и отображение в центах `¢` | `(number, digits?)` → `string` | Все секции и графики `studio/ui/stats/` |
| `StudioSelect<T>` (`studio/ui/common/StudioSelect.tsx`) | Кастомный выпадающий список с `AnimatePresence`, клавиатурной навигацией и ARIA | `{ options, value, onChange, ariaLabel, menuAlign? }` | `StatsControls.tsx` (×2), `RunsRegistrySection.tsx` (×2) |

### 3.1. Лёгкий `StatsSyncState`, миграция и прямое чтение справочников

- **Миграция `20261227235500_drop_stats_sync_snapshots`** ([migration.sql](../../../../../prisma/migrations/20261227235500_drop_stats_sync_snapshots/migration.sql)), применена по ручному протоколу `DB_MIGRATIONS.md`:
  ```sql
  ALTER TABLE "StatsSyncState" DROP COLUMN "inventorySnapshot",
  DROP COLUMN "promptRevisionsSnapshot";
  ```
- **Отслеживание `cooldownUntil`:** в `computeChunksFingerprint()` добавлен 6-й агрегат:
  ```sql
  COUNT(*) FILTER (WHERE "cooldownUntil" IS NOT NULL AND "cooldownUntil" > now()) AS active_cooldowns
  ```
  В момент истечения `cooldownUntil` чанка агрегат уменьшается, автоматически меняя `chunksFingerprint` и `syncToken` при следующей сверке `updateStatistics()` — клиентский кэш сбрасывается и `Runway` обновляется без пересчёта `StatsDailyRollup`.
- **Прямое чтение в `getStatsDashboard()` (`queries.ts`):** `buildInventorySnapshot()` и `fetchRevisionMarkers(range.fromDate, range.toDate)` вызываются параллельно в едином `Promise.all` вместе с выборкой `StatsDailyRollup`, `StatsSyncState`, `readActiveRunsBySource()` и `fetchRecentErrors()`.

### 3.2. Точные маркеры `M01..M22` / `C01..C08` без изменения `ValidationRun`

- В `parseLatestCheckerEntries()` (`rollup-builder.ts`) для каждой находки из последнего раунда чекеров дополнительно пробрасываются `quote`, `reason`, `severity`.
- `parseSummaryMeta()` сохраняет прежние счётчики синтезатора (`runs`, `degradedCount`, `inputIssuesSum`, `finalIssuesSum`) и строит `droppedKeys: Set<string>` из `ValidationRun.summary.dropped` по ключу `${checkerId}|${quote.trim().replace(/\s+/g, " ")}`.
- При обходе `checkerEntries`:
  - находки, попавшие в `droppedKeys`, пропускаются;
  - для `ai_tells` и `structure` вызывается `extractNormalizedIssueCodes(issue.reason, ch.checkerId, issue.severity)` (канонические `M01..M22` / `C01..C08` с fallback на `${checkerId}:${severity}`);
  - для `groundedness`, `compliance`, `voice_tone` записывается `${ch.checkerId}:${issue.severity}`;
  - результат пишется одновременно в `qualityJson.topIssues` и `promptConfigsJson[hash].topIssues`.
- Инкремент `ROLLUP_SCHEMA_VERSION = 2` (`statistics.config.ts`) автоматически пересобрал существующие строки `StatsDailyRollup` при первом вызове `updateStatistics()`.
- Новый клиент-безопасный модуль `src/features/statistics/config/issue-markers.ts` содержит полные официальные русские названия всех 22 маркеров `M01..M22` (из `Validation_AI_Tells_Prompt.md`), 8 маркеров `C01..C08` (из `Validation_Structure_Prompt.md`), расшифровки `checker:severity`, `ISSUE_CATEGORY_ORDER`, `ISSUE_CATEGORY_LABELS` и чистую функцию `describeIssueCode(code)`.

### 3.3. Кэш `localStorage` v2 (`defaultRuns`) и 60s auto-cooldown

- Ключ кэша переведён на `cf.studio.stats.v2` (`version: 2`, без поддержки `v1`). В `CachedDashboardEntry` добавлено опциональное поле `defaultRuns?: StatsRunsPagePayload`.
- `loadStatsRuns()` в `stats.store.ts` сохраняет первую страницу реестра через `saveCachedDefaultRuns()` только при дефолтном состоянии фильтра реестра (`isDefaultRunsFilter`: `page === 1`, `status === "all"`, `errorCode === "all"`, пустые `search` и `promptConfigHash`, `limit === 20`).
- При переполнении квоты (`QuotaExceededError`) `writeStatsCache()` выполняет 4-ступенчатую деградацию: полные 12 записей → сохранение `defaultRuns` только у 2 последних срезов → до 6 дашбордов без `defaultRuns` → только метаданные (`syncToken`, `lastSyncedAt`, `lastFilter`).
- В `stats.store.ts` введены `AUTO_SYNC_COOLDOWN_MS = 60_000` и поле `lastCheckedAtMs` в `StatsStoreSnapshot`:
  - `StatsView.tsx` в `useEffect` вызывает `syncAndLoadStats({ auto: true })`; если данные уже в памяти стора и с последней успешной сверки прошло меньше 60 секунд, не отправляется даже `POST /update` (**0 сетевых запросов**);
  - клик по кнопке «Обновить» вызывает `syncAndLoadStats({ auto: false })` и всегда запрашивает сервер немедленно.

### 3.4. Визуальный редизайн, `StudioSelect` и анимации

- **Форматирование (`format.ts`):** `formatUsd()` использует ведущий `$` и адаптивную точность (`$0.00` для `0`, `<$0.0001` для `< 0.0001`, 4 знака для `< 0.001`, ≥3 знака для `< 0.1`, 2 знака для `≥ 0.1` — никогда не обнуляет положительные суммы в `$0.000`). Новый `formatCents(usdValue)` форматирует шаги в центах (`0¢`, `<0.01¢`, `0.04¢`, `7.4¢`, `17.0¢`). Все числа KPI/Hero переведены на `font-sans font-semibold tracking-tight tabular-nums` (Spectral оставлен только для заголовков).
- **Экономика (`EconomicsSection.tsx`):**
  - карточка «Доли расходов по этапам» сочетает Donut слева и ранжированный список `#1..#8` (или `#1..#7` в режиме `Validation ×7`) справа, отсортированный по убыванию цены, с процентами, ценой в центах и `$`, средним на прогон, временем и бейджем потерь в центах;
  - карточка «Структура потерь и переделки» выстроена в плотный `flex h-full flex-col justify-between gap-4`, подписи сокращены без обрезаний, блок `Rework` получил 2-сегментную анимированную полосу `Validation` (`bg-info`) + `Regeneration` (`bg-plum`) на базе `economics.validationCost` / `economics.regenerationCost` и строку сопоставления «на 1 готовый пост: чистая vs эффективная цена».
- **Маркеры качества (`QualitySection.tsx`, `PromptCompareSection.tsx`):** вместо `RankedHorizontalBarChart` выведен плотный список-рейтинг с моно-бейджем кода, полным русским названием из `describeIssueCode()`, бейджем категории, счётчиком, анимированной полосой доли и компактной сводкой по 5 категориям в нижней части карточки. В `PromptCompareSection` теги топ-проблем получили русские тултипы из `describeIssueCode()`.
- **Кастомный `StudioSelect` (`studio/ui/common/StudioSelect.tsx`):** заменил все 4 нативных `<select>` (пиллар и профиль в `StatsControls.tsx`, статус и код ошибки с описаниями `ERROR_CATALOG` в `RunsRegistrySection.tsx`). Поддерживает `AnimatePresence`, вращение `ChevronDown`, галочку `Check`, опциональные `hint`, закрытие по клику снаружи/`Escape`, навигацию `ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter` и ARIA-роли `listbox`/`option`.
- **Анимации (`motion/react` + Recharts):** под `<MotionConfig reducedMotion="user">` добавлены `AnimatePresence mode="wait"` при смене режимов/состояний в `StatsView`, переключении `8 этапов ↔ Validation ×7` в `EconomicsSection`, свитчере профилей в `ModelRadarSection`, открытии модалки предпросмотра в `RunsRegistrySection` (с закрытием по `Escape`) и панели диффа в `PromptCompareSection`; анимированы горизонтальные полосы прогресса во всех секциях и включены плавные перерисовки (`380–400ms ease-out`) во всех 5 компонентах Recharts (`DonutBreakdownChart`, `SpendTrendChart`, `ErrorCodesBarChart`, `CheckersPairedChart`, `PillarVerdictsChart`).

---

## 4. Потоки данных

### 4.1. Обновление координатора и прямое чтение справочников

```mermaid
flowchart LR
    U["POST /api/studio/stats/update"] --> SYNC["updateStatistics()"]
    SYNC --> WM["PipelineRun Watermark"]
    SYNC --> CF["computeChunksFingerprint()\n(+ active cooldownUntil > now())"]
    SYNC --> RF["computeRevisionsFingerprint()\n(1 SQL по PromptRevision)"]
    SYNC -->|"только при изменении runs"| DR["Dirty-Bucket Recompute → StatsDailyRollup"]
    SYNC -->|"всегда при изменении любого маркера"| SS["StatsSyncState (только скаляры + syncToken)"]

    D["GET /api/studio/stats/dashboard"] --> Q["getStatsDashboard() — единый Promise.all"]
    Q --> R1["StatsDailyRollup"]
    Q --> R2["buildInventorySnapshot() ← Chunk"]
    Q --> R3["fetchRevisionMarkers(from, to) ← PromptRevision"]
    Q --> R4["StatsSyncState + activeRuns + recentErrors"]
    R1 & R2 & R3 & R4 --> PAYLOAD["StatsDashboardPayload"]
```

### 4.2. Извлечение и расшифровка точных маркеров валидации

```text
ValidationRun (БД, схема без изменений)
  ├── checks[] (последний раунд по каждому чекеру) → { checkerId, quote, reason ("М04 ...", "С02 ..."), severity }
  └── summary.dropped[]                            → Set<"${checkerId}|${normalizeQuote(quote)}">
          │
          ▼ rollup-builder.ts
  Фильтр: пропустить находку, если (checkerId, normalizedQuote) ∈ droppedKeys
  ├── ai_tells / structure → extractNormalizedIssueCodes(reason) → M01..M22 / C01..C08 (fallback: checker:severity)
  └── groundedness / compliance / voice_tone                     → "${checkerId}:${severity}"
          │
          ▼ StatsDailyRollup (ROLLUP_SCHEMA_VERSION = 2)
  qualityJson.topIssues + promptConfigsJson[hash].topIssues
          │
          ▼ Клиент (QualitySection / PromptCompareSection)
  describeIssueCode(code) [src/features/statistics/config/issue-markers.ts]
    → { code, title (полное русское название), checkerLabel, category, severityLabel? }
```

### 4.3. Клиентский цикл кэширования (`cf.studio.stats.v2` + 60s cooldown)

```text
Сценарий 1 — Переход между вкладками Studio в пределах 60 сек:
  StatsView mount → syncAndLoadStats({ auto: true })
    → state.hydrated && state.dashboard && (now - lastCheckedAtMs < 60_000)
    → немедленный выход (0 сетевых запросов)

Сценарий 2 — F5 (холодная загрузка) при неизменном syncToken:
  StatsView mount → гидратация dashboard + defaultRuns из localStorage (мгновенный рендер)
    → 1 запрос: POST /api/studio/stats/update → syncToken совпал
    → обновить lastSyncedAt / activeRunsBySource / lastCheckedAtMs
    → GET /dashboard и GET /runs НЕ отправляются

Сценарий 3 — Клик «Обновить» (auto: false) или смена syncToken:
  POST /api/studio/stats/update → syncToken изменился
    → invalidateStatsCache() (очищает все dashboard + defaultRuns)
    → GET /dashboard → saveCachedDashboard()
    → GET /runs      → saveCachedDefaultRuns() (при дефолтном runsFilter)

Сценарий 4 — Смена фильтра (режим / период / пиллар / профиль):
  updateStatsFilter() → кэш-хит по filterKey под актуальным syncToken
    → мгновенное восстановление dashboard + defaultRuns (0 сетевых запросов)
```

---

## 5. Архитектурные решения и граничные случаи

- **Отказ от изменения `ValidationRun`:** сырые заключения чекеров с номерами правил и список `summary.dropped` уже пишутся на этапе валидации, поэтому точная аналитика маркеров реализована чисто в слое чтения/роллапов без миграции `ValidationRun` и без изменения промптов синтезатора.
- **Нормализация цитат при вычитании `summary.dropped`:** хотя `synthesizer/validate.ts` копирует `src.quote` дословно, сравнение идёт через `quote.trim().replace(/\s+/g, " ")` — лишние пробелы/переносы не ломают сопоставление, а при отсутствии совпадения сборка роллапа не падает.
- **Прогоны с `ValidationRun.summary === null`:** если валидация сохранила `checks`, но синтезатор не отработал (`summary === null`), `droppedKeys` пуст — в `topIssues` попадают все находки из `checks`, а счётчики `synthesizer.runs` остаются `0`.
- **Чистота клиентского бандла под Turbopack:** справочник `issue-markers.ts` выделен в отдельный модуль без серверных зависимостей; `QualitySection` и `PromptCompareSection` импортируют его напрямую, не подтягивая `prisma` или `node:crypto` в браузерный чанк.
- **Отказ от legacy `cf.studio.stats.v1`:** старый ключ в `localStorage` не мигрируется — после выкладки клиент один раз запрашивает свежий срез (уже с роллапами v2 и точными маркерами) и записывает его в `cf.studio.stats.v2`.
- **Отсутствие ложных перезапусков `StatsDailyRollup` при изменении чанков/ревизий:** при `runsFresh === true` ветка пересчёта бакетов пропускается полностью — в транзакции обновляется только строка `StatsSyncState` (`chunksFingerprint`, `revisionsFingerprint`, `syncToken`, `lastSyncedAt`).

---

## 6. Верификация

- **Миграция БД (`20261227235500_drop_stats_sync_snapshots`):** применена в транзакции и зарегистрирована в `_prisma_migrations`; `information_schema.columns` подтвердил удаление `inventorySnapshot` и `promptRevisionsSnapshot` из `StatsSyncState`.
- **Авто-rebuild и `npm run stats:rebuild`:** первый вызов `updateStatistics()` автоматически пересобрал роллапы по `ROLLUP_SCHEMA_VERSION = 2`; в БД появились точные маркеры (`C02: 3`, `M04: 2`, `C03: 1`, `M01: 1`, `M02: 1`, `groundedness:medium: 1`).
- **Проверка `cooldownUntil` на БД:** перевод `cooldownUntil` тестового `case`-чанка из будущего в прошлое изменил `chunksFingerprint` (`56eeb0a38cc069bd → 9e1398c754b86971`) и `syncToken` (`f7694f829839 → 50ca93db9f91`) с `rebuiltAll: false`; исходное значение восстановлено.
- **Unit-тесты:**
  - `npm run test:statistics` — 7/7 (`rollup-builder-merger.test.ts`, `stats-cache.test.ts`, `issue-markers-and-format.test.ts`);
  - `npm run test:pipeline` — 29/29;
  - `npm run test:pipeline-run` — 8/8.
- **Сборка и качество кода:** `npm run typecheck`, `npx eslint` по всем затронутым файлам и `npm run build` (Next.js 16.4.6 Turbopack) — без ошибок.
