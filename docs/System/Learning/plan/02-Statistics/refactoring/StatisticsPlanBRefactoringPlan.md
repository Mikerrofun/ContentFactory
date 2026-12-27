> **Статус: РЕАЛИЗОВАНО (28.12.2026) · отчёт о реализации — [StatisticsPlanBRefactoringFeature.md](./StatisticsPlanBRefactoringFeature.md).**
> **Основа:** реализованный Подэтап 2B ([StatisticsPlanBFeature.md](../feature/StatisticsPlanBFeature.md)).
> **Цель:** убрать дублирующие JSON-снапшоты из `StatsSyncState`, починить отслеживание `cooldownUntil` и извлечение точных маркеров `M01..M22` / `C01..C08` из `ValidationRun.checks` без изменения схемы `ValidationRun`, снизить нагрузку на сервер за счёт полного кэширования в `localStorage` и клиентского cooldown, а также доработать визуальный язык, читаемость цен, рейтинги, выпадающие списки и анимации вкладки «Статистика».

---

# План рефакторинга 2B — Упрощение синхронизации, точные маркеры, экономный кэш и доработка UI

## 1. Контекст проекта (что изучить перед началом)

Перед внесением изменений необходимо изучить только относящиеся к задаче модули:

### База данных и миграции
- `prisma/schema.prisma` — модель `StatsSyncState` (удаляемые JSON-колонки `inventorySnapshot` и `promptRevisionsSnapshot`), а также структура `Chunk` (`cooldownUntil`, `depletion`, `useCount`, `lastUsedAt`, `isHumanFinal`), `PromptRevision` (`createdAt`, `switchEvents`) и `ValidationRun` (`checks`, `summary`).
- `docs/DB_MIGRATIONS.md` — **обязательный** ручной протокол миграции (локальный `migrate diff` → транзакция через `pg` → регистрация в `_prisma_migrations` → `prisma generate`; стандартный `prisma migrate dev` висит на пулере `:6543`).

### Серверный подэтап `src/features/statistics/`
- `src/features/statistics/config/statistics.config.ts` — константа `ROLLUP_SCHEMA_VERSION` (поднимается с `1` до `2` для автоматического rebuild роллапов), регулярки `MARKER_M_REGEX` / `MARKER_C_REGEX` и справочники подписей.
- `src/features/statistics/types/statistics.types.ts` — контракты `InventorySnapshot`, `PromptRevisionEventItem`, `PromptRevisionsSnapshot`, `ActivePromptVersionItem`, `TopIssueItem`, `StatsEconomicsData`, `StatsDashboardPayload`.
- `src/features/statistics/server/snapshots.ts` — `computeChunksFingerprint()`, `buildInventorySnapshot()`, `computeRevisionsFingerprint()`, `buildPromptRevisionsSnapshot()`.
- `src/features/statistics/server/sync.ts` — `updateStatistics()`, проверка флагов `runsFresh` / `chunksFresh` / `revisionsFresh`, транзакция записи `StatsSyncState`.
- `src/features/statistics/server/queries.ts` — `getStatsDashboard()`, `resolveDateRange()` (перевод чтения `inventory` и `revisionMarkers` на прямой запрос из `Chunk` и `PromptRevision`).
- `src/features/statistics/lib/rollup-builder.ts` и `src/features/statistics/lib/markers.ts` — `parseLatestCheckerEntries()`, `parseSummaryIssues()`, `extractNormalizedIssueCodes()`, сбор `qualityJson.topIssues` и `promptConfigsJson[hash].topIssues`.
- `src/features/statistics/lib/rollup-merger.ts` — расчёт `economics.pipelineSteps`, `economics.validationSubSteps`, `economics.reworkCost` и `quality.topIssues`.

### Первоисточники маркеров валидации
- `src/features/validation/Validation/steps/checkers/types.ts` — контракт `CheckerEntry` (`checkerId`, `round`, `score`, `issues[].{quote, reason, severity, agreedByBoth}`).
- `src/features/validation/Validation/steps/synthesizer/types.ts` — контракт `ValidationSummary` (`issues[]` без номеров правил и `dropped[]` со структурой `SynthesizedDropped { sourceId, checkerId, quote, reason }`).
- `docs/Info_ForGeneration/validation/Validation_AI_Tells_Prompt.md` (раздел маркеров `М01–М22`) и `docs/Info_ForGeneration/validation/Validation_Structure_Prompt.md` (раздел маркеров `С01–С08`) — официальные русские названия всех 30 маркеров.

### Клиентский слой и UI `src/features/studio/`
- `src/features/studio/lib/stats-cache.ts` — версионированный кэш `localStorage` (`cf.studio.stats.v1`, до 12 записей LRU, сброс по `syncToken`).
- `src/features/studio/model/stats.store.ts` — внешний стор на `useSyncExternalStore` (`syncAndLoadStats`, `updateStatsFilter`, `loadStatsRuns`).
- `src/features/studio/lib/format.ts` — текущее форматирование `formatUsd`, `formatPct`, `formatDuration`, `formatMs`.
- `src/features/studio/ui/common/PillTabs.tsx` — принятый в проекте образец плавных spring-анимаций на `motion/react` в стиле Editorial Studio.
- `src/features/studio/ui/stats/StatsView.tsx`, `StatsControls.tsx`, `charts/*` (`DonutBreakdownChart.tsx`, `SpendTrendChart.tsx`, `ErrorCodesBarChart.tsx`, `CheckersPairedChart.tsx`, `PillarVerdictsChart.tsx`, `RankedHorizontalBarChart.tsx`) и `sections/*` (`EconomicsSection.tsx`, `QualitySection.tsx`, `ReliabilitySection.tsx`, `ModelRadarSection.tsx`, `RunsRegistrySection.tsx`, `PromptCompareSection.tsx`, `SummaryOverviewSection.tsx`, `InventorySection.tsx`).

---

## 2. Поток работ и требуемое поведение (Flow)

### Шаг 1. Упрощение `StatsSyncState`, fingerprints и прямое чтение справочников

**Принцип:** `StatsDailyRollup` сохраняется без изменений структуры, а `StatsSyncState` превращается в лёгкий координатор Watermark и строковых хэшей. Дублирующие JSON-копии таблиц `Chunk` (413 строк) и `PromptRevision` (37 строк) удаляются; актуальные данные читаются напрямую при вызове `GET /api/studio/stats/dashboard`.

1. **Схема БД и миграция:**
   - Из модели `StatsSyncState` в `prisma/schema.prisma` удалить поля `inventorySnapshot` и `promptRevisionsSnapshot`.
   - Сохранить все скалярные поля координации (`id`, `rollupSchemaVersion`, `syncToken`, `lastSyncedAt`, `lastRunId`, `lastTerminalUpdatedAt`, `terminalRunsCount`, `chunksFingerprint`, `revisionsFingerprint`).
   - Провести миграцию строго по ручному протоколу `docs/DB_MIGRATIONS.md` и выполнить `npx prisma generate`.
2. **Упрощение и исправление `computeChunksFingerprint()` (`server/snapshots.ts`):**
   - Сохранить единый агрегатный SQL по таблице `Chunk` (`COUNT(*)`, `SUM("useCount")`, округлённая `SUM(depletion)`, `MAX("lastUsedAt")`, число строк с `isHumanFinal = true`) и добавить шестой агрегат: число строк с активным cooldown (`"cooldownUntil" IS NOT NULL AND "cooldownUntil" > now()`).
   - Как только наступает момент истечения `cooldownUntil`, этот счётчик уменьшается, меняется `chunksFingerprint` и `syncToken`, что автоматически инвалидирует клиентский кэш и обновляет Runway на Этапе 4.
   - Правки `pillar`/`topic` существующих чанков и 1-в-1 замены не отслеживаются — по постановке задачи их не будет.
3. **Упрощение `computeRevisionsFingerprint()` и удаление мёртвых снапшотов (`server/snapshots.ts`, `types/statistics.types.ts`):**
   - В `computeRevisionsFingerprint()` оставить 1 лёгкий агрегатный SQL строго по таблице `PromptRevision` (`COUNT(*)`, `MAX("createdAt")`, суммарная длина массивов `switchEvents`). Убрать 2 лишних запроса к `PromptGenerationsFiles` и `ValidationFiles`.
   - Удалить неиспользуемые `buildPromptRevisionsSnapshot()`, `PromptRevisionsSnapshot` и `ActivePromptVersionItem` (поле `activeVersions` нигде в UI не отображается).
   - Вместо снапшота добавить лёгкую функцию `fetchRevisionMarkers(fromDate, toDate)`, которая читает только метаданные `PromptRevision` (без `text` и `diffFromPrev`) за переданный диапазон дат прямо в SQL (`createdAt >= fromDate`, `createdAt < toDate + 1 day`).
4. **Обновление `updateStatistics()` (`server/sync.ts`):**
   - Убрать вызовы `buildInventorySnapshot()` и `buildPromptRevisionsSnapshot()`, а также запись JSON-колонок в `StatsSyncState`.
   - Проверять `chunksFresh` и `revisionsFresh` строго по равенству `chunksFingerprint` и `revisionsFingerprint`.
   - Если изменились только чанки или ревизии (а `runsFresh === true`), `StatsDailyRollup` не трогаются — обновляются лишь `chunksFingerprint`, `revisionsFingerprint`, `syncToken` и `lastSyncedAt` в `StatsSyncState`.
5. **Прямое чтение в `getStatsDashboard()` (`server/queries.ts`):**
   - В общем `Promise.all` одновременно с выборкой `StatsDailyRollup` вызывать `buildInventorySnapshot()` и `fetchRevisionMarkers(range.fromDate, range.toDate)`.
   - Удалить чтение `syncState.inventorySnapshot` и `syncState.promptRevisionsSnapshot`.

---

### Шаг 2. Извлечение точных маркеров `M01..M22` / `C01..C08` без изменения `ValidationRun`

**Факт по существующей БД и коду:** синтезатор валидации по своему промпту очищает `ValidationRun.summary.issues[].reason` от номеров правил («без ссылок на номера правил»), поэтому чтение `summary.issues[]` превращает почти все маркеры в обезличенные `ai_tells:low` / `structure:low`. При этом таблица `ValidationRun` уже сохраняет сырые заключения чекеров в `ValidationRun.checks` (где в `issues[].reason` присутствуют явные `М01–М22` и `С01–С08`), а также список отброшенных синтезатором находок `ValidationRun.summary.dropped` (каждый элемент `SynthesizedDropped` хранит `checkerId` и `quote`). Никакая миграция `ValidationRun` и никакие правки этапа валидации не требуются.

1. **Обновление парсинга в `rollup-builder.ts`:**
   - В `parseLatestCheckerEntries(run.validation.checks)` дополнительно пробрасывать `quote`, `reason` и `severity` каждой находки из `issues[]`.
   - Из `run.validation.summary.dropped` собирать множество отброшенных синтезатором ключей (пара `checkerId` + нормализованная `quote` после `trim()` и схлопывания пробелов).
   - При формировании `qualityJson.topIssues` и `promptConfigsJson[hash].topIssues` обходить находки из `parseLatestCheckerEntries(run.validation.checks)`, пропуская те, чья пара `(checkerId, normalizedQuote)` попала в `summary.dropped`:
     - для `ai_tells` и `structure` извлекать канонические коды `M01..M22` / `C01..C08` через `extractNormalizedIssueCodes(issue.reason, ch.checkerId, issue.severity)` (с автоматическим fallback на `${checkerId}:${severity}`, если чекер не указал номер маркера);
     - для остальных чекеров (`groundedness`, `compliance`, `voice_tone`) записывать `${checkerId}:${severity}`.
   - Если `run.validation.summary` отсутствует (`null`), фильтр `dropped` просто пуст, и учитываются все находки из `checks`.
   - Сохранить сбор счётчиков синтезатора (`runs`, `degradedCount`, `inputIssuesSum`, `finalIssuesSum`) из `run.validation.summary` как сейчас.
2. **Инкремент версии схемы роллапов:**
   - Поднять `ROLLUP_SCHEMA_VERSION` в `src/features/statistics/config/statistics.config.ts` с `1` до `2`. При следующем вызове `updateStatistics()` все существующие строки `StatsDailyRollup` автоматически пересоберутся с точными кодами маркеров.
3. **Справочник расшифровки маркеров (`src/features/statistics/config/issue-markers.ts`):**
   - Создать отдельный клиент-безопасный конфиг-модуль (без импортов Prisma и `node:*`) со справочником всех 22 маркеров `M01..M22` (точные короткие названия из `Validation_AI_Tells_Prompt.md`), всех 8 маркеров `C01..C08` (из `Validation_Structure_Prompt.md`) и читаемых русских описаний для `checker:severity` (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure` × `high / medium / low`).
   - Экспортировать чистую функцию `describeIssueCode(code)` возвращающую `{ code, title, checkerLabel, category, severityLabel? }`, чтобы UI всегда показывал понятный смысл проблемы, а не голый технический идентификатор.

---

### Шаг 3. Экономное клиентское кэширование и минимум запросов к серверу

**Проблема:** сейчас при F5 при неизменном `syncToken` всё равно улетает `GET /api/studio/stats/runs` (реестр не кэшируется), а при каждом переходе между вкладками User Studio (`Посты` → `Статистика`) повторно вызывается `POST /api/studio/stats/update`.

1. **Расширение кэша `localStorage` (`src/features/studio/lib/stats-cache.ts`):**
   - Перевести ключ кэша на новую версию `cf.studio.stats.v2` (без поддержки старой `v1`).
   - В запись среза кэша (`CachedDashboardEntry`) добавить опциональное поле `defaultRuns?: StatsRunsPagePayload`.
   - Сохранять `defaultRuns` в ту же запись фильтра, когда `runsFilter` находится в дефолтном состоянии (первая страница, `status === "all"`, `errorCode === "all"`, пустые `search` и `promptConfigHash`).
   - При смене `syncToken` все устаревшие записи (и `dashboard`, и `defaultRuns`) по-прежнему очищаются целиком.
2. **Оптимизация цикла синхронизации (`src/features/studio/model/stats.store.ts`):**
   - При первичной гидратации после F5 / нового входа в приложение немедленно поднимать из `localStorage` и `dashboard`, и `defaultRuns` (экран и таблица прогонов отрисовываются мгновенно).
   - Выполнить 1 лёгкий запрос сверки `POST /api/studio/stats/update`:
     - если `syncToken` совпал и в кэше есть `dashboard` (и `defaultRuns` для подробных режимов `cron`/`dev`) — **не отправлять ни `GET /dashboard`, ни `GET /runs`**; обновить только метаданные (`lastSyncedAt`, `activeRunsBySource`, `lastCheckedAtMs`).
     - если `syncToken` изменился — очистить кэш и выполнить `GET /dashboard` (+ `GET /runs` для подробных режимов).
   - Добавить клиентский in-memory cooldown (вынести константу в конфиг/модуль стора, ориентир — `60_000 мс`) для автоматического запуска из `useEffect` (`syncAndLoadStats({ auto: true })`):
     - если данные уже загружены в памяти стора (`state.hydrated && state.dashboard !== null`) и с последней успешной сверки прошло меньше 60 секунд, переход с другой вкладки Studio обратно на `/studio/stats` не отправляет даже `POST /update` (**0 сетевых запросов**);
     - явный клик по кнопке «Обновить» вызывает `syncAndLoadStats({ auto: false })` и всегда запускает сверку немедленно.
   - При переключении фильтра (`updateStatsFilter`) при кэш-хите по `filterKey` под актуальным `syncToken` восстанавливать одновременно и `dashboard`, и `defaultRuns` без сетевых запросов.

---

### Шаг 4. Редизайн типографики, цен, проблемных карточек, кастомных селектов и анимаций

#### 4.1. Чистый современный формат цен и цифр (`src/features/studio/lib/format.ts` и секции)
- Заменить формат `Intl.NumberFormat("ru-RU", { currency: "USD" })` (выдающий `0,003 $` и `0,000 $`) на современный читаемый формат с `$` спереди (`$0.17`, `$0.056`, `$12.40`) и защитой от обнуления малых положительных сумм (никогда не показывать `$0.000` для `value > 0` — использовать `$0.0004` или `<$0.001`).
- Добавить хелпер `formatCents(usdValue)` для понятного отображения копеечных шагов в центах (`17.0¢`, `7.4¢`, `5.6¢`, `0.04¢`).
- В KPI-плитках и Hero-карточках (`EconomicsSection.tsx`, `SummaryOverviewSection.tsx`, `ReliabilitySection.tsx`) заменить курсивный serif (`font-display italic`) у чисел и цен на чистый современный sans (`font-sans font-semibold tracking-tight tabular-nums`), сохранив Spectral для заголовков разделов и карточек.

#### 4.2. Карточка «Доли расходов по этапам» (`EconomicsSection.tsx`)
- Оставить слева компактный Donut (`DonutBreakdownChart`), а справа сделать **ранжированный рейтинг «по местам и по центам»**:
  - сортировать этапы строго по убыванию стоимости (`#1` — самый дорогой этап, `#8` — самый дешёвый; аналогично `#1..#7` в режиме `Validation ×7`);
  - в каждой строке без обрезаний `...` показывать: ранг `#1..#8`, цветной индикатор, короткое название этапа, долю `%`, **цену в центах (`7.4¢`)** и в долларах (`$0.074`), а второй компактной строкой — среднее на прогон в центах, среднее время шага и янтарный бейдж потерь в центах (только если `wastedCost > 0`).

#### 4.3. Карточка «Структура потерь и переделки» (`EconomicsSection.tsx`)
- Устранить пустой вертикальный разрыв между Donut и блоком `Rework`: выстроить плотную вертикальную компоновку (`flex h-full flex-col justify-between gap-4`) без «летающих» элементов.
- Сократить подписи сегментов, чтобы они никогда не резались многоточием `...` (`Полезные (успешные)`, `Потери на ретраях`, `Сгоревшие прогоны`), и выводить суммы в центах + `$`.
- Расширить нижний аналитический блок `Rework` (переделка): показывать не одну абстрактную полосу, а 2-сегментную разбивку на `Validation` (`¢` и `%`) и `Regeneration` (`¢` и `%`), плюс строку сопоставления «на 1 готовый пост: чистая цена в ¢ vs эффективная цена в ¢». Для удобства пробросить `validationCost` и `regenerationCost` в `StatsEconomicsData` (или брать из уже рассчитанных `economics.pipelineSteps`).

#### 4.4. Карточка «Топ-10 маркеров и проблем» (`QualitySection.tsx`)
- Убрать `RankedHorizontalBarChart` для этого блока (он резал длинные подписи на оси Y и оставлял пустое белое дно при 2–4 строках).
- Заменить на плотный **аналитический список-рейтинг проблем** на базе `describeIssueCode(code)`:
  - в каждой строке: моно-бейдж кода (`M04`, `C02`, `groundedness`), **полное русское название проблемы из справочника**, бейдж категории/чекера, справа количество (`4×`) и долю (`36.4%`), под строкой — плавно анимированная полоса доли;
  - в нижней части карточки при малом числе строк добавлять компактную сводку распределения по категориям (`AI-маркеры`, `Структура`, `Фактология`, `Комплаенс`, `Голос`), чтобы карточка была аналитически насыщенной и сбалансированной по высоте с соседним блоком `5 чекеров`.
- Проверить, используется ли `RankedHorizontalBarChart.tsx` где-то ещё; если больше нигде не используется — удалить мёртвый файл.

#### 4.5. Кастомный компонент выпадающего списка `StudioSelect`
- Создать переиспользуемый клиентский компонент `src/features/studio/ui/common/StudioSelect.tsx` в стиле Editorial Studio (для переиспользования во всех вкладках Studio):
  - триггер-кнопка в единой стилистике с `PillTabs` (без нативной OS-стрелки, с `ChevronDown` из `lucide-react`, плавно поворачивающейся при раскрытии);
  - выпадающий список в `AnimatePresence` + `motion.div` (плавное появление fade + scale/translateY), скролл для длинных списков, галочка `Check` на выбранном пункте, опциональная подпись/подсказка элемента;
  - закрытие по клику снаружи и `Escape`, навигация стрелками и `Enter`, корректные `aria-expanded` / `role="listbox"` / `role="option"`.
- Заменить на `StudioSelect` все 4 нативных `<select>`:
  - `StatsControls.tsx`: выбор пиллара и выбор профиля моделей;
  - `RunsRegistrySection.tsx`: выбор статуса прогона и выбор кода ошибки (с понятными названиями из `ERROR_CATALOG`).

#### 4.6. Плавные анимации (`motion/react` + Recharts) и снятие визуального перегруза
- Использовать уже установленный `motion/react` (опираясь на паттерны из `PillTabs.tsx` и `StudioShell.tsx`, под общим `<MotionConfig reducedMotion="user">`):
  - плавные переходы `AnimatePresence mode="wait"` + `motion.div` при смене режима (`Cron / Dev / Общий`), переходе между пустым состоянием и дашбордом в `StatsView.tsx`, переключении `8 этапов ↔ Validation ×7` в `EconomicsSection.tsx` и свитчере профилей в `ModelRadarSection.tsx`;
  - плавные анимации открытия/закрытия модалок предпросмотра прогона (`RunsRegistrySection.tsx`) и панели диффа промптов (`PromptCompareSection.tsx`);
  - плавные перерисовки на Recharts (`isAnimationActive={true}`, короткие `animationDuration` ~350–420 мс с `animationEasing="ease-out"`) в `DonutBreakdownChart`, `SpendTrendChart`, `ErrorCodesBarChart`, `CheckersPairedChart`, `PillarVerdictsChart`;
  - плавная анимация ширины у горизонтальных индикаторов/полос прогресса (маркеры, Rework, Runway, DraftJudge, Eval) через `motion.div`.
- Проверить визуальную плотность всех секций: убрать дублирующиеся длинные подзаголовки, выровнять отступы и высоты соседних карточек в 2- и 3-колоночных сетках, чтобы на экране было меньше визуального шума и больше конкретной аналитики (цены в центах, средние на 1 пост, точные маркеры и причины).

---

## 3. Архитектурные требования, организация кода и комментарии

- **Границы FSD:**
  - Конфигурация и справочник маркеров (`statistics.config.ts`, `issue-markers.ts`) живут в `src/features/statistics/config/` отдельно от логики расчёта (`lib/`) и БД (`server/`).
  - Типы и интерфейсы хранятся строго в `src/features/statistics/types/statistics.types.ts` и `src/features/studio/model/stats.types.ts`.
  - Новый переиспользуемый `StudioSelect.tsx` размещается в `src/features/studio/ui/common/` рядом с `PillTabs.tsx` и `StudioCard.tsx` (не внутри `ui/stats/`).
  - Без legacy-адаптеров: старый кэш `cf.studio.stats.v1` и удалённые JSON-колонки `StatsSyncState` не поддерживаются.
- **Чистота клиентского бандла:** `issue-markers.ts` не должен импортировать Prisma или Node-модули, чтобы безопасно использоваться в клиентских секциях под Turbopack.
- **Комментарии:** писать комментарии **только** для важных и неочевидных решений (почему `topIssues` строится из `ValidationRun.checks` с вычитанием `summary.dropped`, зачем `cooldownUntil > now()` в `chunksFingerprint`, почему 60s cooldown действует только для `auto`-синхронизации, но не для кнопки «Обновить»). Тривиальные операции не комментировать.

---

## 4. Явно обозначенные неопределённости (уточнить по коду при реализации)

- **Нормализация цитат при вычитании `summary.dropped`:** перед реализацией проверить в `src/features/validation/Validation/steps/synthesizer/` формат `SynthesizedDropped.quote` — совпадает ли она дословно с `CheckerIssue.quote` или обрезается/нормализуется по пробелам. При сравнении использовать безопасную нормализацию (`trim` + схлопывание пробелов) и при отсутствии точного совпадения не ронять сборку.
- **Размер `defaultRuns` в `localStorage`:** убедиться, что сохранение 1-й страницы реестра (20 компактных строк без `finalBody`) не вызывает частых `QuotaExceededError` на 12 кэшированных фильтрах; при переполнении квоты корректно сбрасывать `defaultRuns` / старые срезы по LRU.

---

## 5. Минимальное тестирование (выполняется в конце реализации)

1. **Unit-тесты (`npm run test:statistics`):**
   - `rollup-builder`: маркеры `M01..M22` и `C01..C08` извлекаются из `ValidationRun.checks[].issues[].reason`, при этом находки, попавшие в `summary.dropped`, исключаются из `topIssues`; при `summary === null` корректно берутся находки из `checks`;
   - `issue-markers`: `describeIssueCode` возвращает полные русские названия для `M04`, `C02` и `groundedness:medium`;
   - `stats-cache`: сохранение/чтение `defaultRuns` вместе с `dashboard`, сброс при смене `syncToken`;
   - `format`: `formatUsd` и `formatCents` на малых и больших значениях (`0`, `0.0004`, `0.013`, `0.17`, `12.45` — без `0,000 $`).
2. **Проверка миграции и `cooldownUntil` на БД:**
   - убедиться, что `StatsSyncState` не содержит `inventorySnapshot` / `promptRevisionsSnapshot`;
   - прогнать `npm run stats:rebuild` (проверить автоматический rebuild по `ROLLUP_SCHEMA_VERSION = 2` и появление точных `M..`/`C..` в роллапах, если в БД есть прогоны);
   - проверить, что изменение `cooldownUntil` чанка с будущего на прошедшее меняет `chunksFingerprint` и `syncToken`.
3. **Сборка, линтер и визуальная проверка:**
   - `npm run typecheck`, `npx eslint` по затронутым файлам, `npm run test:pipeline`, `npm run test:pipeline-run` и `npm run build` — без ошибок;
   - проверка в браузере: при F5 с неизменным `syncToken` уходит только `POST /update` (без `GET /dashboard` и `GET /runs`), переходы между вкладками в пределах 60 сек не делают сетевых запросов; все 4 визуальные проблемы (обрезание `groundedness:medium`, пустое пространство, рейтинг этапов с центами, «летающая» структура потерь, нативные `<select>`) исправлены, анимации плавные в светлой и тёмной темах.

> **Документация в этот план не входит:** обновление `StatisticsPlanBFeature.md`, `StatisticsPlan.md` и `PROJECT_MAP.md` выполняется отдельным шагом после реализации рефакторинга.
