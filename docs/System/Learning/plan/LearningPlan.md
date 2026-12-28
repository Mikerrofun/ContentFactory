> **Статус: ЧАСТИЧНО РЕАЛИЗОВАНО (обновлено 28.12.2026).**
> - **Этап 0 (`BeforeLearning`) — РЕАЛИЗОВАН** (см. [BeforeLearningFeature.md](../feature/BeforeLearningFeature.md) и [BeforeLearningRefactoringFeature.md](./00-BeforeLearning/BeforeLearningRefactoringFeature.md)).
> - **Этап 1 (`FrontendSplitAndAuth`) — РЕАЛИЗОВАН** (см. [FrontendSplitFeature.md](../../frontend/FrontendSplit/FrontendSplitFeature.md)).
> - **Этап 2 (`Statistics`: 2A + 2B + рефакторинг 2B) — РЕАЛИЗОВАН** (см. [StatisticsPlan.md](./02-Statistics/StatisticsPlan.md), [StatisticsPlanAFeature.md](./02-Statistics/feature/StatisticsPlanAFeature.md), [StatisticsPlanBFeature.md](./02-Statistics/feature/StatisticsPlanBFeature.md)).
> - **Этапы 3–6 — НЕ РЕАЛИЗОВАНЫ:** в коде присутствуют только скелетные Prisma-модели `Post`, `Rule`, `Weight`, `Episode` (`prisma/schema.prisma`) без обращений из `src/`.
> - **Новый порядок оставшихся этапов (утверждён 28.12.2026):** `3 Depletion` → `4 Cron` → `5 EditorialWorkspace` → `6 SelfLearningEngine`.
> - План разбит на **7 самостоятельных подэтапов** в подпапках ниже — каждый подэтап описывает свои потоки данных, сущности, состояния и открытые вопросы.

---

# Самообучение и редакционный контур (Мастер-план)

**Главная цель:** превратить ContentFactory из инструмента разработчика в **замкнутый самообучающийся редакционный конвейер**, в котором:
1. система заранее (кроном) готовит недельный запас постов (**7 слотов × 3 варианта**);
2. копирайтер раз в неделю заходит в пользовательский кабинет, ранжирует 3 варианта (**1-е / 2-е / 3-е место** или бракует сет целиком), дорабатывает победителя и утверждает 7 постов на неделю;
3. износ чанков (`depletion`) списывается **только по утверждённому победителю**, при этом крон не допускает повторов внутри недели за счёт таблицы предварительных списаний;
4. система учится на **выборах (1 > 2 > 3)** и **зональных правках человека** (`deliveredBody → humanFinal`), прокачивая первичную генерацию (`G1–G7`), судью драфтов (`DraftJudge`), перегенератор и предлагая контролируемую автоподбивку промптов с 1-клик откатом.

---

## 1. Сквозной поток данных всей системы

```text
[Этап 0: BeforeLearning — фундамент данных (РЕАЛИЗОВАН + рефакторинг)]
  PromptRevision (единая история 32 промптов: 23 generation + 9 validation, вкл. 5 объединённых из кода)
  PipelineRun (+ finalTitle/finalBody, modelProfile, source, durationMs, costs 7 шагов, stepErrors StepErrorEntry, promptSnapshot)
  ValidationRun (+ автономные плоские costs 7 подэтапов без slots A/B, durationMs, error/stepErrors, targetKind: generated|regenerated|human_final, postId) + чистка схемы Post
        │
        ▼
[Этап 4: Недельный крон 7×3 + Этап 3: Pending Depletion]
  Крон (строго последовательно, concurrency=1) бронирует якоря (pre-allocation) и собирает
  7 слотов (разные пиллары) × 3 варианта PipelineRun (близкие якоря / микс моделей)
  → объединяет их в ReviewSet (в таблицу Post пока НЕ пишет!)
  → Этап 3 фиксирует pending-использование фактов/ядра в ChunkDepletionLedger (для следующих сетов SUM/3)
        │
        ▼
[Этап 1: Разделение фронта Dev / User + Вход по паролю/cookie — РЕАЛИЗОВАН]
  /dev (+ /dev/compare) ← разработчик      │      User Studio (3 вкладки) ← копирайтер/владелец
                                            │        1. Посты (Этап 5)
                                            │        2. Статистика (Этап 2 — РЕАЛИЗОВАН)
                                            │        3. Самообучение (Этап 6)
        ▼
[Этап 5: Рабочее место копирайтера (вкладка «Посты»)]
  Слепое сравнение 3 карточек PipelineRun → Ранжирование 1-е / 2-е / 3-е (или «Все 3 не подходят»)
  → Редактирование 1-го места → ТОЛЬКО утверждённый победитель попадает в Post (finalTitle/final + зональный humanDiff)
  → В Episode и ReviewSet фиксируются ссылки на все 3 PipelineRun (1 > 2 > 3 и отброшенные варианты для обучения)
        │
        ├──▶ [Этап 3: Финальный учёт чанков (Depletion)]
        │      1-е место → commit фактов/bundleHits в ChunkDepletionLedger + обновление баланса Chunk
        │      2-е и 3-е места (и Reject All) → revert предварительных записей (+ мягкий cooldown)
        │
        └──▶ [Этап 6: Движок самообучения (вкладка «Самообучение»)]
               ├─ Повторная валидация human_final → пополнение BEST (isHumanFinal=true)
               ├─ Ранжирование 1>2>3 (по связке PipelineRun + Episode) → веса Weight + DraftJudge.preferences + статистика моделей
               ├─ Повторяющиеся правки (support≥3, conflict=0) → Rule (candidate → active → veto)
               └─ Дистилляция устойчивых паттернов → Prompt Proposal → Approve → PromptRevision (с откатом по activeRevisionId)
```

---

## 2. Карта подэтапов (порядок проработки и внедрения)

| Порядок | Подэтап | Документ | Что решает (кратко) | Зависит от |
|---|---|---|---|---|
| **0** | **✅ Подготовка системы до обучения (`BeforeLearning`)** | [BeforeLearningFeature.md](../feature/BeforeLearningFeature.md) · [BeforeLearningPlan.md](./00-BeforeLearning/BeforeLearningPlan.md) · [BeforeLearningNavigationPlan.md](./00-BeforeLearning/BeforeLearningNavigationPlan.md) · [BeforeLearningRefactoringPlan.md](./00-BeforeLearning/BeforeLearningRefactoringPlan.md) | **Реализовано:** запись `finalTitle`/`finalBody` в `PipelineRun` + чистка схемы `Post` (без записи из `runPipeline`); `modelProfile`, `source`, `durationMs`, честные раздельные `costs` и `stepErrors` (`PipelineRun` / автономный `ValidationRun`); `DraftJudge.winnerAngleId`/`winnerInstruction`; `PromptRevision` + 5 объединённых промптов из кода (всего 32 файла) + `promptSnapshot`; индексы и серверные агрегации `src/features/analytics/`. **Рефакторинг:** плоский `ValidationRun.costs`, единый `StepErrorEntry`, `ValidationTargetKind.regenerated`, зеркальные папки `.md`, `db-retry.ts`, удаление `format`. | Текущий пайплайн |
| **1** | **✅ Разделение фронтенда Dev / User + Вход** | [FrontendSplitAndAuthPlan.md](./01-FrontendSplitAndAuth/FrontendSplitAndAuthPlan.md) · [FrontendSplitFeature.md](../../frontend/FrontendSplit/FrontendSplitFeature.md) | **Реализовано:** разведение Dev-панели (`/dev`, `/dev/compare`) и User Studio (3 вкладки: `Посты`, `Статистика`, `Самообучение`); вход по паролям в `.env`; подписанная `HttpOnly` cookie `cf_session` + `cf_mode`; `src/proxy.ts` + `requireDevSession()`/`requireStudioSession()`; мини-профиль с переключением режима. | — |
| **2** | **✅ Система статистики (витрина данных)** | [StatisticsPlan.md](./02-Statistics/StatisticsPlan.md) · [2A](./02-Statistics/feature/StatisticsPlanAFeature.md) · [2B](./02-Statistics/feature/StatisticsPlanBFeature.md) | **Реализовано:** строгие тройные `costs` (`cost/goodCost/wastedCost`), 17 `ErrorCode`, `promptConfigHash`, ленивые роллапы `StatsDailyRollup` + `StatsSyncState`, точные маркеры `M01..M22`/`C01..C08`, кэш `v2`, живая вкладка «Статистика» (3 режима, температура `DraftJudge`, Runway, пустые слоты под Этапы 3–6). | Этап 0, Этап 1 |
| **3** | **Учёт износа чанков (`depletion`)** | [DepletionPlan.md](./03-Depletion/DepletionPlan.md) | **Следующий шаг.** Формула износа ядра (`case`/`knowledge`) по фактам (семантика + LLM в серой зоне) и штрафам `bundleHits`; связка «баланс `Chunk.depletion` + выписка `ChunkDepletionLedger`»; Вариант А (`SUM / 3`) для `pending` между сетами; чистый `overlay` для `retrieval`; `cooldown` для `fact`/`swipe`. | Этап 0 |
| **4** | **Недельный крон-конвейер 7×3** | [CronPlan.md](./04-Cron/CronPlan.md) | Планирование недели (7 слотов × разные пиллары), каркас `ReviewSet`/`ReviewSetCandidate`, pre-allocation якорей до запуска LLM, подбор 3 близких карточек / мульти-модельные сеты, строго последовательный идемпотентный воркер (`concurrency = 1`) и ретраи до 3/3. | Этап 0, Этап 3 |
| **5** | **Рабочее место копирайтера (сеты ×3 и правки)** | [EditorialWorkspacePlan.md](./05-EditorialWorkspace/EditorialWorkspacePlan.md) | Оживление вкладки «Посты» (`/studio/posts`, сейчас на моках): готовые сеты от крона, слепое сравнение, ранжирование **1-2-3**, кнопка «Все 3 не подходят», редактор карточки, сохранение `Post.final`, зональный diff/HED/Reversion, формирование `Episode` и `commit`/`revert` в `Depletion`. | Этап 0, Этап 1, Этап 3, Этап 4 |
| **6** | **Движок самообучения (3 слоя + автоподбивка промптов)** | [SelfLearningEnginePlan.md](./06-SelfLearningEngine/SelfLearningEnginePlan.md) | Оживление вкладки «Самообучение» после накопления 20–30 живых правок: `Episode → Rule / Weight`, `DraftJudge.preferences`, повторная валидация `human_final`, пополнение `BEST (isHumanFinal=true)`, предложения автоподбивки промптов с ручным Approve / Veto / Rollback. | Этапы 0–5 + накопленные данные |

> **Почему порядок именно `0 → 1 → 2 → 3 → 4 → 5 → 6`:**
> - **Этап 0 (`BeforeLearning`)** запустил накопление истории промптов (`PromptRevision`), фактических моделей, честных цен, ошибок, длительности и готовых текстов в `PipelineRun` (`finalTitle`/`finalBody`) — без засорения таблицы `Post`.
> - **Этапы 1–2 (Разделение фронта + Статистика)** дали единую витрину: видны экономика, ошибки, качество по версиям промптов, профилям и температурам — и заранее зарезервированы «пустые слоты» под Этапы 3–6.
> - **Этапы 3–4 (Depletion → Крон)** сначала включают честный двухфазный учёт износа ядра и чистый `overlay` для `retrieval`, затем поверх них запускают последовательный недельный крон 7×3, который начинает генерировать готовые сеты `ReviewSet` (и настраивает `source = "cron"` в статистике).
> - **Этап 5 (Рабочее место копирайтера)** строится уже поверх готовых реальных сетов из крона и работающего `Depletion`, оживляет вкладку «Посты» и начинает копить чистые `Episode` (ранжирование 1-2-3 + правки).
> - **Этап 6 (Самообучение)** включается последним — только на реальных накопленных данных (без гадания на пустой базе).

---

## 3. Сводка статуса ключевых решений

### Принятые (зафиксированы во всех подпланах)
- **Финал автопайплайна и жизненный цикл `Post`:** все технические прогоны и **все 3 кандидата сета** живут в **`PipelineRun` (`finalTitle` + `finalBody`)** и объединяются в `ReviewSet`. Таблица **`Post`** очищена в Этапе 0 и оживает на Этапе 5 — туда попадает **только 1 выбранный и утверждённый копирайтером победитель** (в момент `Approve`); отброшенные варианты (2-е/3-е место и `Reject All`) остаются в `PipelineRun` и явно фиксируются ссылками в `ReviewSet` / `Episode` для самообучения.
- **Цены и ошибки без дублирования по единому контракту:** `PipelineRun.costs` (7 шагов; слоты `"1"|"2"|"3"` только у `drafts`) и `ValidationRun.costs` (7 плоских подэтапов без `slots: { A, B }`, при обратной совместимости чтения старых записей) используют один формат `StepCostsMap` (`normalizeStepCostsMap`/`sumStepCosts`); `PipelineRun.stepErrors` и `ValidationRun.stepErrors` используют единый параметризованный контракт `StepErrorEntry` (`step`, `attempts`, без `subStep`/`slot`; легаси читается в `normalizeStepErrors`). `ValidationRun` хранит свои `costs`, `durationMs`, `error` и `stepErrors` автономно (`targetKind`: `generated | regenerated | human_final`), а в API и аналитике они совмещаются по `pipelineRunId`.
- **Токены не храним** — в статистике опираемся на **деньги (USD)** и **длительность прогона**.
- **Фактические модели шагов** записываются **после завершения шага** (с учётом fallback'ов) в структуру `PipelineRun.costs`, а общий тег конфигурации — в `PipelineRun.modelProfile`.
- **Промпты версионируются по минималистичному паттерну указателя (Langfuse / Docker):** всего 1 новая таблица `PromptRevision` (уникальные тексты по `contentHash`, `baseVersion` для безопасного отката, `switchEvents` для аудита откатов; без `PromptSwitchLog` и с удалением мёртвой `PromptFileUsage`), прямой указатель `activeRevisionId` в рабочих таблицах, `MAX(version) + 1` для новой правки и `promptSnapshot` на `PipelineRun` + `Post`.
- **Доступ разделён на `dev` и `user`:** пароли из `.env` (позже инвайт-коды), сохранение активного режима в `cookie` с авто-редиректом при повторном входе, переключение режима и просмотр прав в мини-профиле.
- **Первой «живой» вкладкой User-кабинета становится «Статистика»** (вкладки «Посты» и «Самообучение» сначала создаются как пустые каркасы).
- **Выбор копирайтера в сете из 3 — полное ранжирование 1-е / 2-е / 3-е место** (вместо простого выбора 1 из 3) + обязательная кнопка **«Все 3 не подходят»** с причиной.
- **Мульти-модельные сеты:** предусмотрена возможность генерировать варианты внутри одного сета (или разные сеты) разными профилями (`Gemini` / `ClaudeHub` / `Base`) для честного слепого сравнения моделей.
- **Пиллар недели не фиксирован одним значением:** внутри недели у каждого из 7 слотов свой пиллар (чередование форматов/стилей по дням), а внутри одного сета из 3 карточки объединены общим пилларом и близкой фактурой.
- **Двухфазный `depletion` и разделение с кроном:** `Depletion` (Этап 3) и `Cron` (Этап 4) разведены на два независимых подэтапа и идут **до** рабочего места копирайтера (Этап 5). Износ ядра (`case`/`knowledge`) считается по использованным фактам (семантика + LLM в серой зоне) и штрафу `bundleHits`; используется связка «баланс `Chunk.depletion` + выписка `ChunkDepletionLedger`» и формула Варианта А (`SUM / 3`) для `pending`-доноров между сетами. Крон работает строго последовательно (`concurrency = 1`) с pre-allocation якорей до старта LLM.
- **Контролируемое самообучение (Human-in-the-Loop):** агент не перезаписывает базовые промпты сам вслепую — он формирует предложения (`Rule` / `Prompt Proposal`), которые утверждаются вручную владельцем/редактором и могут быть откатаны/заветированы в 1 клик.

### Ещё на уточнении (детализированы в соответствующих подпланах)
- URL-схема (`/studio/*` и `/dev/*`), нижняя навигация User Studio, 30-дневная `HttpOnly` cookie, `src/proxy.ts` и валидация `.env`-паролей только в auth-конфиге — **утверждены** в [FrontendSplitAndAuthPlan.md](./01-FrontendSplitAndAuth/FrontendSplitAndAuthPlan.md).
- Формат хранения `costs` (7 шагов `PipelineRun` + 7 плоских подэтапов `ValidationRun`), единый контракт ошибок `StepErrorEntry`, запись финала в `PipelineRun.finalBody`/`finalTitle`, чистка legacy-полей `Post`, единые enum'ы `RunSource` / `ValidationTargetKind` (`generated | regenerated | human_final`), `PromptRevision` (32 файла) и удаление `format` — **реализованы / в финальном рефакторинге** в Этапе 0 ([BeforeLearningFeature.md](../feature/BeforeLearningFeature.md), [BeforeLearningRefactoringPlan.md](./00-BeforeLearning/BeforeLearningRefactoringPlan.md)).
- Пороги семантики фактов (`τ_low`/`τ_high`), стартовые коэффициенты `depletion` и длительность `cooldown` — см. [DepletionPlan.md](./03-Depletion/DepletionPlan.md).
- Недельный микс пилларов, место и окно запуска последовательного крона — см. [CronPlan.md](./04-Cron/CronPlan.md).
- Числовые пороги движка обучения: размер окна `N` правок (10 или 20), порог `support` (3), коэффициент демпфирования весов `η`, шкала силы влияния (1–5) — см. [SelfLearningEnginePlan.md](./06-SelfLearningEngine/SelfLearningEnginePlan.md).
