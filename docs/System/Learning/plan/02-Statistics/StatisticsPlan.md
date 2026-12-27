> **Статус: ЧАСТИЧНО РЕАЛИЗОВАНО (обновлён 27.12.2026 — Подэтап 2A реализован, Подэтап 2B не реализован).**
> **Этап 2** в системе [LearningPlan.md](../LearningPlan.md).
> **Зависит от:** завершённого Этапа 0 ([BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md)) и Этапа 1 ([FrontendSplitFeature.md](../../../frontend/FrontendSplit/FrontendSplitFeature.md)).

---

# Этап 2. Система статистики и аналитики (Обзорная карта)

Реализация Этапа 2 разделена на **2 самостоятельных последовательных шага**, каждый оформлен в отдельный детальный план реализации без legacy-адаптеров (старые `PipelineRun` очищаются перед стартом):

| Порядок | План | Что делает | Зависит от |
|---|---|---|---|
| **2A** | **[StatisticsPlanA.md](./StatisticsPlanA.md)** ✅ ([фича](./StatisticsPlanAFeature.md)) | **Подготовка фундамента телеметрии и чистка legacy:** удаление всех старых адаптеров `costs` / `stepErrors`, единый справочник кодов ошибок (`ErrorCode` / `ERROR_CATALOG`), обязательный `StepErrorEntry.code` по всему пайплайну и валидации, строгая тройная стоимость `cost / goodCost / wastedCost` на всех 7 шагах пайплайна и 7 подэтапах валидации, колонка `PipelineRun.promptConfigHash`. | Этап 0 (`BeforeLearning`) |
| **2B** | **[StatisticsPlanB.md](./StatisticsPlanB.md)** | **Основная система статистики:** таблицы `StatsDailyRollup` и `StatsSyncState` (включая снапшоты базы чанков `inventorySnapshot` и ревизий `promptRevisionsSnapshot`), ленивый `updateStatistics()` по точному равенству Watermark + Dirty-Bucket Recompute, серверный модуль `src/features/statistics/`, API `/api/studio/stats/*`, `localStorage`-кэш по `syncToken`, живой UI в 3 режимах (`Cron` подробно / `Dev` подробно + `calibration` / `Общий` кратко) с якорной навигацией, диаграммами, `%` побед инструкций `DraftJudge`, `%` долей расходов по этапам, раздельными ошибками `Pipeline` vs `Validation` и радаром моделей. | Подэтап 2A, Этап 1 (`FrontendSplit`) |

---

## Ключевые утверждённые архитектурные решения

- **Без legacy-адаптеров:** старые `PipelineRun` удаляются из БД; контракты `StepCostEntry` (`cost`, `goodCost`, `wastedCost`) и `StepErrorEntry` (`code` обязателен) работают строго без fallback-нормализаторов.
- **3 режима просмотра:** `Cron` (подробно), `Dev` (подробно + чекбокс `calibration`), `Общий` (кратко — сводка бюджета и сравнение контуров).
- **Статистика вне `runPipeline`:** обновление происходит лениво по запросу через `updateStatistics()` и точное равенство Watermark завершённых прогонов (`generated | failed`), плюс снапшоты `Chunk` и `PromptRevision` в `StatsSyncState` и клиентский кэш в `localStorage` по `syncToken`.
- **Без лишних сущностей:** на Этапе 2 не создаются `SystemAlert`, `appVersion`, `batchId`, `cleanRuns` и `knownWasteCount`.
- **Компоновка и визуализация:** единая прокручиваемая страница с верхней липкой якорной навигацией и наглядными диаграммами (доли расходов по этапам в %, потери `good / retryWaste / failed`, тренд с маркерами `PromptRevision`, раздельные ошибки `Pipeline` vs `Validation` по `ErrorCode`, радар моделей со свитчером `Base / Gemini / ClaudeHub`, вердикты по пилларам, чекеры с `agreedByBoth %`, `%` побед инструкций `DraftJudge` и Runway чанков).
