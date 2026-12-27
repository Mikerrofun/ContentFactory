> **Статус: РЕАЛИЗОВАНО (обновлён 27.12.2026 — Подэтапы 2A и 2B реализованы; запланирован рефакторинг 2B).**
> **Этап 2** в системе [LearningPlan.md](../LearningPlan.md).
> **Зависит от:** завершённого Этапа 0 ([BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md)) и Этапа 1 ([FrontendSplitFeature.md](../../../frontend/FrontendSplit/FrontendSplitFeature.md)).

---

# Этап 2. Система статистики и аналитики (Обзорная карта)

Документация этапа разнесена по 3 папкам: `plan/` (планы реализации), `feature/` (описания реализованных фич) и `refactoring/` (планы и отчёты по доработкам).

| Порядок | План | Фича / Рефакторинг | Что делает | Зависит от |
|---|---|---|---|---|
| **2A** | **[StatisticsPlanA.md](./plan/StatisticsPlanA.md)** ✅ | [StatisticsPlanAFeature.md](./feature/StatisticsPlanAFeature.md) | **Подготовка фундамента телеметрии и чистка legacy:** удаление всех старых адаптеров `costs` / `stepErrors`, единый справочник кодов ошибок (`ErrorCode` / `ERROR_CATALOG`), обязательный `StepErrorEntry.code` по всему пайплайну и валидации, строгая тройная стоимость `cost / goodCost / wastedCost` на всех 7 шагах пайплайна и 7 подэтапах валидации, колонка `PipelineRun.promptConfigHash`. | Этап 0 (`BeforeLearning`) |
| **2B** | **[StatisticsPlanB.md](./plan/StatisticsPlanB.md)** ✅ | [StatisticsPlanBFeature.md](./feature/StatisticsPlanBFeature.md) · 📋 [StatisticsPlanBRefactoringPlan.md](./refactoring/StatisticsPlanBRefactoringPlan.md) | **Основная система статистики:** таблицы `StatsDailyRollup` и `StatsSyncState`, ленивый `updateStatistics()` по точному равенству Watermark + Dirty-Bucket Recompute, серверный модуль `src/features/statistics/`, API `/api/studio/stats/*`, `localStorage`-кэш по `syncToken`, живой UI в 3 режимах (`Cron` / `Dev + calibration` / `Общий`) с диаграммами Recharts. | Подэтап 2A, Этап 1 (`FrontendSplit`) |

---

## Ключевые утверждённые архитектурные решения

- **Без legacy-адаптеров:** старые `PipelineRun` удаляются из БД; контракты `StepCostEntry` (`cost`, `goodCost`, `wastedCost`) и `StepErrorEntry` (`code` обязателен) работают строго без fallback-нормализаторов.
- **3 режима просмотра:** `Cron` (подробно), `Dev` (подробно + чекбокс `calibration`), `Общий` (кратко — сводка бюджета и сравнение контуров).
- **Статистика вне `runPipeline`:** обновление происходит лениво по запросу через `updateStatistics()` и точное равенство Watermark завершённых прогонов (`generated | failed`), плюс снапшоты `Chunk` и `PromptRevision` в `StatsSyncState` и клиентский кэш в `localStorage` по `syncToken`.
- **Без лишних сущностей:** на Этапе 2 не создаются `SystemAlert`, `appVersion`, `batchId`, `cleanRuns` и `knownWasteCount`.
- **Компоновка и визуализация:** единая прокручиваемая страница с верхней липкой якорной навигацией и наглядными диаграммами (доли расходов по этапам в %, потери `good / retryWaste / failed`, тренд с маркерами `PromptRevision`, раздельные ошибки `Pipeline` vs `Validation` по `ErrorCode`, радар моделей со свитчером `Base / Gemini / ClaudeHub`, вердикты по пилларам, чекеры с `agreedByBoth %`, `%` побед инструкций `DraftJudge` и Runway чанков).
