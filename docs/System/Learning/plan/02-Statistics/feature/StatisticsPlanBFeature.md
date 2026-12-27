**Дата:** 27.12.2026  
**Теги:** `#features` `#statistics` `#rollups` `#studio-ui` `#recharts`  
**Основа:** [StatisticsPlanB.md](../plan/StatisticsPlanB.md) · опирается на контракты [StatisticsPlanAFeature.md](./StatisticsPlanAFeature.md)

---

# Система статистики конвейера (Подэтап 2B)

> **Коротко:** вместо тяжёлых пересчётов «на лету» при каждом открытии страницы статистика теперь живёт в дневных роллапах (`StatsDailyRollup`) и снапшотах (`StatsSyncState`), обновляется лениво только при реальных изменениях в БД, кэшируется в `localStorage` по `syncToken` и отображается в живом интерфейсе User Studio с графиками на Recharts в 3 режимах (`Cron`, `Dev`, `Общий`).

---

## 1. Как всё устроено (4 слоя)

Статистика полностью вынесена из `runPipeline` — генерация постов не тратит время на аналитику и не зависит от неё.

```text
  [1] База данных (Prisma / Postgres)
      ├── StatsDailyRollup  — разреженные дневные агрегаты завершённых прогонов
      └── StatsSyncState    — 1 строка "global": Watermark + syncToken + снапшоты базы и промптов
              ▲
  [2] Серверный модуль  src/features/statistics/
      ├── updateStatistics() — ленивая проверка свежести + Dirty-Bucket Recompute
      ├── rollup-builder     — чистая сборка бакетов (цены, ошибки, чекеры, углы, промпты)
      ├── rollup-merger      — сложение бакетов за период (p50/p95, %, радар, тренд)
      └── queries            — дашборд, сравнение promptConfigHash, реестр и предпросмотр
              ▲
  [3] API с авторизацией  /api/studio/stats/*  (requireStudioSession: user + dev)
      ├── POST /update               — проверка свежести и пересчёт
      ├── GET  /dashboard            — готовый срез под выбранный режим и фильтры
      ├── GET  /runs                 — пагинированный реестр прогонов
      ├── GET  /runs/[id]/preview    — текст finalBody, цены и ошибки прогона
      └── GET  /prompt-compare       — дифф изменившихся файлов между двумя хэшами промптов
              ▲
  [4] Клиент User Studio  src/features/studio/
      ├── stats.store.ts (useSyncExternalStore) + stats-cache.ts (localStorage)
      └── StatsView → секции + 6 типов диаграмм на Recharts
```

---

## 2. Как обновляются данные

### На сервере: ленивый `updateStatistics()`

Вместо полного пересканирования всех прогонов оркестратор проверяет **3 лёгких маркера свежести**:

1. **Прогоны (`PipelineRun` со статусом `generated | failed`):** точное равенство тройки `(lastRunId, terminalRunsCount, lastTerminalUpdatedAt)`. Незавершённые `pending / retrieved / evaluated` прогоны **не** запускают пересчёт — они просто отображаются счётчиком «В работе».
2. **База чанков (`Chunk`):** один агрегатный SQL-отпечаток (`chunksFingerprint`).
3. **История промптов (`PromptRevision` + активные версии 32 файлов):** один отпечаток (`revisionsFingerprint`).

| Ситуация | Что делает `updateStatistics()` |
|---|---|
| Все 3 маркера совпали | Мгновенный выход (`updated: false`), прежний `syncToken` |
| Появился новый завершённый прогон | **Dirty-Bucket Recompute:** пересчитывает роллапы только за затронутые даты (обычно 1–2 дня) |
| Прогон удалён или сменилась версия схемы | **Полный rebuild** всех дневных бакетов |
| Изменились чанки или промпты | Пересобирает только соответствующий снапшот в `StatsSyncState` |

Параллельные вызовы защищены дедупликацией в памяти (`inFlightSync`) и Postgres-локом `pg_try_advisory_xact_lock` внутри транзакции, обёрнутой в `withDbRetry`.

### На клиенте: строгий 4-шаговый цикл + кэш `localStorage`

При открытии `/studio/stats`, после F5 и по кнопке «Обновить»:

1. **Показать кэш и попросить бэк проверить свежесть:** если в `localStorage` (`cf.studio.stats.v1`) есть срез под текущий фильтр, экран отрисовывается сразу; одновременно уходит `POST /api/studio/stats/update`.
2. **Бэкенд проверяет маркеры:** при необходимости пересчитывает грязные даты и возвращает `{ updated, syncToken, lastSyncedAt, activeRunsBySource }`.
3. **Решение по `syncToken`:**
   - токен совпал и срез есть в кэше → **`GET /dashboard` не отправляется вообще**;
   - токен изменился → весь старый кэш очищается, и клиент запрашивает свежий `GET /dashboard` (+ `GET /runs`).
4. **Обновление UI:** свежие данные сохраняются в стор и `localStorage` (до 12 срезов по LRU), компоненты и графики реактивно перерисовываются.

---

## 3. Две новые таблицы в БД

Миграция `20261227230000_add_statistics_rollups` (применена по ручному протоколу `docs/DB_MIGRATIONS.md`):

| Таблица | Зернистость | Что внутри |
|---|---|---|
| **`StatsDailyRollup`** | 1 строка на встретившуюся комбинацию `(дата UTC, source, modelProfile, pillar)` | • Счётчики: `totalRuns`, `generatedRuns`, `failedRuns`, `zombieRuns`<br>• Деньги: `totalCost`, `goodCost`, `wastedCost`, `failedRunCost`, `retryWasteCost`, `reworkCost`<br>• Скорость: `durationSumMs`, `durationCount`, массив `durationsMs` для точных `p50`/`p95`<br>• 6 JSON-агрегатов: шаги (`stepsJson`), модели (`modelsJson`), раздельные ошибки (`pipelineErrorsJson`, `validationErrorsJson`), качество (`qualityJson`), когорты промптов (`promptConfigsJson`) |
| **`StatsSyncState`** | Всегда 1 строка (`id = "global"`) | • `rollupSchemaVersion`, `syncToken`, `lastSyncedAt`<br>• Watermark завершённых `PipelineRun`<br>• `chunksFingerprint` + `inventorySnapshot` (6 типов чанков, Runway, топ-10 изношенных)<br>• `revisionsFingerprint` + `promptRevisionsSnapshot` (события правок/откатов для маркеров тренда) |

---

## 4. Что умеет интерфейс «Статистика» (`/studio/stats`)

Дизайн выполнен в системе **Editorial Studio** (Spectral + Inter, `tabular-nums`, автоматическая адаптация диаграмм Recharts под светлую и тёмную темы через CSS-переменные `globals.css`).

### 3 режима просмотра и фильтры
- **`Cron`** — подробная продакшн-аналитика (включая прогноз бюджета недели `×21` и месяца `×90`). Если прогонов ещё нет — показывается аккуратная заглушка, при этом блок «База знаний и Runway» остаётся видимым.
- **`Dev`** — подробная аналитика разработки + компактный чекбокс **`+ calibration`**.
- **`Общий`** — краткая сводка: 4 верхних KPI, кольцевая диаграмма + таблица сравнения 3 контуров (`Cron` vs `Dev` vs `Calibration`), компактный тренд расходов и краткий Runway.
- **Фильтры:** период (`7д / 30д / 90д / Всё / свой диапазон дат`), пиллар (`PROOF / METHOD / TRUST / HUMAN`), профиль (`Base / Gemini / ClaudeHub`), индикатор активных прогонов и кнопка «Обновить».
- **Липкая якорная навигация** (в `Cron` и `Dev`): `Экономика · Ошибки и модели · Качество и промпты · База чанков · Все прогоны · Обучение` с подсветкой активной секции.

### Блоки подробных режимов
1. **Экономика (`#economics`):**
   - Hero-карточка расходов (`good / wasted`), цены успешного и эффективного поста, `Success Rate`, скорость `avg / p50 / p95`.
   - **Donut долей расходов по этапам (%)** с переключателем между 8 шагами пайплайна и 7 подэтапами `Validation`.
   - **Donut структуры потерь:** точное 100%-разложение на полезные траты успешных постов, потери на ретраях и сгоревшие прогоны + полоса `Rework` (`validation + regeneration`).
   - **Комбинированный тренд (Stacked Bar + Line):** стек `goodCost + wastedCost`, линия прогонов или скорости на выбор и вертикальные маркеры дат правок промптов из `promptRevisionsSnapshot`.
2. **Ошибки и модели (`#reliability`):**
   - Воронка статусов, счётчик зомби-прогонов, общий `%` фоллбеков и среднее число попыток на шаг.
   - **Два строго раздельных блока ошибок — «Пайплайн» и «Валидация»:** горизонтальные графики по `ErrorCode` (`fatal` + `nonFatal` с названиями из `ERROR_CATALOG`) и разбивка «Шаг × Код ошибки».
   - **Радар моделей** с мгновенным клиентским свитчером `Все | Base | Gemini | ClaudeHub` (`%` ошибок, `%` фоллбеков, `%` потерь, топ-коды ошибок, скорость и цена вызова).
   - Пост-обработка: `Regeneration` (Donut `surgical vs deep`, дельта анти-маркеров, `editRatio`) и `Punctuation` (`clean / done / failed`, `score`, скорость).
   - Лента последних 10 ошибок с переходом в `/dev` (видна только роли `dev`).
3. **Качество и промпты (`#quality`):**
   - **Donut общих вердиктов (`pass / warn / fail`)** + **100% stacked-бары по 4 пилларам**.
   - **Парная диаграмма 5 чекеров:** средний `score` рядом с **`agreedByBoth %`** (согласие x2-ансамбля) + статистика деградации синтезатора.
   - **Топ-10 маркеров** (`M01..M22`, `C01..C08`, `checker:severity`).
   - **Рейтинг побед инструкций `DraftJudge`** (`%` побед, количество и полный текст `winnerInstruction`, реагирует на фильтр пиллара).
   - 4 шкалы `EvalRun` (0–3) + `%` обрезанных бандлов + сравнительная таблица профилей (`Base / Gemini / ClaudeHub`).
   - **Когорты `promptConfigHash` и Diff-сравнение:** выбор любых двух хэшей `A` и `B` загружает изменившиеся файлы из 32 и их `diffFromPrev`; клик по хэшу фильтрует реестр прогонов.
4. **База знаний (`#inventory`):** 6 типов чанков (для `best` отдельно показаны базовые и `+N human`), Runway по 4 пилларам и топ-10 самых изношенных чанков ядра.
5. **Реестр прогонов (`#runs`):** пагинированная таблица с фильтрами (статус, `ErrorCode`, `promptConfigHash`, поиск), модалкой предпросмотра `finalTitle` / `finalBody` и переходами в `/dev` и `/dev/compare` для роли `dev`.
6. **Слоты Этапов 3–6 (`#learning`):** сохранённые карточки-заглушки под редакционные метрики и самообучение.

---

## 5. Карта модулей и команд

| Область | Где лежит | Назначение |
|---|---|---|
| Бэкенд-подэтап | `src/features/statistics/` | `config/`, `types/`, `lib/{markers,rollup-builder,rollup-merger}.ts`, `server/{snapshots,sync,queries}.ts`, `index.ts` |
| API-роуты | `src/app/api/studio/stats/` | `update/`, `dashboard/`, `prompt-compare/`, `runs/`, `runs/[id]/preview/` (все под `requireStudioSession()`) |
| Авторизация | `src/shared/lib/auth/server.ts` | `requireStudioSession()` (пускает `user` и `dev`) |
| Клиентский стор и кэш | `src/features/studio/` | `api/stats.api.ts`, `lib/stats-cache.ts`, `model/stats.store.ts`, `model/stats.types.ts` |
| UI и графики | `src/features/studio/ui/stats/` | `StatsView`, `StatsControls`, `StatsAnchorNav`, `charts/*` (Recharts), `sections/*` |
| CLI и тесты | `package.json` | `npm run stats:rebuild` (полный rebuild), `npm run test:statistics` (unit-тесты роллапов и кэша) |

> Старый черновик `src/features/analytics/` удалён; `/api/runs` переведён на `listPipelineRuns` из `src/features/statistics/`.

---

## 6. Важные инженерные нюансы (чтобы не забыть)

- **Точное 100%-разложение потерь:** в `StatsEconomicsData` полезная доля для Donut считается как `goodOnGeneratedCost = totalCost - retryWasteCost - failedRunCost`, поэтому 3 сегмента диаграммы всегда дают ровно `100%` бюджета.
- **Сплит моделей x2-чекеров:** запись вида `"modelA + modelB"` в `ValidationRun.costs` делится по стоимости и времени 50/50 между обеими моделями (чтобы сумма по радару моделей совпадала с `totalCost`), а одинаковая пара `"modelA + modelA"` пишется одной строкой.
- **Runway по пилларам:** рассчитывается как `freshCount / (7 / 4)` (`≈ 1,75` поста на пиллар в неделю при недельном плане 7 постов на 4 пиллара); поддерживаются как массивы, так и одиночные строки в `Chunk.pillar`.
- **Чистота клиентского бандла:** классификатор транзиентных ошибок БД `isTransientDbError` вынесен из `db-retry.ts` в отдельный чистый модуль `src/shared/lib/net/db-transient.ts` (без `node:async_hooks`), чтобы `error-codes` и `step-errors` безопасно импортировались на клиенте под Turbopack.
- **Статический пререндер `/studio/stats` (Next.js 16 Cache Components):** страница не вызывает `cookies()` на сервере, а роль `dev` для ссылок в `/dev` читает из уже кэшированного SWR-хука `useSession()`.
