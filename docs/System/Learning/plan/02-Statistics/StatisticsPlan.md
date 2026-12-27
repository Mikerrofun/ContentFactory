> **Статус: РЕАЛИЗОВАНО (обновлён 28.12.2026 — Подэтапы 2A, 2B и рефакторинг 2B реализованы).**
> **Этап 2** в системе [LearningPlan.md](../LearningPlan.md).
> **Зависит от:** завершённого Этапа 0 ([BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md)) и Этапа 1 ([FrontendSplitFeature.md](../../../frontend/FrontendSplit/FrontendSplitFeature.md)).

---

# Этап 2. Система статистики и аналитики (Обзорная карта)

Документация этапа разнесена по 3 папкам: `plan/` (планы реализации), `feature/` (описания реализованных фич) и `refactoring/` (планы и отчёты по доработкам).

| Порядок | План | Фича / Рефакторинг | Что делает | Зависит от |
|---|---|---|---|---|
| **2A** | **[StatisticsPlanA.md](./plan/StatisticsPlanA.md)** ✅ | [StatisticsPlanAFeature.md](./feature/StatisticsPlanAFeature.md) | **Подготовка фундамента телеметрии и чистка legacy:** удаление всех старых адаптеров `costs` / `stepErrors`, единый справочник кодов ошибок (`ErrorCode` / `ERROR_CATALOG`), обязательный `StepErrorEntry.code` по всему пайплайну и валидации, строгая тройная стоимость `cost / goodCost / wastedCost` на всех 7 шагах пайплайна и 7 подэтапах валидации, колонка `PipelineRun.promptConfigHash`. | Этап 0 (`BeforeLearning`) |
| **2B** | **[StatisticsPlanB.md](./plan/StatisticsPlanB.md)** ✅ | [StatisticsPlanBFeature.md](./feature/StatisticsPlanBFeature.md) · ✅ [StatisticsPlanBRefactoringPlan.md](./refactoring/StatisticsPlanBRefactoringPlan.md) → [StatisticsPlanBRefactoringFeature.md](./refactoring/StatisticsPlanBRefactoringFeature.md) | **Основная система статистики:** таблицы `StatsDailyRollup` и лёгкий координатор `StatsSyncState`, ленивый `updateStatistics()` по точному равенству Watermark + fingerprints (`Chunk` с `cooldownUntil > now()` и `PromptRevision`) + Dirty-Bucket Recompute, прямое чтение справочников в `getStatsDashboard()`, точные маркеры `M01..M22`/`C01..C08` из `ValidationRun.checks − summary.dropped`, `localStorage`-кэш `v2` (`defaultRuns`) + 60s cooldown, живой UI с `StudioSelect` и графиками Recharts. | Подэтап 2A, Этап 1 (`FrontendSplit`) |

---

## Ключевые утверждённые архитектурные решения

- **Без legacy-адаптеров:** старые `PipelineRun` удаляются из БД; контракты `StepCostEntry` (`cost`, `goodCost`, `wastedCost`) и `StepErrorEntry` (`code` обязателен) работают строго без fallback-нормализаторов.
- **3 режима просмотра:** `Cron` (подробно), `Dev` (подробно + чекбокс `calibration`), `Общий` (кратко — сводка бюджета и сравнение контуров).
- **Статистика вне `runPipeline`:** обновление происходит лениво по запросу через `updateStatistics()` и точное равенство Watermark завершённых прогонов (`generated | failed`) + fingerprints `Chunk` (с `cooldownUntil > now()`) и `PromptRevision` в `StatsSyncState`, прямое чтение справочников в `getStatsDashboard()`, клиентский кэш `localStorage` (`v2` с `defaultRuns`) по `syncToken` и 60s auto-cooldown.
- **Без лишних сущностей:** на Этапе 2 не создаются `SystemAlert`, `appVersion`, `batchId`, `cleanRuns` и `knownWasteCount`.
- **Компоновка и визуализация:** единая прокручиваемая страница с верхней липкой якорной навигацией и наглядными диаграммами (доли расходов по этапам в %, потери `good / retryWaste / failed`, тренд с маркерами `PromptRevision`, раздельные ошибки `Pipeline` vs `Validation` по `ErrorCode`, радар моделей со свитчером `Base / Gemini / ClaudeHub`, вердикты по пилларам, чекеры с `agreedByBoth %`, `%` побед инструкций `DraftJudge` и Runway чанков).
