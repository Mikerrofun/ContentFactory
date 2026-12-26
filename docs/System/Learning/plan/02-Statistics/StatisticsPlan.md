> **Статус: НЕ РЕАЛИЗОВАНО (UI/API вкладки; серверный слой агрегаций уже создан в Этапе 0 `BeforeLearning`, план актуализирован 26.12.2026).**
> **Этап 2** в системе [LearningPlan.md](../LearningPlan.md).
> Опирается на реализованный фундамент данных и телеметрии ([BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md), [BeforeLearningRefactoringPlan.md](../00-BeforeLearning/BeforeLearningRefactoringPlan.md)) и готовый серверный слой `src/features/analytics/server/aggregations.ts` (`listPipelineRuns`, `getPipelineOverviewStats`, `getValidationQualityStats`, `getAngleWinRateStats`, `getChunkStockStats`). Живёт на вкладке **«Статистика»** User Studio ([FrontendSplitAndAuthPlan.md](../01-FrontendSplitAndAuth/FrontendSplitAndAuthPlan.md)).

---

# Этап 2. Полная система статистики (Витрина данных и контрольная панель)

**Главная цель:** сделать вкладку **«Статистика»** первым живым экраном нового фронтенда — чтобы она одновременно:
1. давала полную картину работы текущего пайплайна (деньги, скорость, ошибки, качество валидации, поведение моделей, запас чанков);
2. заранее содержала структурированные **слоты под метрики будущих этапов** (выборы 1-2-3, процент правок человека, эффективность правил самообучения) — как спецификацию того, какие именно данные система будет собирать на Этапах 3–6.

---

## 1. Глобальные фильтры и срез данных

Все аналитические блоки на странице реагируют на единую верхнюю панель фильтров (передаются параметрами в серверный API агрегации):
- **Период:** `7 дней | 30 дней | 90 дней | Всё время | Свой диапазон`.
- **Источник (`source`):** `Все | Боевые (cron) | Разработка (dev) | Калибровка` *(ключевой фильтр из Этапа 0, чтобы тесты не смешивались с продакшеном)*.
- **Пиллар (`type`):** `Все | PROOF | METHOD | TRUST | HUMAN`.
- **Профиль моделей (`modelProfile`):** `Все | Base | Gemini | ClaudeHub` *(данные появляются после Этапа 0)*.

---

## 2. Блоки статистики, живые уже на Этапе 2 (по текущим данным + Этап 0)

### Блок 1 — Экономика и скорость (FinOps + Performance)
**Источники в БД:** `PipelineRun.costs` (7 собственных шагов), `ValidationRun.costs` (`targetKind = "generated"`, 7 плоских подэтапов без `slots A/B`), `PipelineRun.status`, `PipelineRun.modelProfile`, `PipelineRun.durationMs`, `PipelineRun.createdAt`. Совмещение на чтении — `mergePipelineAndValidationCosts()` (`src/shared/lib/costs.ts`, уже используется в `getPipelineOverviewStats()`).

- **Верхние KPI-карточки:**
  - **Общие расходы за период** (USD).
  - **Средняя цена 1 успешного поста** (сумма merged `costs` по `status = generated` / кол-во `generated`).
  - **Эффективная цена 1 готового поста** (ВСЕ расходы, включая сгоревшие `failed`, делённые на число `generated`) — показывает реальную стоимость с учётом падений.
  - **Прогноз бюджета недели (×21 прогон)** и месяца (×84–90 прогонов) по текущему профилю.
  - **Средняя, p50 и p95 длительность прогона** (мин/сек) — контроль влияния новых промптов и провайдеров на скорость (уже считается в `getPipelineOverviewStats()`).
- **Разбивка расходов:** 7 собственных шагов в `PipelineRun.costs` (`eval`, `cleaned`, `drafts` со слотами `1/2/3`, `judge`, `regeneration`, `punctuation`, `title`) + **7 подэтапов валидации** в `ValidationRun.costs` (`analyst`, 5 чекеров, `synthesizer`; доля в % и средняя цена шага/подэтапа).
- **Сравнительная таблица профилей моделей (`Base` vs `Gemini` vs `ClaudeHub`):**
  - кол-во прогонов, Success Rate %, средняя цена, средняя длительность, доля `pass` в валидации.
- **Динамика по дням/неделям:** график «расходы + количество прогонов + средняя длительность» (с отметками дат обновлений/откатов промптов из `PromptRevision` и `switchEvents`!).

### Блок 2 — Надёжность пайплайна и карта ошибок (Reliability)
**Источники в БД:** `PipelineRun.status`, `PipelineRun.stepErrors` + `ValidationRun.stepErrors` (единый контракт `StepErrorEntry`: `step`, `message`, `fatal`, `attempts`, `model`, `at`), `PipelineRun.costs` / `ValidationRun.costs` (`fallback`, `attempts`, `model` по каждому шагу), `RegenerationRun`, `PunctuationRun`.

- **Воронка статусов:** `Всего → retrieved → evaluated → generated` vs `failed` (**Success Rate %**).
- **Карта ошибок и падений по шагам:** объединённая агрегация `PipelineRun.stepErrors` + `ValidationRun.stepErrors` (с полем `source: "pipeline" | "validation"`, `fatal` vs нефатальные ретраи/откаты — уже считается в `getPipelineOverviewStats()`) + `PipelineRun.error` (префикс `[lastStep]`) для последних фатальных сбоев.
- **Надёжность провайдеров и моделей:**
  - процент срабатывания `fallback`-моделей и среднее `attempts` **по каждому шагу/подэтапу** из `StepCostsMap` (`fallbackRate`, `totalAttempts`);
  - сводка по фактически сработавшим моделям каждого шага (из `StepCostEntry.model`).
- **Статистика пост-обработки:**
  - `Regeneration`: распределение `done` / `skipped` / `failed`, доля режимов `surgical` vs `deep`, средняя дельта `antiCount` из `diff`.
  - `Punctuation`: распределение `done` / `clean` / `failed`, среднее `errorCount`, средний `score`, среднее `durationMs`.

### Блок 3 — Качество генераций, чекеры и версионирование промптов (Quality)
**Источники в БД:** `ValidationRun` (`targetKind = "generated"`), `EvalRun`, `DraftJudge` (`winnerAngleId`, `winnerInstruction`), **`PipelineRun.promptSnapshot`** (таблица `Post` до Этапа 3 пуста!), `PromptRevision`.

- **Вердикты валидации (`pass` / `warn` / `fail`):** общий % и разбивка по 4 пилларам.
- **Профиль 5 чекеров валидации:** средний `score` по `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure` + доля `agreedByBoth = true`.
- **Топ-10 самых частых проблем/маркеров** из `ValidationRun.summary.issues[]` (например, `M05`, `C04`, типовые срабатывания `voice_tone`) — напрямую показывает, что нужно чинить в первичных промптах.
- **Качество контекста (`EvalRun`):** средние `coherence`, `coverage`, `legibility`, `noise`, `composite`.
- **Статистика углов `DRAFT_ANGLES` в `DraftJudge`:** таблица/график win-rate 6 углов (`facts`, `scene`, `curiosity`, `conversational`, `problem-solution`, `anti-myth`) в разрезе пилларов — что сейчас чаще выбирает слепой LLM-судья.
- **Эффект версий промптов (благодаря `PromptRevision` из Этапа 0):** сравнение качества (`pass`-rate, средний score чекеров, длительность, цена) **до и после** изменения ключевых промптов (`VOICE`, `Regeneration_Prompt`, `Generation_Judge_Rules` и др.).

### Блок 4 — Здоровье базы знаний (Content Inventory & Runway)
**Источники в БД:** `Chunk` (`type`, `pillar`, `depletion`, `useCount`, `cooldownUntil`, `isHumanFinal`).

- **Количество чанков по 6 типам:** `case`, `knowledge`, `fact`, `best` (отдельно исходные vs `isHumanFinal = true`), `swipe`, `audience`.
- **Запас свежего ядра по 4 пилларам:** сколько `case` и `knowledge` имеют `depletion <= 0.7` (и без активного `cooldown`), расчёт ориентировочного **Runway в неделях** (исходя из 7 утверждённых постов/нед).
- **Топ «изнашиваемых» и самых часто используемых чанков** (оживёт полностью на Этапе 4).

### Блок 5 — Реестр всех прогонов (таблица с фильтрами и пагинацией)
- Поиск и фильтрация по всей базе (без лимита 100 строк; поверх готового `listPipelineRuns()` в `src/features/analytics/server/aggregations.ts`).
- Колонки: дата, источник (`dev/cron/calibration`), пиллар, профиль моделей, якорь/тема, заголовок (**`PipelineRun.finalTitle`**), вердикт валидации, статус регенерации/пунктуации, цена (merged), длительность, статус.
- Действия: для роли `dev` — быстрая ссылка «Открыть в Dev» / «Сравнить в `/dev/compare`»; для всех — предпросмотр готового текста из **`PipelineRun.finalBody`** (до Этапа 3 таблица `Post` пуста; после Этапа 3 можно добавить бейдж/ссылку, если прогон утверждён в `Post`).

---

## 3. Зарезервированные слоты статистики будущих этапов (на Этапе 2 — пустые каркасы)

Отображаются в отдельном разделе (или подвкладке **«Метрики обучения и редакции»**) с понятным статусом *«Ожидает запуска Этапов 3–6»*, чтобы сразу видеть полную целевую систему метрик:

### Блок 6 — Редакционная эффективность и выборы копирайтера *(активируется на Этапе 3)*
- **Acceptance Rate:** % недельных сетов, где выбран победитель (не нажато «Все 3 не подходят») + разбивка причин брака.
- **North Star — Human Edit Distance (HED):** средний % переписанного копирайтером текста (`Post.draft → Post.final`) в динамике по неделям.
- **Zero / Light-Edit Rate:** доля постов, принятых с правками < 10%.
- **Карта зональных правок:** в какой зоне копирайтер правит чаще всего (`title`, `hook`, `body`, `ending`, `lexicon`, `facts`) — мгновенно подсвечивает системные проблемы вроде шаблонных финалов/CTA.
- **Конфликты с перегенератором (Reversion Rate):** как часто человек отменяет правку, внесённую `RegenerationRun`.
- **Битва моделей в слепом сравнении:** если внутри сета из 3 разные профили (`Gemini` vs `ClaudeHub` vs `Base`), рейтинг **среднего места (1.0 .. 3.0)** и % побед каждого профиля по реальным выборам живого копирайтера!
- **Совпадение LLM-судьи с человеком:** корреляция между выбором `DraftJudge` / скорами `ValidationRun` и 1-м местом копирайтера.

### Блок 7 — Статистика работы самообучения *(активируется на Этапе 6)*
- **Воронка правил (`Rule`):** всего кандидатов → `exception` → `pending_approval` → `active` → `veto` (откатано).
- **Эффективность активных правил и обновлений промптов:** дельта `Human Edit Distance` и `pass`-rate до/после включения конкретного правила или `PromptRevision`.
- **Частота откатов / вето** и ошибки агента-экстрактора правил (сколько циклов извлечения отработало чисто vs с ошибками).
- **Пополнение живого банка `BEST`:** сколько финалов копирайтера прошли повторную валидацию `human_final` и вошли в эталоны (`isHumanFinal = true`).

---

## 4. Поток данных вкладки «Статистика»

```text
[UI Фильтры: period, source, pillar, modelProfile]
        │
        ▼
[GET /api/studio/stats?...  +  GET /api/studio/runs?page=...&limit=...]
        │  (тонкие обёртки с проверкой сессии поверх готового src/features/analytics/server/aggregations.ts)
        ▼  (maybeSweepStaleRuns() + серверные агрегации без тяжёлых JSON и без LIMIT 100)
  ├─ getPipelineOverviewStats()   — PipelineRun.costs (7) + ValidationRun.costs (7), stepErrors (StepErrorEntry), durationMs (avg/p50/p95), status
  ├─ getValidationQualityStats()  — ValidationRun (targetKind="generated"): verdict, costs по 7 подэтапам, ошибки (достроить скоры чекеров и топ summary.issues)
  ├─ getAngleWinRateStats()       — DraftJudge.winnerAngleId
  ├─ getChunkStockStats()         — Chunk (типы, depletion <= 0.7, isHumanFinal)
  ├─ listPipelineRuns()           — реестр с пагинацией, finalTitle, merged costs и метаданными якоря
  └─ (добавить на Этапе 2)        — EvalRun, RegenerationRun, PunctuationRun, таймлайн/switchEvents из PromptRevision и PipelineRun.promptSnapshot
        │
        ▼
[Компактный JSON-ответ → рендер KPI, графиков, таблиц и слотов будущих метрик]
```

---

## 5. Статус решений по Этапу 2

### Утверждено
- «Статистика» — **первая живая вкладка** User Studio; от неё выстраиваются требования к собираемым данным для последующих этапов.
- Включает **полный набор блоков** (Экономика/скорость, Надёжность/ошибки, Качество/чекеры/углы/промпты, Запас чанков, Реестр прогонов) + **пустые слоты** под будущие метрики копирайтера и самообучения.
- Считаем **деньги (USD)** и **длительность**, без подсчёта токенов.
- Серверные агрегатные запросы вместо клиентского обсчёта `GET /api/runs (LIMIT 100)`.

### Ещё на уточнении
- Библиотека визуализации графиков на фронте (лёгкие кастомные SVG/CSS-бары в стиле «Editorial Studio» без тяжёлых зависимостей vs `recharts` / аналог).
- Группировка внутри страницы «Статистика»: одна длинная прокручиваемая страница с секциями или подвкладки (`Обзор и деньги | Качество и модели | База чанков | Обучение [скоро] | Все прогоны`).
- Нужен ли экспорт статистики (CSV/JSON) на 1-м этапе или только просмотр в вебе.
