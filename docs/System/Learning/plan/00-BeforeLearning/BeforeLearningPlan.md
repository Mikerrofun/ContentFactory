> **Статус: РЕАЛИЗОВАН (25.12.2026; баннер и ключевые расхождения актуализированы 26.12.2026).**
> Фактическое описание реализации (источник правды): [BeforeLearningFeature.md](../../feature/BeforeLearningFeature.md).
> Последующий рефакторинг контрактов и чистка `format` (`ValidationRun.costs` без `slots`, единый `StepErrorEntry`, `ValidationTargetKind.regenerated`, зеркальные подпапки `.md`, `db-retry.ts`, удаление `format`): [BeforeLearningRefactoringPlan.md](./BeforeLearningRefactoringPlan.md).
> Мастер-карта всех этапов: [LearningPlan.md](../LearningPlan.md).
> Навигатор реализации: [BeforeLearningNavigationPlan.md](./BeforeLearningNavigationPlan.md).
>
> **Отличия факта реализации от исходного текста плана ниже:**
> - Из TypeScript вынесены **5 объединённых `.md`-файлов** (всего **32 файла**: 23 `generation` + 9 `validation`), а не 8 отдельных: `role` и `output` объединены в `Body_Base_Prompt.md` / `Title_Base_Prompt.md` по секциям `## role` / `## output`, а правила режимов регенерации остались внутри `Regeneration_Prompt.md`.
> - `maybeSweepStaleRuns` вызывается с троттлингом 30 с перед чтением в `src/features/analytics/server/aggregations.ts` (без хука «при старте сервера»).
> - Поле `format`, `{{format}}` в `Title_Base_Prompt`, `slots: { A, B }` в `ValidationRun.costs`, `subStep`/`slot`/`attempt` в `ValidationRun.stepErrors` и старые плоские пути `.md` заменяются в [BeforeLearningRefactoringPlan.md](./BeforeLearningRefactoringPlan.md).

---

# Этап 0. Подготовка системы до самообучения (`BeforeLearning`)

**Главная цель этапа:** закрыть все слепые зоны текущего 11-шагового пайплайна (потерю финального текста после пунктуации, захардкоженные в коде промпты, отсутствие истории версий промптов и отката, нечестный расчёт цен без сгоревших попыток/фоллбеков и без разбивки подэтапов валидации, потерю ошибок шагов и валидации, зависающие «зомби»-прогоны), чтобы система начала копить **чистые, полные, версионированные данные** уже в процессе текущей донастройки генерации.

> **Ключевое разграничение сущностей (утверждено):**
> - **`PipelineRun`** — любой технический прогон автопайплайна (dev-тест, кандидат в сете крона ×3, калибровка). Итоговые `finalTitle` и `finalBody` после `Regeneration` + `Punctuation` + `Title` пишутся **напрямую в `PipelineRun`**.
> - **`Post`** — **только выбранный и утверждённый копирайтером пост** (появляется в рантайме на Этапе 3 `EditorialWorkspace`). В Этапе 0 мы только **вычищаем мусор и актуализируем схему `Post` миграцией**, но из `runPipeline` в `Post` **ничего не пишем**.

---

## 0. Текущие разрывы в системе (что чиним в `BeforeLearning`)

| # | Разрыв в текущем коде | Где сейчас в проекте | К чему приводит без фикса |
|---|---|---|---|
| **G1** | **Итоговый текст после `Punctuation` нигде не хранится целиком.** `GeneratedPost.body` хранит сырой G7-драфт; `RegenerationRun.regeneratedText` — текст после перегенерации; `PunctuationRun` — только `diff`. `PipelineRun` не хранит `finalBody`/`finalTitle`, а `run-from-db.ts` реконструирует финал на лету. | `src/features/pipeline/index.ts`, `src/features/pipeline-run/server/run-from-db.ts`, `prisma/schema.prisma` | Любая правка `applyPunctuationEdits` сломает исторические тексты; нет неизменяемого финала автопрогона для `/compare` и будущего выбора копирайтера. |
| **G2** | **Нет истории изменений промптов и отката; таблица `PromptFileUsage` в БД мёртвая.** `PromptGenerationsFiles` (19 файлов) и `ValidationFiles` (8 файлов) перезаписываются in-place. `PromptFileUsage` нигде не заполняется (`0` записей из `src/`), а `seed-prompt-files.ts --only=...` накручивает `fileVersion + 1`, даже если текст не менялся. | `prisma/schema.prisma`, `seed-prompt-files.ts`, `seed-validation-files.ts`, `Generation/index.ts` | Невозможно откатить промпт или сопоставить прогон с точным текстом промпта; `AssembledBlock` в `/compare` всегда пустой; ложные инкременты версий загрязняют историю. |
| **G3** | **Часть критических промптов захардкожена в TypeScript**, мимо БД и `.md`. | `BodyGeneration/prompt/base/sections.ts`, `Generation/config/generation.config.ts`, `title/prompt/title-assemble.ts`, `retrieval/eval/judge.ts`, `regeneration/steps/prompt.ts` | Правки `roleSection`, `DRAFT_ANGLES`, `JUDGE_BASE_PROMPT`, `Title` и `Eval` не попадают в версии промптов и не могут подбиваться самообучением; в `title-assemble.ts` осталась старая строка «Романа Пузата». |
| **G4** | **Цены нечестные, без разбивки подэтапов и не хранятся в `ValidationRun`.** `onCost` (учёт сгоревших попыток при пустом ответе / `finish_reason="length"` / переходе на `fallback`) подключён **только в `cleaner`**. У `ValidationRun` нет своей колонки `costs` (всё сваливалось одной суммой в `PipelineRun.costs.validation` без разбивки 7 подэтапов — это ломает переиспользование валидации на `Post` и калибровках). Нет `fallback` и `attempts` по шагам. | `Generation/index.ts`, `Validation/index.ts`, `regeneration/index.ts`, `punctuation/index.ts`, `retrieval/eval/llm.ts`, `pipeline/index.ts` | Реальные расходы на ретраях и фоллбеках теряются; нельзя увидеть цену каждого подэтапа валидации и цену автономной валидации `human_final` на `Post`. |
| **G5** | **Неполная фиксация фактически сработавших моделей, профиля запуска и угла-победителя.** `modelProfile` живёт только в `AsyncLocalStorage`; модели `cleaner`/`judge`/`title` не сохраняются в БД; в `DraftJudge` победивший `angleId` + `instruction` зарыты внутри тяжёлого JSON `drafts[]`. | `api/pipeline/run/route.ts`, `pipeline-run.ts`, `Generation/index.ts`, `draft-judge.ts` | Нельзя сравнивать профили `base` vs `gemini` vs `claudehub` и win-rate углов `DRAFT_ANGLES` без парсинга мегабайт JSON. |
| **G6** | **Ошибки и ретраи `Validation`, `Regeneration`, `Punctuation` теряются в БД.** При их сбое `PipelineRun.status` всё равно становится `"generated"` с `error = null`, а `ValidationRun` не хранит историю ошибок/ретраев своих 7 подэтапов. | `src/features/pipeline/index.ts`, `src/features/validation/Validation/index.ts`, `prisma/schema.prisma` | Половина реальных сбоев невидима в БД; крон и статистика считают непроверенный пост без валидации/перегенерации успешным; переиспользуемый `ValidationRun` слеп к своим ошибкам и ретраям. |
| **G7** | **Зависшие «зомби-прогоны» и отсутствие общей длительности.** `PipelineRun` не хранит `durationMs`; при внешнем таймауте `Promise.race` `AbortSignal` не передаётся в `runPipeline`, а при рестарте сервера прогоны навечно застревают в `pending` / `retrieved` / `evaluated`. | `api/pipeline/run/route.ts`, `pipeline/index.ts`, `prisma/schema.prisma` | Искажаются Success Rate %, воронка статусов и p50/p95 времени генерации. |
| **G8** | **Нет единого `source` (`dev \| cron \| calibration`), а в скелете `Post` лежит старый мусор.** | `prisma/schema.prisma`, `api/pipeline/run/route.ts` | Тесты разработчика смешиваются с боевыми генерациями (включая упавшие); таблица `Post` содержит неактуальные legacy-поля. |
| **G9** | **Нет серверного слоя агрегации и нужных индексов.** `GET /api/runs` жёстко обрезан `LIMIT 100` без фильтров и агрегаций. | `src/app/api/runs/route.ts`, `prisma/schema.prisma` | Невозможно строить аналитику по всей истории без перегрузки браузера. |

---

## 1. Подпоток A — Финал прогона в `PipelineRun`, чистка схемы `Post`, `DraftJudge` и автономный `ValidationRun`

### 1.1. Единые сквозные enum-контракты (одинаковые имена и значения во всей БД)

```prisma
enum RunSource {
  dev
  cron
  calibration
}

enum PostReviewStatus {
  pending_review
  approved
  rejected
}

enum ValidationTargetKind {
  generated
  human_final
}
```
- **`source RunSource @default(dev)`** — одинаковое имя и enum в `PipelineRun` (пишется при старте прогона, включая упавшие `failed`) и в `Post` (на Этапе 3).
- **`targetKind ValidationTargetKind @default(generated)`** — единый контракт переиспользуемой валидации (`generated` — в рамках `PipelineRun`, `human_final` — в рамках `Post` на Этапе 5).

### 1.2. Фиксация финала автопайплайна прямо в `PipelineRun` (`finalBody` + `finalTitle`)
Вместо записи каждого dev-теста и всех 3 кандидатов сета в таблицу `Post`, **итоговый текст автопайплайна живёт прямо в `PipelineRun`**:
- В `PipelineRun` добавляются поля:
  - **`finalTitle String?`** — итоговый заголовок (шаг `Title`),
  - **`finalBody String?`** — **неизменяемый итоговый текст** после `Regeneration` + `Punctuation` (если пунктуация `done` → её `correctedText`, иначе `regeneratedText` / `G7 body`),
  - **`source RunSource @default(dev)`** — происхождение прогона (`dev | cron | calibration`),
  - **`modelProfile String?`** — профиль моделей (`base | gemini | claudehub`),
  - **`promptSnapshot Json?`** — снимок версий всех ~35 промптов (пишется на старте прогона),
  - **`stepErrors Json?`** — единый лог ошибок шагов пайплайна (БЕЗ дублирования ошибок валидации, см. §2.1),
  - **`durationMs Int?`** и **`finishedAt DateTime?`**.
- `PunctuationRun` остаётся лёгким (хранит только `diff`, без дублирования полного текста).
- `GeneratedPost.title` продолжает заполняться на шаге `Title` для обратной совместимости, а `run-from-db.ts` и `/compare` читают финал напрямую из `PipelineRun.finalTitle` / `PipelineRun.finalBody` (с fallback на старую реконструкцию через `applyPunctuationEdits` только для исторических прогонов, где `finalBody = null`).

### 1.3. Чистка схемы таблицы `Post` (миграция без записи из `runPipeline` в Этапе 0)
- **В Этапе 0 `runPipeline` НЕ пишет в таблицу `Post`!** Запись в `Post` появится на Этапе 3 (`EditorialWorkspace`), когда копирайтер реально выберет победителя из сета ×3.
- **Что делаем с `Post` в миграции Этапа 0:** только вычищаем явный старый мусор в `prisma/schema.prisma` и актуализируем каркас под будущий Этап 3:
  - **Удаляем legacy-поля:** `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`.
  - **Актуальный чистый каркас `Post`:**
    - `id String @id @default(cuid())`
    - `pipelineRunId String? @unique` (`FK → PipelineRun.id`, **`ON DELETE SET NULL`** — чтобы удаление технического `PipelineRun` никогда не удаляло утверждённый `Post`!)
    - `source RunSource @default(cron)`
    - `reviewStatus PostReviewStatus @default(approved)`
    - `type PostType`
    - `anchorId String?`
    - `topic String?`
    - `title String`
    - `draft String` *(итоговый текст из `PipelineRun.finalBody` на момент выбора)*
    - `finalTitle String?` *(заголовок после правок копирайтера)*
    - `final String?` *(текст после правок копирайтера)*
    - `verdict Verdict?`
    - `modelProfile String?`
    - `model String?`
    - `winnerAngleId String?`
    - `promptSnapshot Json?` *(копия снимка промптов на момент выбора, чтобы `Post` был самодостаточен)*
    - `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`
    - Связи: `run PipelineRun?`, `episodes Episode[]`, `validations ValidationRun[]` (будущие `human_final`).

### 1.4. Сквозной поток данных (11 шагов пайплайна → `PipelineRun.finalBody/finalTitle`)

```text
[Старт runPipeline]
  ├─ Прогревается prompt-cache (2 findMany: все ~35 строк PromptGenerationsFiles + ValidationFiles в AsyncLocalStorage)
  └─ Создаётся PipelineRun (status="pending", source, modelProfile, promptSnapshot={все ~35 версий}, createdAt)
        │
        ▼
[1. Bundle (retrieve)]     → RetrievalBundle
[2. Eval (evalKit)]        → EvalRun + PipelineRun.costs.eval (+ PipelineRun.stepErrors при сбое)
[3. Assembled (G1)]        → GeneratedPost (promptDraft)
[4. Cleaned (G2)]          → GeneratedPost.prompt + PipelineRun.costs.cleaned (+ PipelineRun.stepErrors если ok=false)
[5. Drafts (G3 ×3)]        → 3 драфта (angleId + instruction + model + fallback) + PipelineRun.costs.drafts
[6. Judge (G4/G5 + G7)]    → DraftJudge (winnerLabel + winnerAngleId + winnerInstruction)
                             + GeneratedPost.body + PipelineRun.costs.judge
[7. Validation V4]         → ValidationRun (targetKind="generated", costs={7 ключей по единому контракту StepCostEntry}, durationMs, error?, stepErrors?)
                             (цены и ошибки валидации пишутся ТОЛЬКО в ValidationRun — БЕЗ дублирования в PipelineRun!
                              При сбое → PipelineRun получает status="failed" + короткий error="[validation] ...",
                              finalBody НЕ заполняется!)
[8. Regeneration]          → RegenerationRun + PipelineRun.costs.regeneration
                             (при сбое → запись в PipelineRun.stepErrors + PipelineRun.status="failed",
                              finalBody НЕ заполняется!)
[9. Punctuation]           → PunctuationRun (только diff) + PipelineRun.costs.punctuation → finalBody в памяти
                             (при сбое → PunctuationRun.status="failed" + запись fatal=false в PipelineRun.stepErrors,
                              пайплайн НЕ падает и идёт дальше с textBeforePunctuation)
[10. Title (по finalBody)] → GeneratedPost.title + PipelineRun.costs.title
        │
        ▼  ◄── ТОЧКА ФИКСАЦИИ (BeforeLearning)
[11. Final → Финализация PipelineRun]
  └─ PipelineRun: status="generated", finalTitle=titleOut.title, finalBody=finalBody,
                  durationMs, finishedAt
  (В таблицу Post в Этапе 0 НЕ пишем — Post создастся на Этапе 3 при выборе копирайтера!)
```

### 1.5. Фиксация угла-победителя (`winnerAngleId` + `winnerInstruction`) в `DraftJudge`
- В таблицу `DraftJudge` добавляются явные колонки:
  - **`winnerAngleId String?`** (индексируемый ID победившего угла — `"scene"`, `"facts"`, `"anti-myth"` и т.д.),
  - **`winnerInstruction String?`** (точный текст инструкции победившего угла на момент прогона, чтобы при последующем изменении формулировок углов в БД история не терялась).
- Заполняются в `setDraftJudgeWinner` одновременно с `winnerLabel` (берутся из `winner: Draft`).

### 1.6. Автономный переиспользуемый `ValidationRun` (`targetKind`, `postId`, `costs`, `durationMs`, `error`, `stepErrors`)
- Поскольку валидация V4 будет переиспользоваться не только внутри `PipelineRun`, но и отдельно на `Post.final` (`human_final`, Этап 5) и в калибровках `BEST`/`SLOP`, `ValidationRun` делается полностью самодостаточным (и по ошибкам, и по деньгам, и по времени):
  - `targetKind ValidationTargetKind @default(generated)` (enum вместо сырой строки);
  - `postId String?` (`FK → Post.id`, `ON DELETE CASCADE`) — для будущей валидации `human_final` (при `pipelineRunId = null`, `generatedPostId = null`);
  - **`costs Json?`** — честная стоимость валидации по **единому контракту `StepCostsMap`** (точно такой же плоский формат, как в `PipelineRun.costs`: 7 ключей `analyst`, `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `synthesizer`, у чекеров — вложенные `slots: { A, B }`, итог считается тем же `sumStepCosts`) — **без дублирования в `PipelineRun.costs`**;
  - **`durationMs Int?`** — общая длительность прогона валидации;
  - **`error String?`** — короткая итоговая причина падения валидации (если шаг упал);
  - **`stepErrors Json?`** — детальный лог ошибок, ретраев и деградаций всех 7 подэтапов валидации (`analyst`, `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `synthesizer` — слот A/B, номер попытки, модель, текст ошибки, `fatal`, время).
- В `GET /api/validation`, `run-from-db.ts` и серверных агрегациях Статистики везде ставится явный фильтр `targetKind: "generated"` (+ индекс `(pipelineRunId, targetKind)`).

### 1.7. Границы Этапа 0 (временные решения вне скоупа)
- `REGENERATOR_BEST_EXAMPLE_IDS` (`["BEST-0003", "BEST-0022", "BEST-0010"]`) и отсутствие `isHumanFinal` в `spices/best.ts` — временное решение до этапа самообучения.
- Подсчёт `factsUsed`, фильтрация `cooldownUntil` и двухфазный `depletion` — вынесены в Этап 4 (`DepletionAndCron`).
- Создание `Post` из выбранного `PipelineRun` — вынесено в Этап 3 (`EditorialWorkspace`).

---

## 2. Подпоток B — Разделение ошибок без дублирования, честные цены и защита от «зомби-прогонов»

### 2.1. Чёткое разделение ошибок БЕЗ дублирования: `PipelineRun.stepErrors` vs `ValidationRun.stepErrors`

**Принятое правило (строго без дублирования!):**
Ошибки и ретраи каждого контура живут **ровно в одном месте** — в той сущности, которой принадлежат:

1. **`PipelineRun.stepErrors` (`Json?`)** — хранит ошибки, откаты и ретраи **только тех шагов, которые существуют исключительно внутри пайплайна**:
   - `bundle`, `eval`, `cleaned` (включая откат `ok = false`), `drafts`, `judge`, `regeneration`, `punctuation`, `title`, `timeout`.
   - **ЗАПРЕЩЕНО дублировать сюда детальные ошибки подэтапов валидации!**
   - Если `validation` уронила пайплайн, в `PipelineRun` пишется только короткий строковый `PipelineRun.error = "[validation] ai_tells/B: Idle timeout"` и `status = "failed"` (чтобы сразу видеть причину падения прогона в списке), а все подробности лежат в связанном `ValidationRun`.
   - Формат записи в `PipelineRun.stepErrors`:
     ```json
     [
       {
         "step": "cleaned",
         "message": "cleaner откатился на assembled (ok=false): превышен лимит отклонённых блоков",
         "fatal": false,
         "attempts": 3,
         "model": "z-ai/glm-5.3-flash",
         "at": "2026-12-25T02:10:15.120Z"
       },
       {
         "step": "punctuation",
         "message": "punctuation: OpenRouter stream Idle timeout (30s)",
         "fatal": false,
         "attempts": 3,
         "model": "qwen3-8-flash",
         "at": "2026-12-25T02:14:02.410Z"
       }
     ]
     ```

2. **`ValidationRun.stepErrors` (`Json?`) + `ValidationRun.error` (`String?`)** — тот же паттерн, но автономно для валидации (работает и в `PipelineRun`, и на будущем `Post`/`human_final`, и в калибровках):
   - Хранит ошибки, ретраи, падения слотов A/B и деградацию синтезатора (`degraded = true`) по всем 7 подэтапам валидации:
     ```json
     [
       {
         "subStep": "voice_tone",
         "slot": "B",
         "attempt": 1,
         "message": "JSON заключения не парсится (повторная попытка прошла)",
         "fatal": false,
         "model": "deepseek/deepseek-v4.1-flash-1214",
         "at": "2026-12-25T02:12:11.005Z"
       },
       {
         "subStep": "ai_tells",
         "slot": "B",
         "attempt": 3,
         "message": "ai_tells/B: OpenRouter stream Idle timeout (30s)",
         "fatal": true,
         "model": "deepseek/deepseek-v4.1-flash-1214",
         "at": "2026-12-25T02:12:40.501Z"
       }
     ]
     ```
   - В Статистике (Этап 2) серверный агрегатор легко объединяет `PipelineRun.stepErrors` и `ValidationRun.stepErrors` (через `ValidationRun.pipelineRunId`) в единую витрину без дублирования данных в БД!

3. **Политика строгости падений (утверждён Вариант А):**
   - Падение **`Validation`** → детальные ошибки в `ValidationRun.stepErrors` + `ValidationRun.error`, `PipelineRun.status = "failed"` + короткий `PipelineRun.error = "[validation] ..."`, `finalBody` остаётся `null`.
   - Падение **`Regeneration`** → запись `fatal: true` в `PipelineRun.stepErrors`, `PipelineRun.status = "failed"` + `PipelineRun.error = "[regeneration] ..."`, `finalBody` остаётся `null`.
   - Падение **`Punctuation`** → подстраховочный шаг: не роняет прогон и не выбрасывает готовый текст, фиксирует `PunctuationRun.status = "failed"` и пишет запись `fatal: false` в `PipelineRun.stepErrors`.
   - Откат `Cleaner` (`ok = false`) → запись `fatal: false` в `PipelineRun.stepErrors`; деградация `Synthesizer` (`degraded = true`) → запись `fatal: false` в `ValidationRun.stepErrors`.

### 2.2. Честный учёт стоимости (`onCost` во всех шагах) и разделение `PipelineRun.costs` vs `ValidationRun.costs`
1. **Токены НЕ храним** — только **деньги (USD)** и **время (`durationMs`)**.
2. **Профиль `Gemini` бесплатный (`$0.00` — норма)** — тарифы для `GEMINI_MODELS` не хардкодим.
3. **Честный `onCost` во ВСЕХ 8 платных шагах:**
   - Подключаем `onCost` во всех LLM-вызовах (`eval`, `cleaner`, `drafts`, `judge`, `validation` — аналитик + 5 чекеров A/B + синтезатор, `regeneration`, `punctuation`, `title`).
   - В сумму попадают **все реально потраченные деньги**: успешные вызовы, отбракованные по JSON/guard попытки, обрывы по `finish_reason="length"`, пустые ответы и попытки `primary` до перехода на `fallback`/`fallback2` (строго без двойного сложения!).
   - В `cleaner/types.ts`, `judge/types.ts` и `run-checker.ts` прокидываем фактические `model`, `fallback`, `attempts` (для чекеров — отдельно по слотам A и B).
4. **Единый взаимозаменяемый контракт `costs` для `PipelineRun` и `ValidationRun` (БЕЗ дублирования):**
   Обе таблицы используют **абсолютно одинаковую структуру `StepCostsMap = Partial<Record<StepKey, StepCostEntry>>`**:
   - Каждый ключ — имя шага/подэтапа; значение — единый объект `StepCostEntry`: `{ cost, model?, fallback, attempts, durationMs, slots? }`.
   - У многослотовых шагов (`drafts` → слоты `"1" | "2" | "3"`, чекеры валидации → слоты `"A" | "B"`) используется **одно и то же** поле `slots: Record<string, StepCostEntry>`.
   - Поле `total` внутри JSON **не хранится ни в `PipelineRun.costs`, ни в `ValidationRun.costs`** — итог для любой из таблиц вычисляется **одной и той же функцией `sumStepCosts(costs)`**!
   - Запись в обеих таблицах — одинаковый **атомарный JSONB-merge** (`jsonb_set` / `||`) по завершении шага/подэтапа (так что при падении параллельного чекера цены уже завершившихся подэтапов не теряются).

   - **`PipelineRun.costs`** — 7 собственных шагов пайплайна (`eval`, `cleaned`, `drafts`, `judge`, `regeneration`, `punctuation`, `title`):
     ```json
     {
       "eval":         { "cost": 0.0012, "model": "deepseek/...", "fallback": false, "attempts": 1, "durationMs": 4200 },
       "cleaned":      { "cost": 0.0045, "model": "z-ai/glm-5.3-flash", "fallback": true, "attempts": 2, "durationMs": 18500 },
       "drafts": {
         "cost": 0.0310, "fallback": false, "attempts": 3, "durationMs": 41200,
         "slots": {
           "1": { "cost": 0.0110, "model": "claude-opus-5", "fallback": false, "attempts": 1, "durationMs": 38000 },
           "2": { "cost": 0.0095, "model": "gpt-6-astra",   "fallback": false, "attempts": 1, "durationMs": 35000 },
           "3": { "cost": 0.0105, "model": "claude-opus-5", "fallback": false, "attempts": 1, "durationMs": 41200 }
         }
       },
       "judge":        { "cost": 0.0061, "model": "kimi-k3.1-pro", "fallback": false, "attempts": 2, "durationMs": 9800 },
       "regeneration": { "cost": 0.0098, "model": "claude-opus-5", "fallback": false, "attempts": 1, "durationMs": 22400 },
       "punctuation":  { "cost": 0.0018, "model": "qwen3-8-flash", "fallback": false, "attempts": 1, "durationMs": 6100 },
       "title":        { "cost": 0.0007, "model": "gpt-6-astra",   "fallback": false, "attempts": 1, "durationMs": 2900 }
     }
     ```
   - **`ValidationRun.costs`** — **точно такой же контракт**, 7 подэтапов валидации (`analyst`, `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `synthesizer`), работает автономно и в `PipelineRun`, и на `Post`/`human_final`, и в калибровках:
     ```json
     {
       "analyst": { "cost": 0.0040, "model": "gpt-6-astra", "fallback": false, "attempts": 1, "durationMs": 14000 },
       "groundedness": {
         "cost": 0.0038, "fallback": false, "attempts": 2, "durationMs": 18000,
         "slots": {
           "A": { "cost": 0.0019, "model": "gpt-6-astra",   "fallback": false, "attempts": 1, "durationMs": 16000 },
           "B": { "cost": 0.0019, "model": "kimi-k3.1-pro", "fallback": false, "attempts": 1, "durationMs": 18000 }
         }
       },
       "compliance": {
         "cost": 0.0032, "fallback": false, "attempts": 2, "durationMs": 16000,
         "slots": {
           "A": { "cost": 0.0016, "model": "gpt-6-astra",   "fallback": false, "attempts": 1, "durationMs": 15000 },
           "B": { "cost": 0.0016, "model": "claude-opus-5", "fallback": false, "attempts": 1, "durationMs": 16000 }
         }
       },
       "voice_tone":  { "cost": 0.0031, "fallback": true,  "attempts": 3, "durationMs": 22000, "slots": { "A": { "...": "..." }, "B": { "...": "..." } } },
       "ai_tells":    { "cost": 0.0034, "fallback": false, "attempts": 2, "durationMs": 17000, "slots": { "A": { "...": "..." }, "B": { "...": "..." } } },
       "structure":   { "cost": 0.0035, "fallback": false, "attempts": 2, "durationMs": 19000, "slots": { "A": { "...": "..." }, "B": { "...": "..." } } },
       "synthesizer": { "cost": 0.0030, "model": "qwen-3.8-max", "fallback": false, "attempts": 1, "durationMs": 9000 }
     }
     ```
   - **Совмещение цен на чтении (API, Dev UI, `/compare` и Статистика):**
     - Серверные точки чтения (`GET /api/pipeline/run?id=`, `GET /api/runs`, `run-from-db.ts` и слой агрегации Статистики) считают `validationCost = sumStepCosts(validationRun.costs)` (по `pipelineRunId` + `targetKind = "generated"`) и подставляют его в сводный ответ прогона;
     - Для старых исторических прогонов (до миграции, где `ValidationRun.costs === null`) сохраняется fallback на старое плоское поле `PipelineRun.costs.validation`.
   - **Обратная совместимость (все 6 мест чтения `costs`):** единый нормализатор (умеющий читать и `number`, и `StepCostEntry` — для обеих таблиц!) обновляется во всех 6 точках:
     1. `src/features/pipeline/lib/pipeline-run.ts` (`normalizeStepCosts`),
     2. `src/features/pipeline-run/config/index.ts` (`sumStepCosts`),
     3. `src/features/pipeline-run/server/run-from-db.ts` (`sumCosts`),
     4. `src/features/pipeline-run/model/from-db.ts` (`normalizeCosts`),
     5. `src/features/pipeline-run/model/store.ts` (`normalizeCosts` для `localStorage`),
     6. `src/features/pipeline-run/api/costs.ts` + `src/app/api/runs/route.ts`.

### 2.3. Общая длительность и защита от «зомби-прогонов»
- В `PipelineRun` добавляются **`durationMs Int?`** и **`finishedAt DateTime?`** (пишутся в `finally` как для `generated`, так и для `failed`).
- **Трёхуровневая защита от зависших прогонов (`pending | retrieved | evaluated`):**
  1. **Проброс `AbortSignal` в `runPipeline`:** в `POST /api/pipeline/run` заменяем `Promise.race` на `AbortController` с таймаутом `RUN_TIMEOUT_MS` → при таймауте `runPipeline` попадает в свой `catch` и фиксирует `status = "failed"`, `error = "[lastStep] Превышен общий таймаут прогона"`, запись в `PipelineRun.stepErrors` и `durationMs`.
  2. **Graceful shutdown (`SIGTERM` / `SIGINT`):** трекаем `Set<runId>` активных прогонов; при плановой остановке сервера закрываем их в `failed` с `[lastStep] Прервано перезапуском сервера`.
  3. **Stale Sweep (страховка от OOM / `SIGKILL`):** лёгкий SQL-апдейт (вызывается перед чтением статистики/списка прогонов в `src/features/analytics/server/aggregations.ts` с троттлингом 30 с), закрывающий все `PipelineRun` со статусом `IN ('pending', 'retrieved', 'evaluated')` и `updatedAt < now() - 70m` в `status = 'failed'`, `error = '[timeout] Прогон прерван (таймаут или рестарт процесса)'`.

---

## 3. Подпоток C — Единая БД-система промптов (вынос всех хардкодов + `.md`-бэкап), `PromptRevision` и `promptSnapshot`

### 3.1. Полный вынос захардкоженных промптов из TypeScript в БД + дублирование в `.md`
**Утверждено владельцем:** в коде не остаётся скрытых текстовых промптов — **всё переносится в БД**, и для каждого файла хранится его **`.md`-копия в `docs/Info_ForGeneration/`** (страховка на случай падения БД и удобное ревью в Git).

**Полный реестр выносимых из `.ts` промптов (8 единиц):**

| # | Имя в БД (таблица) | Файл-дубль в проекте (`docs/Info_ForGeneration/`) | Откуда выносим в коде | Что внутри и плейсхолдеры |
|---|---|---|---|---|
| **1** | `Body_Role_Prompt` (`PromptGenerationsFiles`) | `Body_Role_Prompt.md` | `BodyGeneration/prompt/base/sections.ts` (`roleSection`, секция `00`) | Роль автора Telegram-постов (аудитория 40–65, главный страх), задача по якорю и бандлу, стиль из `PILLARS`, запрет выдумок и техпометок, приоритет `GUARDRAILS`. Плейсхолдеры: `{{pillar}}`, `{{description}}`. |
| **2** | `Body_Output_Prompt` (`PromptGenerationsFiles`) | `Body_Output_Prompt.md` | `BodyGeneration/prompt/base/sections.ts` (`outputSection`, секция `09`) | Формат вывода сырого поста (без markdown-обёрток, короткие абзацы с воздухом). |
| **3** | `Draft_Angles` (`PromptGenerationsFiles`) | `Draft_Angles.md` *(или `.json`)* | `Generation/config/generation.config.ts` (`DRAFT_ANGLES`) | 6 углов подачи (`facts`, `conversational`, `scene`, `problem-solution`, `curiosity`, `anti-myth`) с привязкой к пилларам и текстами инструкций. Валидируется схемой при сиде/загрузке. |
| **4** | `Judge_Base_Prompt` (`PromptGenerationsFiles`) | `Judge_Base_Prompt.md` | `Generation/config/generation.config.ts` (`JUDGE_BASE_PROMPT`) | Базовый системный промпт слепого судьи черновиков (G5): правила разбора `justification`, запрет tie, строгий JSON-контракт `winner`. |
| **5** | `Title_Role_Prompt` (`PromptGenerationsFiles`) | `Title_Role_Prompt.md` | `title/prompt/title-assemble.ts` (`roleSection`, секция `00`) | Роль и жёсткие правила заголовка (≤60 символов, без кликбейта/обещаний/AI-штампов, 0–2 эмодзи, приоритет `GUARDRAILS`). **Чистим устаревшее «Романа Пузата» из строки 15!** Плейсхолдеры: `{{maxChars}}`, `{{pillar}}`, `{{format}}`, `{{topic}}`. |
| **6** | `Title_Output_Prompt` (`PromptGenerationsFiles`) | `Title_Output_Prompt.md` | `title/prompt/title-assemble.ts` (`outputSection`, секция `05`) | Инструкция вывода строго одной строки заголовка без дублирования первой строки тела. |
| **7** | `Eval_Judge_Prompt` (`ValidationFiles`) | `Eval_Judge_Prompt.md` | `retrieval/eval/judge.ts` (`SYSTEM_PROMPT`) | Системный промпт EvalKit (4 шкалы `coherence`, `coverage`, `legibility`, `noise` и JSON-контракт). Плейсхолдер: `{{promptVersion}}`. |
| **8** | `Regeneration_Mode_Prompts` *(или блок внутри `Regeneration_Prompt`)* (`PromptGenerationsFiles`) | `Regeneration_Mode_Prompts.md` *(или в `Regeneration_Prompt.md`)* | `regeneration/steps/prompt.ts` (`modeInstruction` `surgical`/`deep` + инструкция для `anchor`-контекста) | Инструкции режимов `surgical` и `deep`, плюс правило неприкосновенности фактов из бандла при `anchor`-режиме. |

> **Что остаётся в коде (не промпты):**
> - Температуры слотов драфтов (`0.75 / 0.9 / 1.05`), таймауты, лимиты токенов, числовые пороги гвардов.
> - Технические retry-обёртки (`cleaner/prompt.ts`, `punctuation/steps/prompt.ts`, `judge/step.ts`, `title/lib/title.ts`), завязанные на структуры `rejectedBlocks` / `rejectedEdits` / `lastError`.

### 3.2. Умный сид-скрипт и двусторонняя страховка `.md` ⇄ БД
1. **Нормализация и честное сравнение (без ложных версий):**
   - Перед сравнением текст нормализуется (`\r\n → \n` + `trim()`), вычисляется `contentHash = sha256(normalizedText)`.
   - Если `contentHash` совпал с текущей записью в БД — **версия НЕ повышается и новая запись истории НЕ создаётся** (исправляем баг `&& !only` в `seed-prompt-files.ts`).
2. **Валидация перед записью:**
   - 4 словаря маркеров (`anti_markers`, `biomarkers`, `emotional_markers`, `fear_markers`) проверяются парсером `marker-dicts`.
   - `Draft_Angles` проверяется на корректность структуры (валидные `id`, `pillars`, непустой `instruction`).
   - Файлы с плейсхолдерами проверяются на наличие обязательных токенов (`{{pillar}}` и т.д.).
3. **Страховка `.md` в проекте:**
   - В рантайме пайплайн читает **только БД** (`prompt-cache.ts`).
   - Все промпты имеют зеркало в `docs/Info_ForGeneration/` (и `docs/Facts:Case:Best/` для существующих 4 файлов).
   - Добавляем команду/функцию **экспорта из БД в `.md`** (`prompts:export`) — при откате или изменении промпта через сервис/админку локально (или по CLI-экспорту) актуальный текст записывается обратно в соответствующий `.md` файл, чтобы Git-репозиторий всегда служил полным бэкапом на случай падения БД.

### 3.3. Минималистичная архитектура версионирования: `PromptRevision` (единственная новая таблица) + `activeRevisionId` + `promptSnapshot`

Вместо россыпи служебных таблиц используем **максимально чистый паттерн указателя (Langfuse / Docker)** — **ровно 1 новая таблица `PromptRevision`**, а старая мёртвая таблица `PromptFileUsage` **удаляется из схемы** (отдельная таблица `PromptSwitchLog` также НЕ создаётся).

#### 1. Рабочие таблицы `PromptGenerationsFiles` и `ValidationFiles` (+ поле `activeRevisionId`)
- Остаются быстрым кэшем актуальных промптов (~35 строк суммарно).
- Добавляется колонка **`activeRevisionId String?`** (`FK → PromptRevision.id`, `ON DELETE SET NULL`).
- **Зачем `activeRevisionId`:** прямой указатель на активную сейчас строку в `PromptRevision`. В UI сразу видно, какая версия в проде; при откате или обновлении не нужно искать активную версию по паре `(name, string fileVersion)`.
- **Инвариант:** поля `activeRevisionId`, `fileVersion` и `text` в рабочей таблице **всегда обновляются вместе в одной транзакции** с изменением/переключением в `PromptRevision`.

#### 2. Единственная новая таблица `PromptRevision` (уникальные тексты + дерево откатов + события свитчей)
- `id String @id @default(cuid())`
- `registry String` (`"generation" | "validation"`)
- `name String` (имя файла, напр. `"Regeneration_Prompt"`)
- `version Int` (целое число `1, 2, 3, ...`; **номера никогда не переименовываются, не меняются местами и не переиспользуются!**)
- `baseVersion Int?` (от какой **активной** версии была сделана эта правка — ключевое поле для безопасного отката после ветвления, см. ниже!)
- `text String` (**полный текст** этой версии файла)
- `contentHash String` (`sha256` от нормализованного текста: `text.replace(/\r\n/g, "\n").trim()`)
- `diffFromPrev String?` (компактный unified diff относительно `baseVersion`, для просмотра в UI)
- `changeSource String` (`"seed" | "manual" | "learning"`)
- `comment String?` (комментарий к правке при сиде / ручном изменении)
- `switchEvents Json?` (по умолчанию `null` — заполняется **только при откатах/переключениях**; хранит массив событий `[{ action, fromVersion?, toVersion?, reason?, at }]` — даёт и UI-бейдж «откатана + причина», и память для самообучения, и маркеры на графиках Статистики **без отдельной таблицы**)
- `createdAt DateTime @default(now())`
- Ограничения: `@@unique([registry, name, version])`, `@@unique([registry, name, contentHash])`.

> **Зачем обязательно нужен `contentHash` (3 задачи — не пропускать при реализации!):**
> 1. **Умный сид без ложных версий:** мгновенное сравнение нормализованного текста (`\r\n → \n` + `trim()`) — если хэш совпал с активной версией, версия не растёт.
> 2. **Запрет дублей на уровне БД:** в PostgreSQL нельзя повесить `UNIQUE` на длинный `text` (лимит btree-индекса ~2.7 КБ), а на 64-байтный `contentHash` — можно (`@@unique([registry, name, contentHash])`). Postgres физически не допустит две копии одинакового текста одного файла.
> 3. **Защита от забытого `.md` после отката:** при запуске сид-скрипта код за 1 мс ищет `contentHash` по всей таблице `PromptRevision` и мгновенно видит, если в `.md` случайно остался текст уже откатаной версии (`v8`).

#### 3. Привязка прогонов к версиям: `PipelineRun.promptSnapshot` (вместо мёртвой `PromptFileUsage`)
- **Удаляем мёртвую таблицу `PromptFileUsage`** (раньше она нигде не заполнялась; вместо 35 строк на каждый прогон храним 1 компактный JSON ~500 байт).
- **Как работает `prompt-cache.ts` и когда пишем снимок:**
  - `prompt-cache.ts` (`AsyncLocalStorage`) загружает всю таблицу `PromptGenerationsFiles` одним `findMany` и всю таблицу `ValidationFiles` одним `findMany` (~35 строк, ~5 мс) и держит их в одном сторе на весь прогон — шаги просто читают из этого стора по мере надобности.
  - В **самом начале `runPipeline`** (до шага `bundle`) явно прогреваем обе таблицы в `prompt-cache` (`Promise.all([getGenerationFilesMap(), getValidationFilesMap()])`) и **сразу записываем `promptSnapshot` в `PipelineRun`**:
    ```json
    {
      "generation": { "VOICE": 1, "Body_Role_Prompt": 1, "Regeneration_Prompt": 7, "Draft_Angles": 1 },
      "validation": { "Validation_Analyst_Prompt": 6, "Eval_Judge_Prompt": 1 }
    }
    ```
  - **Почему именно на старте `runPipeline`:**
    1. Все 11 шагов прогона гарантированно работают на **одном консистентном снимке** (даже если во время прогона запустили сид и обновили файл).
    2. Даже если прогон **упал (`failed`)** на раннем шаге — его `promptSnapshot` уже зафиксирован в БД (видно в Статистике, на какой версии промпта выросли падения).
  - В `run-from-db.ts` (для `/compare` и `AssembledBlock`) список `promptFiles` читается из `PipelineRun.promptSnapshot` (для старых прогонов без снимка остаётся `[]`).
  - На Этапе 3 при создании `Post` из выбранного `PipelineRun` этот `promptSnapshot` копируется в `Post.promptSnapshot`.

---

#### 4. Критический поток: как работают `MAX(version) + 1`, `baseVersion`, откат и ВСЕ 4 граничных случая

**Дерево версий при откате и последующем обновлении (`v7 → v8 → откат на v7 → v9 → откат с v9`):**
```text
v7  (baseVersion = null)   ← исходная хорошая версия
 │
 ├──▶ v8 (baseVersion = 7) ← плохая правка → откатили назад на v7!
 │                           (v8 НЕ удалена; на v8 в switchEvents записано rolled_back → 7)
 │
 └──▶ v9 (baseVersion = 7) ← новая правка поверх активной v7!
                             (номер = MAX(version)+1 = 8+1 = 9; diffFromPrev = diff(v7 → v9))
```

**5 железных правил для агента-разработчика (нарушать запрещено):**
1. **Где хранится «максимальный номер версии»:** отдельного счётчика в БД **НЕТ** — он всегда берётся из `PromptRevision` запросом `SELECT COALESCE(MAX(version), 0) + 1 FROM "PromptRevision" WHERE registry = $1 AND name = $2` (по уникальному индексу это 0.1 мс).
   - **ЗАПРЕЩЕНО** считать следующую версию как `parseInt(active.fileVersion) + 1`! После отката `8 → 7` это вызвало бы коллизию на `v8`. Через `MAX(version) + 1` гарантированно получаем `8 + 1 = 9`.
2. **Куда откатывается «Откатить на 1 шаг назад» (с `v9` — на `v7`, а НЕ на `v8`!):**
   - Откат на шаг назад **ВСЕГДА идёт на `currentRevision.baseVersion`** (`v9.baseVersion = 7`), перепрыгивая плохую откатаную `v8`!
   - **ЗАПРЕЩЕНО** делать откат как `currentVersion - 1`!
   - Ручной откат к **любой** конкретной версии `vK` из истории (выбранной пользователем) также поддерживается.
3. **От какой версии считать `diffFromPrev`:**
   - При создании `v9` поверх активной `v7` `baseVersion = 7`, и `diffFromPrev` считается именно от **активной `v7 → v9`** (а не от откатаной `v8`).
4. **Что происходит при откате (`rollback(registry, name, targetVersion, reason)`):**
   - В одной транзакции под `SELECT ... FOR UPDATE` на строке рабочей таблицы:
     1. Находим текущую активную ревизию (`fromRev`, напр. `v8`) и целевую (`toRev`, напр. `v7`). Если `fromRev.id === toRev.id` → no-op.
     2. `v8` **НЕ удаляется**, номера `7` и `8` **НЕ меняются местами**, новая копия текста **НЕ создаётся**.
     3. В `fromRev.switchEvents` дописываем `{ action: "rolled_back", toVersion: toRev.version, reason, at: nowISO }`.
     4. В `toRev.switchEvents` дописываем `{ action: "activated_via_rollback", fromVersion: fromRev.version, reason, at: nowISO }`.
     5. В рабочей таблице (`PromptGenerationsFiles` / `ValidationFiles`) обновляем: `activeRevisionId = toRev.id`, `fileVersion = String(toRev.version)`, `text = toRev.text`.
   - Локально (или через CLI `prompts:export`) обновляем `.md`-файл в проекте до текста `v7`.
5. **Обработка всех 4 граничных случаев при обновлении файла (`updatePrompt(registry, name, rawText, opts)`):**
   - Нормализуем `text = rawText.replace(/\r\n/g, "\n").trim()`, считаем `hashC = sha256(text)`.
   - Валидируем содержимое (парсер `marker-dicts` для 4 словарей маркеров, схема для `Draft_Angles`, плейсхолдеры для `Body_Role_Prompt`/`Title_Role_Prompt`).
   - Открываем транзакцию + `SELECT ... FOR UPDATE` на строке файла в рабочей таблице:
     - **Случай A (`hashC === activeRev.contentHash`):** текст не изменился → **NO-OP** (версия не растёт, в БД ничего не пишем; баг `&& !only` устранён).
     - **Случай B (`hashC` совпал с уже существующей ревизией `existingRev` в `PromptRevision`, напр. старой откатаной `v8`):**
       - Если вызов из сид-скрипта без `--force-restore`: **СТОП с понятной ошибкой/предупреждением** (*«В .md лежит старая версия v8, а в БД активна v7 после отката — выполни `prompts:export` или укажи `--force-restore`»*). Откат защищён от случайной перезаписи!
       - Если явный `restore` (из UI или `--force-restore`): дубль текста НЕ создаётся; дописываем `{ action: "restored", fromVersion: activeRev.version, reason, at }` в `existingRev.switchEvents` и переводим `activeRevisionId` / `fileVersion` / `text` на `existingRev`.
     - **Случай C (`hashC` уникален — реально новый текст):**
       1. `nextVersion = COALESCE(MAX(version), 0) + 1` из `PromptRevision` (после отката `8 → 7` даст `9`!).
       2. `baseVersion = activeRev.version` (`7`), `diffFromPrev = unifiedDiff(activeRev.text, text)`.
       3. `INSERT` новой строки в `PromptRevision` (`switchEvents = null`).
       4. `UPDATE` рабочей таблицы (`activeRevisionId = newRev.id`, `fileVersion = String(nextVersion)`, `text`).
     - **Случай D (параллельные правки — race condition):** `SELECT ... FOR UPDATE` на рабочей строке + `@@unique([registry, name, version])` гарантируют, что второй процесс дождётся завершения первого и получит `nextVersion + 1`.

---

## 4. Подпоток D — Индексы БД, Backfill, Миграции и Серверный слой агрегации

### 4.1. Индексы БД
- `PipelineRun`: `(source, createdAt)`, `(source, status, createdAt)`, `(status, createdAt)`, `(modelProfile, createdAt)`, `(type, createdAt)` + **GIN-индекс** по `promptSnapshot` (`CREATE INDEX ... USING GIN ("promptSnapshot")`).
- `Post`: `(source, reviewStatus, createdAt)`, `(type, createdAt)`.
- `DraftJudge`: `(winnerAngleId)`.
- `ValidationRun`: `(pipelineRunId, targetKind)`, `(targetKind, type, createdAt)`, `(postId)`.
- `PromptRevision`: `@@unique([registry, name, version])`, `@@unique([registry, name, contentHash])`, `(registry, name, createdAt)`.
- `Chunk`: `(type, depletion)`, `(type, isHumanFinal)`.

### 4.2. Backfill и совместимость
- **Промпты:** стартовый backfill всех активных файлов (`19 + 8 + 8 вынесенных из кода`) в `PromptRevision` (и их `.md` зеркала в `docs/Info_ForGeneration/`).
- **Старые `PipelineRun`:** `source` получает `DEFAULT 'dev'`, `modelProfile` и `finalBody`/`finalTitle` у исторических строк остаются `null`, а старые `costs` (числа) читаются через обратно совместимый нормализатор во всех 6 точках.
- **Чтение финала в Dev UI и `/compare` (`run-from-db.ts`, `from-db.ts`):** для новых прогонов финал читается напрямую из `PipelineRun.finalTitle` / `PipelineRun.finalBody`; для старых прогонов без `finalBody` остаётся текущий fallback на реконструкцию через `applyPunctuationEdits`.
- **CLI-входы:** `src/features/pipeline/index.ts` (`main()`) и `src/features/pipeline/scripts/run-batch.ts` принимают/пробрасывают `source` и `modelProfile`.

### 4.3. Протокол миграций БД
- По [DB_MIGRATIONS.md](../../../../DB_MIGRATIONS.md) `prisma migrate dev` и `prisma db push` виснут на пулере Supabase `:6543`.
- Все миграции Этапа 0 выполняются **строго по ручному протоколу**: `prisma validate` → локальный `prisma migrate diff` → `prisma/migrations/<ts>_<name>/migration.sql` (плюс `CREATE INDEX ... USING GIN` для `promptSnapshot`) → применение одной `pg`-транзакцией с таймаутами → запись checksum в `_prisma_migrations` → `prisma generate`.

### 4.4. Серверный слой агрегации (фундамент для «Статистики»)
- Тяжёлые поля (`RetrievalBundle.context`, `GeneratedPost.promptDraft/prompt`, `DraftJudge.drafts`, `ValidationRun.analysis/checks` целиком) **никогда не отправляются** в общие списки/дашборды.
- Агрегации (суммы `PipelineRun.costs` + `ValidationRun.costs` по `pipelineRunId`, доля `fallback`, статусы, ошибки из `PipelineRun.stepErrors` + `ValidationRun.stepErrors`, вердикты, скоры чекеров, win-rate `DraftJudge.winnerAngleId`, запас чанков `Chunk`) считаются на сервере (уход от `LIMIT 100` в `GET /api/runs`) с фильтрами `from`/`to`, `source`, `pillar`, `modelProfile`.

---

## 5. Полная карта таблиц БД, связей и живые примеры записей

### 5.1. Диаграмма связей (ER-схема контура Этапа 0)

```mermaid
erDiagram
    PipelineRun ||--o| RetrievalBundle : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| EvalRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| GeneratedPost : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ ValidationRun : "pipelineRunId (generated, CASCADE)"
    PipelineRun ||--o{ RegenerationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ PunctuationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| Post : "pipelineRunId (SET NULL, Этап 3)"

    GeneratedPost ||--o| DraftJudge : "generatedPostId (CASCADE)"
    GeneratedPost ||--o| ValidationRun : "generatedPostId (CASCADE)"

    Post ||--o{ ValidationRun : "postId (human_final, Этап 5)"
    Post ||--o{ Episode : "postId (Этап 3)"

    PromptRevision ||--o{ PromptGenerationsFiles : "activeRevisionId (SET NULL)"
    PromptRevision ||--o{ ValidationFiles : "activeRevisionId (SET NULL)"
```

> **Ключевая идея связей (максимально чисто — всего 1 новая таблица `PromptRevision`, а мёртвая `PromptFileUsage` удалена):**
> - **Контур прогонов (`PipelineRun → артефакты`):** `PipelineRun` сам хранит свой готовый финал (`finalTitle`, `finalBody`), `promptSnapshot`, `costs` (7 собственных шагов) и `stepErrors` (только шаги пайплайна). `ValidationRun` полностью автономен и хранит свои `costs` (7 подэтапов), `durationMs`, `error` и `stepErrors` — без дублирования в `PipelineRun`; на чтении/в аналитике они совмещаются по `pipelineRunId`.
> - **Контур редакции (`Post` — на Этапе 3):** в Этапе 0 схема `Post` вычищена и готова; при выборе победителя на Этапе 3 `Post` ссылается на `PipelineRun` через `pipelineRunId (ON DELETE SET NULL)`, поэтому удаление технического прогона никогда не снесёт утверждённый `Post`.
> - **Контур промптов (`PromptRevision ← PromptGenerationsFiles / ValidationFiles`):** ровно 1 новая таблица. Уникальные тексты (`contentHash`), родитель правки (`baseVersion`) и события откатов (`switchEvents Json?`).

---

### 5.2. Точная структура таблиц и полей БД (что меняется в Этапе 0)

#### Контур прогонов, валидации и очищенного каркаса `Post`

| Таблица | Поля (ключевые и новые) | Изменения в Этапе 0 | Ключи и `ON DELETE` |
|---|---|---|---|
| **`PipelineRun`** *(корень прогона + финал автогенерации)* | `id`, `source` (`RunSource`), `modelProfile?`, `type`, `anchorId?`, `topic?`, `format?`, `status` (`RunStatus`), **`finalTitle?`**, **`finalBody?`**, `error?`, **`stepErrors?` (`Json`)**, `costs?` (`Json` — 7 шагов без `validation`), **`promptSnapshot?` (`Json`)**, **`durationMs?`**, **`finishedAt?`**, `createdAt`, `updatedAt` | **Добавлены:** `source`, `modelProfile`, `finalTitle`, `finalBody`, `stepErrors`, `promptSnapshot`, `durationMs`, `finishedAt`. `costs` расширен объектами `{ cost, model, fallback, attempts, durationMs, slots }` (7 собственных шагов). | `PK(id)`, `GIN(promptSnapshot)`, индексы `(source, status, createdAt)`, `(status, createdAt)`, `(modelProfile, createdAt)`. |
| **`ValidationRun`** *(автономная переиспользуемая валидация V4)* | `id`, `generatedPostId?`, `pipelineRunId?`, **`postId?`**, `targetKind` (`ValidationTargetKind`), `inputText`, `inputHash`, `type`, `analysis`, `checks`, `summary?`, `verdict?`, **`costs?` (`Json` — единый контракт `StepCostsMap`, 7 подэтапов)**, **`durationMs?`**, **`error?`**, **`stepErrors?` (`Json`)**, `createdAt`, `updatedAt` | `targetKind` переведён в enum `ValidationTargetKind` (`generated \| human_final`). **Добавлены:** `postId`, `costs` (тот же `StepCostsMap`, что и в `PipelineRun`: 7 подэтапов + `slots: { A, B }`), `durationMs`, `error`, `stepErrors` — **без дублирования в `PipelineRun`**. | `PK(id)`, `FK(pipelineRunId → PipelineRun.id) CASCADE`, `FK(postId → Post.id) CASCADE`, `INDEX(pipelineRunId, targetKind)`. |
| **`DraftJudge`** *(сравнение 3 драфтов, G4/G5)* | `id`, `generatedPostId`, `promptFileVersion`, `drafts` (`Json`), `winnerLabel`, **`winnerAngleId?`**, **`winnerInstruction?`**, `createdAt` | **Добавлены:** `winnerAngleId`, `winnerInstruction`. | `PK(id)`, `FK(generatedPostId → GeneratedPost.id) CASCADE`, `INDEX(winnerAngleId)`. |
| **`Post`** *(только чистка схемы в Этапе 0; запись появится на Этапе 3)* | `id`, `pipelineRunId?`, `source` (`RunSource`), `reviewStatus` (`PostReviewStatus`), `type`, `anchorId?`, `topic?`, `title`, `draft`, `finalTitle?`, `final?`, `verdict?`, `modelProfile?`, `model?`, `winnerAngleId?`, `promptSnapshot?`, `createdAt`, `updatedAt` | **Удалены legacy:** `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`. **Актуализирована схема** миграцией, в коде `runPipeline` не пишем. | `PK(id)`, `UNIQUE(pipelineRunId)`, `FK(pipelineRunId → PipelineRun.id) ON DELETE SET NULL`. |

#### Контур промптов и версионирования (всего 1 новая таблица + 2 существующие; `PromptFileUsage` удаляется)

| Таблица | Поля | Роль в системе | Ключи и ограничения |
|---|---|---|---|
| **`PromptGenerationsFiles`** и **`ValidationFiles`** *(рабочие таблицы, уже есть)* | `id`, `name`, `text`, `fileVersion`, `order?`, **`activeRevisionId?`**, `createdAt`, `updatedAt` | Быстрый кэш **актуальных** текстов для `prompt-cache.ts` (~35 строк суммарно с учётом 8 вынесенных из `.ts`). | `PK(id)`, `UNIQUE(name)`, `FK(activeRevisionId → PromptRevision.id) ON DELETE SET NULL`. |
| **`PromptRevision`** *(единственная новая таблица)* | `id`, `registry` (`"generation" \| "validation"`), `name`, `version` (`Int`), **`baseVersion?` (`Int`)**, `text` *(полный текст)*, **`contentHash`** (`sha256`), `diffFromPrev?`, `changeSource` (`"seed" \| "manual" \| "learning"`), `comment?`, **`switchEvents?` (`Json`)**, `createdAt` | Неизменяемая история **уникальных** текстов промптов (1 строка = 1 версия, **0 дублей**), родитель правки для отката (`baseVersion`) и аудит откатов (`switchEvents`). | `PK(id)`, `UNIQUE(registry, name, version)`, `UNIQUE(registry, name, contentHash)`. |
| ~~`PromptFileUsage`~~ *(удаляется)* | — | Была мёртвой (`0` записей). Заменена 1 компактной колонкой `promptSnapshot Json?` в `PipelineRun`. | Удаляется миграцией Этапа 0. |

---

### 5.3. Живой пример №1 в БД — сценарий промптов `v7 → v8 → откат на v7 → новая правка v9`

#### Таблица `PromptGenerationsFiles` (рабочая — всегда 1 активная строка на файл)
| name | fileVersion | activeRevisionId | text *(укорочено)* |
|---|---|---|---|
| `Regeneration_Prompt` | `"9"` | `rev_009` | `"Ты редактор v9 (убрали штампы, оставили ритм v7)..."` |
| `Body_Role_Prompt` | `"1"` | `rev_001` | `"Ты — автор Telegram-постов. Пишешь как живой человек..."` |
| `Draft_Angles` | `"1"` | `rev_002` | `"[{\"id\":\"facts\",\"pillars\":[\"PROOF\",\"METHOD\"],...}]"` |

#### Таблица `PromptRevision` (уникальные версии + `baseVersion` + `switchEvents` прямо здесь!)
| id | name | version | baseVersion | contentHash | changeSource | switchEvents *(Json — `null` пока не откатывали)* | createdAt |
|---|---|---|---|---|---|---|---|
| `rev_007` | `Regeneration_Prompt` | `7` | `null` | `a1b2c3...` | `seed` | `[{"action":"activated_via_rollback","fromVersion":8,"reason":"Просел voice_tone","at":"28.12 09:30"}]` | 25.12 10:00 |
| `rev_008` | `Regeneration_Prompt` | `8` | `7` | `d4e5f6...` | `manual` | `[{"action":"rolled_back","toVersion":7,"reason":"Просел voice_tone","at":"28.12 09:30"}]` | 27.12 14:00 |
| `rev_009` | `Regeneration_Prompt` | `9` | **`7`** | `9988aa...` | `seed` | `null` | 29.12 11:00 |

> **На `rev_009`:** номер стал **`9`** через `MAX(version) + 1 = 8 + 1` (не сломал `v8`); `baseVersion = 7` → откат на шаг назад вернёт именно **`v7`** (перепрыгнув плохую `v8`); в `rev_008.switchEvents` осталась причина отката.

#### Колонка `PipelineRun.promptSnapshot` (пишется на старте прогона!)
| PipelineRun | status | promptSnapshot *(Json — все ~35 файлов в одной ячейке)* |
|---|---|---|
| `run_102` | `failed` | `{"generation":{"VOICE":1,"Regeneration_Prompt":8,"Body_Role_Prompt":1,...},"validation":{"Eval_Judge_Prompt":1,...}}` |
| `run_103` | `generated` | `{"generation":{"VOICE":1,"Regeneration_Prompt":7,"Body_Role_Prompt":1,...},"validation":{"Eval_Judge_Prompt":1,...}}` |

---

### 5.4. Живой пример №2 в БД — успешный `cron`-прогон + упавший `dev`-прогон (ошибки без дублирования!)

#### Таблица `PipelineRun`
| id | source | modelProfile | status | finalTitle | finalBody | durationMs | error | stepErrors *(ТОЛЬКО шаги пайплайна — БЕЗ валидации!)* |
|---|---|---|---|---|---|---|---|---|
| `run_201` | `cron` | `claudehub` | `generated` | `"Как сайт приносит 85 тыс."` | `"Итоговый текст после Punctuation..."` | `184200` | `null` | `[{"step":"punctuation","fatal":false,"attempts":3,"message":"Idle timeout 30s","model":"qwen3-8-flash","at":"..."}]` |
| `run_202` | `dev` | `base` | **`failed`** | `null` | `null` | `91400` | `"[validation] ai_tells/B: Idle timeout"` | `[{"step":"cleaned","fatal":false,"attempts":3,"message":"ok=false, откат на assembled","model":"z-ai/glm-5.3-flash","at":"..."}]` |

#### Таблица `ValidationRun` (цены 7 подэтапов в том же контракте `StepCostsMap`, длительность, ошибки и ретраи живут ТОЛЬКО здесь!)
| id | pipelineRunId | postId | targetKind | verdict | durationMs | costs *(Json — тот же плоский `StepCostsMap`, что в `PipelineRun`)* | error | stepErrors *(Json)* |
|---|---|---|---|---|---|---|---|---|
| `val_701` | `run_201` | `null` | `generated` | `pass` | `62000` | `{"analyst":{"cost":0.004,"model":"gpt-6-astra",...},"groundedness":{"cost":0.0038,"slots":{"A":{...},"B":{...}}},...}` | `null` | `[{"subStep":"voice_tone","slot":"B","attempt":1,"fatal":false,"message":"JSON parse error (retry OK)","model":"claude-opus-5","at":"..."}]` |
| `val_702` | `run_202` | `null` | `generated` | `null` | `38500` | `{"analyst":{"cost":0.004,...},"ai_tells":{"cost":0.007,"slots":{"A":{...},"B":{...}}}}` | `"ai_tells/B: Idle timeout"` | `[{"subStep":"ai_tells","slot":"B","attempt":3,"fatal":true,"message":"OpenRouter stream Idle timeout (30s)","model":"deepseek/...","at":"..."}]` |
| `val_799` *(Этап 5)* | `null` | `post_901` | `human_final` | `pass` | `58100` | `{"analyst":{"cost":0.0035,...},"synthesizer":{"cost":0.0028,...},...}` | `null` | `null` |

> **Что видно прямо из этих строк:**
> 1. В `run_201` упала `punctuation` → текст сохранён в `PipelineRun.finalBody` + `finalTitle`, а нефатальный сбой `punctuation` лежит в `PipelineRun.stepErrors`.
> 2. В `run_202` упала валидация (`ai_tells/B`) → `PipelineRun` получил `status = "failed"` и короткий `error`, но **детальные ретраи и ошибки чекеров НЕ продублированы в `PipelineRun.stepErrors`** — они лежат строго в `val_702.stepErrors` (и точно так же будут работать в `val_799` на `Post`!).
> 3. Таблица `Post` в Этапе 0 пуста — она наполнится на Этапе 3, когда копирайтер выберет победителя из 3 `PipelineRun`.

#### Таблица `DraftJudge` (для `run_201`)
| id | generatedPostId | winnerLabel | winnerAngleId | winnerInstruction |
|---|---|---|---|---|
| `dj_501` | `gp_301` | `"2"` | **`scene`** | `"Начни с живого эпизода или конкретной детали из якоря..."` |

---

### 5.5. Матрица: кто пишет и кто читает каждую таблицу в системе

| Таблица | Кто пишет в Этапе 0 | Кто читает сейчас (Dev + Этап 0) | Как участвует в будущих этапах (Этапы 2–5) |
|---|---|---|---|
| **`PipelineRun`** | `runPipeline` (старт: `promptSnapshot`/`source`/`modelProfile`; шаги: `costs`, `stepErrors`; финал: `finalTitle`, `finalBody`, `durationMs`; Stale Sweep) | Dev Dashboard, `/compare`, `run-from-db.ts` (читает готовый финал и `promptFiles` без реконструкции) | **Этап 2:** главный источник FinOps (`costs`, `durationMs`), надёжности (`status`, `stepErrors`) и версий (`promptSnapshot`); **Этап 3:** 3 кандидата сета. |
| **`ValidationRun`** | `Validation` (шаг 7: `analysis`, `checks`, `summary`, `verdict`, **`costs`**, **`durationMs`**, **`error`**, **`stepErrors`**) | Dev Dashboard, `/compare`, `GET /api/validation` (фильтр `targetKind="generated"`), `GET /api/pipeline/run` (подмешивает `sumStepCosts(validationRun.costs)`) | **Этап 2:** скоры 5 чекеров, цены 7 подэтапов (тем же `sumStepCosts`) и аналитика ошибок/ретраев валидации по `pipelineRunId`; **Этап 5:** автономная валидация `human_final` по `postId` со своими ценами. |
| **`DraftJudge`** | `Generation` (G4/G5: `+ winnerAngleId`, `+ winnerInstruction`) | Dev Dashboard, `/compare` | **Этап 2:** win-rate углов по индексу `winnerAngleId`; **Этап 5:** обучение весов углов и `preferences` судьи. |
| **`Post`** | *Никто в Этапе 0* (только чистка схемы миграцией) | *Не читается в Этапе 0* | **Этап 3:** создаётся для выбранного копирайтером победителя (`finalTitle`, `final`, `Episode`); **Этап 5:** источник `humanDiff` и `BEST`. |
| **`PromptGenerationsFiles` / `ValidationFiles`** | Единый промпт-сервис (сид, откат, админка) | `prompt-cache.ts` (прогрев на старте прогона) | **Этап 5:** обновление активного указателя при утверждении `Prompt Proposal` или 1-клик откате. |
| **`PromptRevision`** | Единый промпт-сервис (только при уникальном `contentHash`; откаты пишутся в `switchEvents`) | CLI `prompts:export`, откат (по `baseVersion`), просмотр истории | **Этап 2:** маркеры обновлений/откатов на графиках и сопоставление с текстом; **Этап 5:** UI истории, diff, память об откатанных версиях и 1-клик откат. |

---

## 6. Статус решений по Этапу 0 (всё утверждено)

- **Итоговый текст автопайплайна (`finalTitle` + `finalBody`) пишется в `PipelineRun`** (после `Regeneration` + `Punctuation` + `Title`); `PunctuationRun` хранит только `diff`.
- **Таблица `Post` в Этапе 0 только очищается от legacy-мусора миграцией** (`tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`), **но из `runPipeline` в неё не пишем** — `Post` оживает на Этапе 3 для выбранного копирайтером победителя.
- **Разделение ошибок БЕЗ дублирования:**
  - `ValidationRun` хранит свои `error String?` + `stepErrors Json?` (все 7 подэтапов, ретраи, слоты A/B — полная автономность для переиспользования на `Post` и калибровках).
  - `PipelineRun` хранит свои `error String?` + `stepErrors Json?` (шаги, живущие только в пайплайне: `eval`, `cleaned`, `drafts`, `judge`, `regeneration`, `punctuation`, `title`, `timeout`) — **детальные ошибки валидации туда НЕ дублируются**.
  - Строгий Вариант А: падение `Validation` / `Regeneration` роняет `PipelineRun` в `failed` (без `finalBody`), падение `Punctuation` не выбрасывает пост, но пишет `fatal: false` в `PipelineRun.stepErrors`.
- Единые enum-контракты: **`RunSource`** (`dev | cron | calibration`), **`PostReviewStatus`**, **`ValidationTargetKind`** (`generated | human_final`, плюс `ValidationRun.postId`).
- **Токены не храним** — только USD и `durationMs`; профиль **`Gemini` бесплатный (`$0`)**.
- **Честные цены (`onCost` во всех 8 LLM-шагах) по ЕДИНОМУ контракту `StepCostsMap` без дублирования:**
  - `PipelineRun.costs` (7 собственных шагов: `eval`, `cleaned`, `drafts`, `judge`, `regeneration`, `punctuation`, `title`) и `ValidationRun.costs` (7 подэтапов: `analyst`, 5 чекеров с `slots: { A, B }`, `synthesizer`) используют **один и тот же взаимозаменяемый формат `StepCostEntry`**, единый атомарный JSONB-merge и одни и те же `normalizeStepCosts` / `sumStepCosts` (без поля `total` внутри JSON);
  - на чтении (API, `/compare`, Статистика) обе карты совмещаются по `pipelineRunId` (`sumStepCosts(validationRun.costs)`, с fallback на старое `PipelineRun.costs.validation` для исторических прогонов);
  - обратная совместимость во всех 6 парсерах `costs`.
- **Защита от «зомби-прогонов»:** `AbortSignal` + `SIGTERM`/`SIGINT` + `Stale Sweep`.
- **Вынос ВСЕХ 8 захардкоженных промптов из `.ts` в БД** (включая чистку «Романа Пузата» в `title-assemble.ts`) + **дублирование в `.md` в проекте** (бэкап в Git + CLI-экспорт `prompts:export`).
- **Минималистичный паттерн указателя для версий промптов (1 новая таблица `PromptRevision`, без `PromptSwitchLog`, мёртвая `PromptFileUsage` удалена):**
  - прямой указатель `activeRevisionId` в `PromptGenerationsFiles` / `ValidationFiles`;
  - `PromptRevision` с уникальным `contentHash` (3 задачи), `baseVersion` (откат на шаг назад всегда на `baseVersion`, `v9 → v7`), `switchEvents Json?` (аудит откатов и причин);
  - следующая версия всегда `MAX(version) + 1` под `FOR UPDATE`; умный сид с защитой от забытого `.md` и валидацией маркеров / `Draft_Angles`;
  - прогрев `prompt-cache` на старте `runPipeline` → немедленная запись `PipelineRun.promptSnapshot` (+ GIN-индекс).
- **`DraftJudge`** хранит `winnerAngleId` и `winnerInstruction`.

---

## 7. Разбивка Этапа 0 на параллельные треки (для мультиагентной реализации)

Чтобы 2 агента могли реализовать Этап 0 параллельно без конфликтов по файлам:

1. **Трек 0 (сначала, 1 агент — общий контракт БД):**
   - Правка `prisma/schema.prisma`: enum'ы (`RunSource`, `PostReviewStatus`, `ValidationTargetKind`), чистка `Post`, расширение `PipelineRun` (`source`, `modelProfile`, `finalTitle`, `finalBody`, `stepErrors`, `promptSnapshot`, `durationMs`, `finishedAt`), `ValidationRun` (`postId`, `targetKind` enum, `costs`, `durationMs`, `error`, `stepErrors`), `DraftJudge` (`winnerAngleId`, `winnerInstruction`), новая таблица `PromptRevision`, `activeRevisionId` в рабочих таблицах промптов, удаление мёртвой `PromptFileUsage`, индексы (включая `GIN` по `promptSnapshot`).
   - Миграция строго по ручному протоколу [DB_MIGRATIONS.md](../../../../DB_MIGRATIONS.md) + `npx prisma generate`.

2. **Трек 1 (Агент A — Промпты, `PromptRevision` и вынос 8 хардкодов):**
   - Сервис промптов: нормализация, `contentHash`, `MAX(version) + 1` под `FOR UPDATE`, `baseVersion`, `switchEvents`, `rollback()`, защита от забытого `.md`, валидация словарей маркеров / `Draft_Angles`.
   - Вынос всех 8 захардкоженных промптов из `.ts` в `docs/Info_ForGeneration/*.md` + БД (включая чистку «Романа Пузата» в `title-assemble.ts`).
   - Обновление `seed-prompt-files.ts`, `seed-validation-files.ts`, добавление `prompts:export` и стартовый backfill всех ~35 промптов в `PromptRevision`.
   - Хелпер прогрева `prompt-cache.ts` → сборка `promptSnapshot`.

3. **Трек 2 (Агент B — `PipelineRun` финал, раздельные честные цены и `stepErrors` без дублирования, `DraftJudge`, защита от «зомби» и агрегации):**
   - `onCost` во всех 8 LLM-шагах + проброс `model`/`fallback`/`attempts` (`cleaner`, `judge`, `run-checker`, `eval/llm.ts`).
   - `ValidationRun.costs` (единый контракт `StepCostsMap` на 7 подэтапов + `slots: { A, B }`, атомарный JSONB-merge), `ValidationRun.durationMs`, `ValidationRun.error` и `ValidationRun.stepErrors` внутри оркестратора валидации (автономно, без дублирования в `PipelineRun`).
   - Расширение `PipelineRun.costs` (7 собственных шагов в том же контракте `StepCostsMap`, атомарный JSONB-merge) + совмещение `PipelineRun.costs` + `sumStepCosts(validationRun.costs)` на чтении (`GET /api/pipeline/run`, `GET /api/runs`, `run-from-db.ts`) + обновление всех 6 парсеров `costs` на обратную совместимость.
   - `PipelineRun.stepErrors` (только шаги пайплайна) + Вариант А строгости (`Validation`/`Regeneration` → `failed`, `Punctuation` → `fatal: false`), `finalTitle`/`finalBody`, `durationMs`/`finishedAt`, `AbortSignal` + `SIGTERM` + `Stale Sweep`.
   - Запись `DraftJudge.winnerAngleId` / `winnerInstruction`; фильтр `targetKind: "generated"` в `api/validation` и `run-from-db.ts`.
   - Серверный слой агрегации (уход от `LIMIT 100` в `GET /api/runs`, совмещение `costs` и `stepErrors` из `PipelineRun` + `ValidationRun` по `pipelineRunId`).

4. **Финальная стыковка (интеграция Трека 1 + Трека 2):**
   - В `src/features/pipeline/index.ts`: подключить прогрев `prompt-cache` → `PipelineRun.promptSnapshot` на старте.
   - Обновление `run-from-db.ts` и `from-db.ts`: чтение `promptFiles` из `PipelineRun.promptSnapshot` и финала из `PipelineRun.finalTitle`/`finalBody` (с fallback для старых прогонов).
   - Прогон `npm run typecheck` и всех unit-тестов (`test:generation`, `test:pipeline`, `test:validation`, `test:regeneration`).
