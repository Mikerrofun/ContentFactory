> **Статус: НЕ РЕАЛИЗОВАНО (план архитектуры и потоков данных, создан 25.12.2026, финализирован по итогам аудита 25.12.2026).**
> Это **Этап 0 (`BeforeLearning`)** — обязательная подготовка данных, схем, честных цен, единого реестра промптов и наблюдаемости системы **до** запуска статистики, разделения фронтенда, крона 7×3 и самого самообучения.
> Мастер-карта всех этапов: [LearningPlan.md](../LearningPlan.md).

---

# Этап 0. Подготовка системы до самообучения (`BeforeLearning`)

**Главная цель этапа:** закрыть все слепые зоны текущего 11-шагового пайплайна (потерю финального текста после пунктуации, захардкоженные в коде промпты, отсутствие истории версий промптов и отката, нечестный расчёт цен без сгоревших попыток/фоллбеков и без разбивки подэтапов валидации, потерю ошибок шагов, зависающие «зомби»-прогоны), чтобы система начала копить **чистые, полные, версионированные данные** уже в процессе текущей донастройки генерации.

> **Принцип этого документа:** здесь описаны **потоки данных, сущности, единые enum-контракты, полная карта таблиц БД с примерами записей, состав выносимых промптов и инварианты**. Все ключевые решения утверждены (см. §6); документ готов как опора для пошаговой реализации.

---

## 0. Текущие разрывы в системе (что чиним в `BeforeLearning`)

| # | Разрыв в текущем коде | Где сейчас в проекте | К чему приводит без фикса |
|---|---|---|---|
| **G1** | **Итоговый текст после `Punctuation` нигде не хранится целиком.** `GeneratedPost.body` хранит сырой G7-драфт; `RegenerationRun.regeneratedText` — текст после перегенерации; `PunctuationRun` — только `diff`. `finalBody` собирается в памяти и реконструируется на лету в `run-from-db.ts`. | `src/features/pipeline/index.ts`, `src/features/pipeline-run/server/run-from-db.ts`, `prisma/schema.prisma` | Любая правка `applyPunctuationEdits` сломает исторические тексты; нет единого неизменяемого исходника для копирайтера и расчёта `humanDiff`; таблица `Post` простаивает мёртвой с устаревшими полями. |
| **G2** | **Нет истории изменений промптов и отката; таблица `PromptFileUsage` в БД мёртвая.** `PromptGenerationsFiles` (19 файлов) и `ValidationFiles` (8 файлов) перезаписываются in-place. `PromptFileUsage` нигде не заполняется (`0` записей из `src/`), а `seed-prompt-files.ts --only=...` накручивает `fileVersion + 1`, даже если текст не менялся. | `prisma/schema.prisma`, `seed-prompt-files.ts`, `seed-validation-files.ts`, `Generation/index.ts` | Невозможно откатить промпт или сопоставить прогон с точным текстом промпта; `AssembledBlock` в `/compare` всегда пустой; ложные инкременты версий загрязняют историю. |
| **G3** | **Часть критических промптов захардкожена в TypeScript**, мимо БД и `.md`. | `BodyGeneration/prompt/base/sections.ts`, `Generation/config/generation.config.ts`, `title/prompt/title-assemble.ts`, `retrieval/eval/judge.ts`, `regeneration/steps/prompt.ts` | Правки `roleSection`, `DRAFT_ANGLES`, `JUDGE_BASE_PROMPT`, `Title` и `Eval` не попадают в версии промптов и не могут подбиваться самообучением; в `title-assemble.ts` осталась старая строка «Романа Пузата». |
| **G4** | **Цены нечестные и без детализации подэтапов.** `onCost` (учёт сгоревших попыток при пустом ответе / `finish_reason="length"` / переходе на `fallback`) подключён **только в `cleaner`**. В `validation` пишется одна общая сумма без разбивки по 7 подэтапам. Нет флага `fallback` и `attempts` по шагам. | `Generation/index.ts`, `Validation/index.ts`, `regeneration/index.ts`, `punctuation/index.ts`, `retrieval/eval/llm.ts`, `pipeline/index.ts` | Реальные расходы на ретраях и фоллбеках теряются; нельзя увидеть стоимость и надёжность каждого подэтапа валидации и долю срабатываний fallback-моделей. |
| **G5** | **Неполная фиксация фактически сработавших моделей, профиля запуска и угла-победителя.** `modelProfile` живёт только в `AsyncLocalStorage`; модели `cleaner`/`judge`/`title` не сохраняются в БД; в `DraftJudge` победивший `angleId` + `instruction` зарыты внутри тяжёлого JSON `drafts[]`. | `api/pipeline/run/route.ts`, `pipeline-run.ts`, `Generation/index.ts`, `draft-judge.ts` | Нельзя сравнивать профили `base` vs `gemini` vs `claudehub` и win-rate углов `DRAFT_ANGLES` без парсинга мегабайт JSON. |
| **G6** | **Ошибки Shadow-шагов (`Validation`, `Regeneration`, `Punctuation`) теряются в БД.** При их сбое `PipelineRun.status` всё равно становится `"generated"` с `error = null`, а текст причины сбоя нигде не сохраняется. | `src/features/pipeline/index.ts`, `prisma/schema.prisma` | Половина реальных сбоев невидима в БД; крон и статистика считают непроверенный пост без валидации/перегенерации успешным. |
| **G7** | **Зависшие «зомби-прогоны» и отсутствие общей длительности.** `PipelineRun` не хранит `durationMs`; при внешнем таймауте `Promise.race` `AbortSignal` не передаётся в `runPipeline`, а при рестарте сервера прогоны навечно застревают в `pending` / `retrieved` / `evaluated`. | `api/pipeline/run/route.ts`, `pipeline/index.ts`, `prisma/schema.prisma` | Искажаются Success Rate %, воронка статусов и p50/p95 времени генерации. |
| **G8** | **Нет единого `source` (`dev \| cron \| calibration`)** и не определена политика удаления `Post` ↔ `PipelineRun`. | `prisma/schema.prisma`, `api/pipeline/run/route.ts` | Тесты разработчика смешиваются с боевыми генерациями (включая упавшие); удаление `PipelineRun` может случайно снести утверждённый `Post`. |
| **G9** | **Нет серверного слоя агрегации и нужных индексов.** `GET /api/runs` жёстко обрезан `LIMIT 100` без фильтров и агрегаций. | `src/app/api/runs/route.ts`, `prisma/schema.prisma` | Невозможно строить аналитику по всей истории без перегрузки браузера. |

---

## 1. Подпоток A — Единые контракты, `Post` главнее `PipelineRun`, `DraftJudge` и `ValidationRun`

### 1.1. Единые сквозные enum-контракты (одинаковые имена и значения во всей БД)
Чтобы связи между таблицами, фильтрация в Статистике и будущий переиспользуемый контур `Post` работали без рассинхрона строк:

```prisma
enum RunSource {
  dev
  cron
  calibration
}

enum PostReviewStatus {
  dev_only
  pending_review
  approved
  rejected
}

enum ValidationTargetKind {
  generated
  human_final
}
```
- Поле **`source RunSource @default(dev)`** имеет **одно и то же имя и enum** и в `PipelineRun` (пишется при старте прогона — нужно, чтобы упавшие `failed` прогоны без `Post` тоже разделялись на `dev` vs `cron`), и в `Post` (копируется при создании — чтобы `Post` оставался самодостаточным, даже если `PipelineRun` удалён).
- Поле **`targetKind ValidationTargetKind`** единообразно разделяет прогоны переиспользуемого этапа валидации (`generated` для автопайплайна на `PipelineRun`, `human_final` для будущей проверки правок копирайтера на `Post`).

### 1.2. Оживление и чистка таблицы `Post`
Вместо дублирующей колонки `finalBody` в `GeneratedPost` **очищаем и оживляем таблицу `Post`**:
- **Удаляем мёртвые legacy-поля ранней спеки:** `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`.
- **Оставляем и добавляем только актуальные поля:**
  - `id String @id @default(cuid())`
  - `source RunSource @default(dev)` — происхождение (`dev | cron | calibration`)
  - `reviewStatus PostReviewStatus @default(dev_only)` — статус ревью (`dev_only` для `dev`, `pending_review` для `cron`)
  - `type PostType` — пиллар (`human | proof | method | trust`)
  - `anchorId String?` — ID чанка-якоря
  - `topic String?` — тема якоря
  - `title String` — итоговый заголовок автопайплайна (шаг `Title`)
  - `draft String` — **неизменяемый итоговый текст автопайплайна** (`finalBody` после `Regeneration` + `Punctuation`, до любых правок человека)
  - `finalTitle String?` — заголовок после правок копирайтера (Этап 3)
  - `final String?` — текст после правок копирайтера (Этап 3)
  - `verdict Verdict?` — итоговый вердикт `ValidationRun` (`pass | warn | fail`)
  - `modelProfile String?` — профиль запуска (`base | gemini | claudehub`)
  - `model String?` — модель победившего драфта
  - `winnerAngleId String?` — ID победившего угла из `Draft_Angles`
  - `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`
  - Связи: `pipelineRun PipelineRun?`, `episodes Episode[]`, `validations ValidationRun[]` (будущие `human_final`).

### 1.3. Приоритет `Post` над `PipelineRun` (политика удаления `ON DELETE`)
**Утверждено владельцем:** **`Post` главнее `PipelineRun`**.
- Удаление `PipelineRun` **НЕ удаляет `Post`** (и его `Episode`).
- Удаление `Post` **каскадно удаляет связанный `PipelineRun`** и все его технические таблицы.

**Нативная реализация в PostgreSQL / Prisma:**
```text
Post (главная сущность, создаётся в конце успешного прогона)
  ▲
  │ FK: PipelineRun.postId String? @unique  (ON DELETE CASCADE)
  │
PipelineRun (технический прогон; при старте postId = null; после создания Post → postId = post.id)
  ├── RetrievalBundle   (ON DELETE CASCADE)
  ├── EvalRun           (ON DELETE CASCADE)
  ├── GeneratedPost     (ON DELETE CASCADE)
  ├── ValidationRun     (ON DELETE CASCADE)
  ├── RegenerationRun   (ON DELETE CASCADE)
  ├── PunctuationRun    (ON DELETE CASCADE)
  └── PromptFileUsage   (ON DELETE CASCADE)
```
- **Удаление `PipelineRun`:** `Post` — родитель, поэтому Postgres оставляет `Post` нетронутым.
- **Удаление `Post`:** Postgres каскадно удаляет `PipelineRun` и всю его техническую обвязку.
- **Упавший `PipelineRun`:** имеет `postId = null` и свободно удаляется в Dev UI.

### 1.4. Сквозной поток данных (11 шагов пайплайна → `Post`)

```text
[Старт runPipeline]
  ├─ Создаётся PipelineRun (status="pending", source, modelProfile, createdAt)
  ├─ Прогревается prompt-cache (все активные промпты из БД)
  └─ Фиксируются использованные версии промптов в PromptFileUsage (по pipelineRunId)
        │
        ▼
[1. Bundle (retrieve)]     → RetrievalBundle
[2. Eval (evalKit)]        → EvalRun + costs.eval
[3. Assembled (G1)]        → GeneratedPost (promptDraft)
[4. Cleaned (G2)]          → GeneratedPost.prompt + costs.cleaned (+ stepErrors если ok=false)
[5. Drafts (G3 ×3)]        → 3 драфта (angleId + instruction + model + fallback) + costs.drafts
[6. Judge (G4/G5)]         → DraftJudge (winnerLabel + winnerAngleId + winnerInstruction)
                             + GeneratedPost.body + costs.judge
[7. Validation V4]         → ValidationRun (targetKind="generated") + costs.validation (7 подэтапов)
                             (при сбое → stepErrors + PipelineRun.status="failed", Post НЕ создаётся)
[8. Regeneration]          → RegenerationRun + costs.regeneration
                             (при сбое → stepErrors + PipelineRun.status="failed", Post НЕ создаётся)
[9. Punctuation]           → PunctuationRun + costs.punctuation → finalBody в памяти
                             (при сбое → status="failed" + запись fatal=false в stepErrors, идём дальше)
[10. Title (по finalBody)] → GeneratedPost.title + costs.title
        │
        ▼  ◄── ТОЧКА ФИКСАЦИИ (BeforeLearning)
[11. Final → Создание Post + привязка PipelineRun.postId = post.id]
  ├─ PipelineRun: status="generated", postId=post.id, durationMs, finishedAt
  └─ Post: source, reviewStatus, type, anchorId, topic, title, draft=finalBody,
           verdict, modelProfile, model, winnerAngleId
```

### 1.5. Фиксация угла-победителя (`winnerAngleId` + `winnerInstruction`) в `DraftJudge`
- В таблицу `DraftJudge` добавляются явные колонки:
  - **`winnerAngleId String?`** (индексируемый ID победившего угла — например, `"scene"`, `"facts"`, `"anti-myth"`),
  - **`winnerInstruction String?`** (точный текст инструкции победившего угла на момент прогона, чтобы при последующей правке формулировок углов в БД история не терялась).
- Заполняются в `setDraftJudgeWinner` одновременно с `winnerLabel` (берутся из `winner: Draft`). `winnerAngleId` также дублируется в `Post`.

### 1.6. Контракт переиспользуемого `ValidationRun` (`generated` vs `human_final`)
- В `ValidationRun` добавляется опциональная связь **`postId String?`** (`FK → Post`, `onDelete: Cascade`) и enum **`targetKind ValidationTargetKind @default(generated)`**.
  - Автопрогон пайплайна (`targetKind = "generated"`) связывается с `pipelineRunId` и `generatedPostId`.
  - Будущая проверка правок человека (`targetKind = "human_final"`, Этап 5) связывается с `postId` (при `pipelineRunId = null`, `generatedPostId = null`), полностью изолированно от `PipelineRun`.
- В `GET /api/validation`, `run-from-db.ts` и серверных агрегациях Статистики везде добавляется явный фильтр `targetKind: "generated"` (+ индекс `(pipelineRunId, targetKind)`).

### 1.7. Границы Этапа 0 (временные решения вне скоупа)
- `REGENERATOR_BEST_EXAMPLE_IDS` (`["BEST-0003", "BEST-0022", "BEST-0010"]`) и отсутствие `isHumanFinal` в `spices/best.ts` — временное решение до этапа самообучения.
- Подсчёт `factsUsed`, фильтрация `cooldownUntil` и двухфазный `depletion` — вынесены в Этап 4 (`DepletionAndCron`).

---

## 2. Подпоток B — Честные цены, единый лог ошибок `stepErrors` и защита от «зомби-прогонов»

### 2.1. Единое хранилище ошибок прогона: `PipelineRun.stepErrors` (Json) + строгость падений
**Принятое решение владельца:** вместо рассыпания колонок `error` по `ValidationRun`, `RegenerationRun`, `PunctuationRun` заводим **единое структурированное JSON-поле `PipelineRun.stepErrors`** (при сохранении строкового `PipelineRun.error` как короткой итоговой причины падения для обратной совместимости Dev UI):

```json
[
  {
    "step": "cleaned",
    "message": "cleaner откатился на assembled (ok=false): превышен лимит отклонённых блоков",
    "fatal": false,
    "model": "z-ai/glm-5.3-flash",
    "at": "2026-12-25T02:10:15.120Z"
  },
  {
    "step": "validation",
    "subStep": "ai_tells",
    "message": "ai_tells/B: OpenRouter stream Idle timeout (30s)",
    "fatal": true,
    "model": "deepseek/deepseek-v4.1-flash-1214",
    "at": "2026-12-25T02:12:40.501Z"
  }
]
```
- **Зачем едино в `PipelineRun`:** вкладка «Статистика» (Блок 2: «Карта падений по шагам» и «Последние ошибки») читает **всю картину ошибок одним запросом к `PipelineRun`** без JOIN по 4 таблицам — видны и фатальные падения, и нефатальные деградации (`cleaner ok=false`, `punctuation failed`, `synthesizer degraded=true`).
- **Политика строгости (утверждён Вариант А):**
  - Падение **`Validation`** или **`Regeneration`** → пишем запись с `fatal: true` в `PipelineRun.stepErrors`, переводим `PipelineRun.status = "failed"` + `PipelineRun.error = "[step] ..."`, **`Post` НЕ создаётся** (непроверенный пост не может считаться готовым).
  - Падение **`Punctuation`** → подстраховочный шаг: не выбрасывает уже готовый и проверенный пост, но честно фиксирует `PunctuationRun.status = "failed"` и пишет `{ step: "punctuation", fatal: false, message, model, at }` в `PipelineRun.stepErrors`.
  - Откат `Cleaner` (`ok = false`) и деградация `Synthesizer` (`degraded = true`) также дописываются в `stepErrors` с `fatal: false`.

### 2.2. Честный учёт стоимости (`onCost` во всех шагах) и расширенная структура `PipelineRun.costs`
1. **Токены НЕ храним** — только **деньги (USD)** и **время (`durationMs`)**.
2. **Профиль `Gemini` бесплатный (`$0.00` — норма)** — тарифы для `GEMINI_MODELS` не хардкодим.
3. **Честный `onCost` во ВСЕХ 8 платных шагах:**
   - Подключаем `onCost` во всех LLM-вызовах (`eval`, `cleaner`, `drafts`, `judge`, `validation` — аналитик + 5 чекеров A/B + синтезатор, `regeneration`, `punctuation`, `title`).
   - В сумму шага попадают **все реально потраченные деньги**: успешные вызовы, отбракованные по JSON/guard попытки, обрывы по `finish_reason="length"`, пустые ответы и попытки `primary` до перехода на `fallback`/`fallback2` (строго без двойного сложения!).
   - В `cleaner/types.ts`, `judge/types.ts` и `run-checker.ts` прокидываем фактические `model`, `fallback`, `attempts` (для чекеров — отдельно по слотам A и B).
4. **Структура `PipelineRun.costs` (с детализацией `drafts` и 7 подэтапов `validation`):**
   ```json
   {
     "eval":         { "cost": 0.0012, "model": "deepseek/...", "fallback": false, "attempts": 1, "durationMs": 4200 },
     "cleaned":      { "cost": 0.0045, "model": "z-ai/glm-5.3-flash", "fallback": true, "attempts": 2, "durationMs": 18500 },
     "drafts": {
       "cost": 0.0310, "fallback": false, "attempts": 3, "durationMs": 41200,
       "slots": {
         "1": { "model": "claude-opus-5", "fallback": false, "cost": 0.0110, "durationMs": 38000 },
         "2": { "model": "gpt-6-astra",   "fallback": false, "cost": 0.0095, "durationMs": 35000 },
         "3": { "model": "claude-opus-5", "fallback": false, "cost": 0.0105, "durationMs": 41200 }
       }
     },
     "judge":        { "cost": 0.0061, "model": "kimi-k3.1-pro", "fallback": false, "attempts": 2, "durationMs": 9800 },
     "validation": {
       "cost": 0.0240, "fallback": true, "durationMs": 62000,
       "subSteps": {
         "analyst":      { "cost": 0.0040, "model": "gpt-6-astra", "fallback": false, "attempts": 1, "durationMs": 14000 },
         "groundedness": { "cost": 0.0038, "models": ["gpt-6-astra", "kimi-k3.1-pro"], "fallback": false, "attempts": 2, "durationMs": 18000 },
         "compliance":   { "cost": 0.0032, "models": ["gpt-6-astra", "claude-opus-5"], "fallback": false, "attempts": 2, "durationMs": 16000 },
         "voice_tone":   { "cost": 0.0031, "models": ["gpt-6-astra", "claude-opus-5"], "fallback": true,  "attempts": 3, "durationMs": 22000 },
         "ai_tells":     { "cost": 0.0034, "models": ["kimi-k3.1-pro", "gpt-6-astra"], "fallback": false, "attempts": 2, "durationMs": 17000 },
         "structure":    { "cost": 0.0035, "models": ["kimi-k3.1-pro", "gpt-6-astra"], "fallback": false, "attempts": 2, "durationMs": 19000 },
         "synthesizer":  { "cost": 0.0030, "model": "qwen-3.8-max", "fallback": false, "attempts": 1, "durationMs": 9000 }
       }
     },
     "regeneration": { "cost": 0.0098, "model": "claude-opus-5", "fallback": false, "attempts": 1, "durationMs": 22400 },
     "punctuation":  { "cost": 0.0018, "model": "qwen3-8-flash", "fallback": false, "attempts": 1, "durationMs": 6100 },
     "title":        { "cost": 0.0007, "model": "gpt-6-astra",   "fallback": false, "attempts": 1, "durationMs": 2900 }
   }
   ```
   - Запись в БД — **атомарный JSONB-merge** (`jsonb_set` / `||` вместо read-modify-write).
   - **Обратная совместимость (все 6 мест чтения `costs`):** единый нормализатор (умеющий читать и `number`, и `{ cost, ... }`) обновляется во всех 6 точках:
     1. `src/features/pipeline/lib/pipeline-run.ts` (`normalizeStepCosts`),
     2. `src/features/pipeline-run/config/index.ts` (`sumStepCosts`),
     3. `src/features/pipeline-run/server/run-from-db.ts` (`sumCosts`),
     4. `src/features/pipeline-run/model/from-db.ts` (`normalizeCosts`),
     5. `src/features/pipeline-run/model/store.ts` (`normalizeCosts` для `localStorage`),
     6. `src/features/pipeline-run/api/costs.ts` + `src/app/api/runs/route.ts`.

### 2.3. Общая длительность и защита от «зомби-прогонов»
- В `PipelineRun` добавляются **`durationMs Int?`** и **`finishedAt DateTime?`** (пишутся в `finally` как для `generated`, так и для `failed`).
- **Трёхуровневая защита от зависших прогонов (`pending | retrieved | evaluated`):**
  1. **Проброс `AbortSignal` в `runPipeline`:** в `POST /api/pipeline/run` заменяем `Promise.race` на `AbortController` с таймаутом `RUN_TIMEOUT_MS` → при таймауте `runPipeline` попадает в свой `catch` и фиксирует `status = "failed"`, `error = "[lastStep] Превышен общий таймаут прогона"`, запись в `stepErrors` и `durationMs`.
  2. **Graceful shutdown (`SIGTERM` / `SIGINT`):** трекаем `Set<runId>` активных прогонов; при плановой остановке сервера закрываем их в `failed` с `[lastStep] Прервано перезапуском сервера`.
  3. **Stale Sweep (страховка от OOM / `SIGKILL`):** лёгкий SQL-апдейт (при старте сервера + перед чтением статистики/списка прогонов), закрывающий все `PipelineRun` со статусом `IN ('pending', 'retrieved', 'evaluated')` и `updatedAt < now() - 70m` в `status = 'failed'`, `error = '[timeout] Прогон прерван (таймаут или рестарт процесса)'`.

---

## 3. Подпоток C — Единая БД-система промптов (вынос всех хардкодов + `.md`-бэкап), история версий и `PromptFileUsage`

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

### 3.3. Паттерн указателя (`activeRevisionId`), история уникальных версий (`PromptRevision`), журнал переключений (`PromptSwitchLog`) и `PromptFileUsage`

Используем индустриальный паттерн **Langfuse / Docker tags** — **ни одного дублирования текста, ни одной перенумерации и 100% сохранность истории прогонов**:

1. **`PromptRevision` (неизменяемое хранилище уникальных версий — 1 строка = 1 уникальный текст файла):**
   - `id String @id @default(cuid())`
   - `registry String` (`"generation" | "validation"`)
   - `name String` (имя файла)
   - `version Int` (целочисленный монотонно растущий номер: `1, 2, 3, ...`; **номера никогда не меняются местами и не переиспользуются!**)
   - `text String` (**полный текст** этой версии файла)
   - `contentHash String` (`sha256` от нормализованного `text`)
   - `baseVersion Int?` (от какой **активной** версии была сделана эта правка — например, после отката `8 → 7` новая `v9` хранит `baseVersion = 7`, а не `8`)
   - `diffFromPrev String?` (компактный unified diff относительно `baseVersion` для UI)
   - `changeSource String` (`"seed" | "manual" | "learning"`)
   - `comment String?`
   - `createdAt DateTime @default(now())`
   - `@@unique([registry, name, version])`, `@@unique([registry, name, contentHash])` *(физически гарантирует: в БД невозможно создать две строки с одинаковым текстом одного файла!)*

2. **Активный указатель в рабочей таблице (`PromptGenerationsFiles` / `ValidationFiles`):**
   - Добавляется поле **`activeRevisionId String?`** (`FK → PromptRevision`).
   - `text` и `fileVersion` в рабочей таблице всегда зеркалят активную ревизию (`activeRevisionId`) для мгновенного чтения через `prompt-cache.ts`.

3. **`PromptSwitchLog` (лёгкий журнал переключений указателя — ~100 байт на событие, БЕЗ дублирования текста):**
   - `id String @id @default(cuid())`
   - `registry String`, `name String`
   - `fromRevisionId String?`, `fromVersion Int?`
   - `toRevisionId String`, `toVersion Int`
   - `action String` (`"init" | "update" | "rollback" | "restore"`)
   - `comment String?` (причина правки или отката)
   - `createdAt DateTime @default(now())`
   - Нужен для двух задач: (1) рисовать маркеры «когда откатили `v8 → v7`» на графиках Статистики, (2) давать самообучению память *«версию `v8` уже пробовали и откатили»*.

#### Пошаговый алгоритм обновления, отката и ВСЕ граничные случаи (критический поток)

**Главное правило нумерации:**
Новый номер версии **НИКОГДА не считается как `active.fileVersion + 1`**!
Он **ВСЕГДА считается как `MAX(version) + 1` по всей таблице `PromptRevision` для `(registry, name)`** внутри транзакции под блокировкой строки рабочей таблицы (`SELECT ... FOR UPDATE`).

```text
Исходное состояние файла Regeneration_Prompt:
  PromptRevision: [v1, ..., v7, v8]    → MAX(version) = 8
  Активная строка: activeRevisionId = v8, fileVersion = "8"
        │
        ▼  [СОБЫТИЕ 1: Откат v8 → v7]
  1. Находим в PromptRevision строку (name, version = 7).
  2. v8 НЕ удаляется, номера 7 и 8 НЕ меняются местами, новая копия текста НЕ создаётся!
  3. В транзакции обновляем рабочую таблицу:
       activeRevisionId = v7.id, fileVersion = "7", text = v7.text
  4. Пишем 1 лёгкую строку в PromptSwitchLog:
       { fromVersion: 8, toVersion: 7, action: "rollback", comment: "..." }
  5. Локально / через prompts:export синхронизируем .md-файл в текст v7.
        │
        ▼  [СОБЫТИЕ 2: Позже приходит обновление текста C (сид / админка / обучение)]
  Нормализуем C (\r\n→\n, trim) → считаем hashC = sha256(C).
  Открываем транзакцию + SELECT ... FOR UPDATE на строке файла в рабочей таблице.
  Проверяем 4 граничных случая:

  • Случай A — hashC === active.contentHash (текст не изменился, остался v7):
      → NO-OP. Версия не растёт, ничего в БД не пишем.

  • Случай B — hashC совпал с УЖЕ существующей ревизией в PromptRevision (напр. старая v8 или v5!):
      ├─ Если вызов из сид-скрипта (.md случайно остался на откатаной v8, а БД на v7):
      │    → СТОП с предупреждением! Сид НЕ перезаписывает откат молча и НЕ плодит дубль:
      │      просит либо выполнить `prompts:export` (стянуть v7 в .md), либо явно `--force-restore`.
      └─ Если явный restore (из UI или `--force-restore`):
           → Дубль текста НЕ создаётся; переключаем activeRevisionId → найденная ревизия (напр. v8)
             и пишем в PromptSwitchLog { fromVersion: 7, toVersion: 8, action: "restore" }.

  • Случай C — hashC уникален (реально новый текст C):
      1. Считаем nextVersion = SELECT COALESCE(MAX(version), 0) + 1 FROM PromptRevision
         WHERE registry = ... AND name = ...
         → MAX(version) = 8 (а НЕ активная 7!) → nextVersion = 9! Коллизия с v8 НЕВОЗМОЖНА!
      2. Считаем diffFromPrev от ТЕКУЩЕЙ активной версии (baseVersion = 7 → C), а НЕ от мёртвой v8.
      3. Вставляем в PromptRevision строку (version = 9, text = C, baseVersion = 7, diffFromPrev).
      4. Обновляем рабочую таблицу: activeRevisionId = v9.id, fileVersion = "9", text = C.
      5. Пишем в PromptSwitchLog: { fromVersion: 7, toVersion: 9, action: "update" }.

  • Случай D — Две параллельные правки одновременно (race condition):
      → За счёт `SELECT ... FOR UPDATE` на рабочей строке + `@@unique([registry, name, version])`
        вторая транзакция ждёт завершения первой и гарантированно получает `v10`.
```

4. **`PromptFileUsage` (переделка существующей мёртвой таблицы под привязку `PipelineRun → PromptRevision`):**
   - Переделываем `PromptFileUsage` на:
     - `pipelineRunId String` (`FK → PipelineRun`, `onDelete: Cascade`),
     - `revisionId String?` (`FK → PromptRevision`, `onDelete: SetNull`),
     - `registry String`, `name String`, `version Int`, `createdAt DateTime`.
   - Заполняется одной батч-вставкой (`createMany`) из `prompt-cache.ts` **в начале прогона** (все задействованные файлы обеих таблиц) — значит работает и для **упавших** прогонов, оживляет `AssembledBlock` в `/compare` и даёт мгновенный индексный фильтр в Статистике: *«все прогоны на `VOICE v7`»*.
   - При откате `v8 → v7` старые прогоны на `v8` навсегда сохраняют валидную ссылку на `PromptRevision(v8)`, а новые прогоны после отката ссылаются на `PromptRevision(v7)` (и в Статистике легко разделяются по времени события `PromptSwitchLog`).

---

## 4. Подпоток D — Индексы БД, Backfill, Миграции и Серверный слой агрегации

### 4.1. Индексы БД
- `PipelineRun`: `(source, createdAt)`, `(source, status, createdAt)`, `(status, createdAt)`, `(modelProfile, createdAt)`, `(type, createdAt)`.
- `Post`: `(source, reviewStatus, createdAt)`, `(type, createdAt)`.
- `DraftJudge`: `(winnerAngleId)`.
- `ValidationRun`: `(pipelineRunId, targetKind)`, `(targetKind, type, createdAt)`, `(postId)`.
- `PromptRevision`: `@@unique([registry, name, version])`, `@@unique([registry, name, contentHash])`, `(registry, name, createdAt)`.
- `PromptSwitchLog`: `(registry, name, createdAt)`, `(createdAt)`.
- `PromptFileUsage`: `(pipelineRunId)`, `(registry, name, version)`.
- `Chunk`: `(type, depletion)`, `(type, isHumanFinal)`.

### 4.2. Backfill и совместимость
- **Промпты:** стартовый backfill всех активных файлов (`19 + 8 + 8 вынесенных из кода`) в `PromptRevision` (и их `.md` зеркала в `docs/Info_ForGeneration/`).
- **Старые `PipelineRun`:** не мигрируем и не бэкфиллим в `Post` (это тестовые прогоны) — таблица **`Post` начинает копиться с чистого листа** с новых прогонов. Для старых строк `PipelineRun` в БД: `source` получает `DEFAULT 'dev'`, `modelProfile` остаётся `null`, а старые `costs` (числа) читаются через обратно совместимый нормализатор во всех 6 точках.
- **Чтение финала в Dev UI и `/compare` (`run-from-db.ts`, `from-db.ts`):** для новых прогонов (с `Post`) финал читается напрямую из `Post.title` / `Post.draft`; для старых прогонов без `Post` остаётся текущий fallback на реконструкцию через `applyPunctuationEdits`.
- **CLI-входы:** `src/features/pipeline/index.ts` (`main()`) и `src/features/pipeline/scripts/run-batch.ts` принимают/пробрасывают `source` и `modelProfile`.

### 4.3. Протокол миграций БД
- По [DB_MIGRATIONS.md](../../../DB_MIGRATIONS.md) `prisma migrate dev` и `prisma db push` виснут на пулере Supabase `:6543`.
- Все миграции Этапа 0 выполняются **строго по ручному протоколу**: `prisma validate` → локальный `prisma migrate diff` → `prisma/migrations/<ts>_<name>/migration.sql` → применение одной `pg`-транзакцией с таймаутами → запись checksum в `_prisma_migrations` → `prisma generate`.

### 4.4. Серверный слой агрегации (фундамент для «Статистики»)
- Тяжёлые поля (`RetrievalBundle.context`, `GeneratedPost.promptDraft/prompt`, `DraftJudge.drafts`, `ValidationRun.analysis/checks` целиком) **никогда не отправляются** в общие списки/дашборды.
- Агрегации (суммы `costs` по шагам и 7 подэтапам валидации, доля `fallback`, статусы, группировка ошибок из `PipelineRun.stepErrors`, вердикты, скоры чекеров, win-rate `DraftJudge.winnerAngleId`, запас чанков `Chunk`) считаются на сервере (уход от `LIMIT 100` в `GET /api/runs`) с фильтрами `from`/`to`, `source`, `pillar`, `modelProfile`.

---

## 5. Полная карта таблиц БД, связей и живые примеры записей

### 5.1. Диаграмма связей (ER-схема контура Этапа 0)

```mermaid
erDiagram
    Post ||--o| PipelineRun : "postId (ON DELETE CASCADE)"
    Post ||--o{ ValidationRun : "postId (human_final, Этап 5)"
    Post ||--o{ Episode : "postId (Этап 3)"

    PipelineRun ||--o| RetrievalBundle : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| EvalRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o| GeneratedPost : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ ValidationRun : "pipelineRunId (generated, CASCADE)"
    PipelineRun ||--o{ RegenerationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ PunctuationRun : "pipelineRunId (CASCADE)"
    PipelineRun ||--o{ PromptFileUsage : "pipelineRunId (CASCADE)"

    GeneratedPost ||--o| DraftJudge : "generatedPostId (CASCADE)"
    GeneratedPost ||--o| ValidationRun : "generatedPostId (CASCADE)"

    PromptRevision ||--o{ PromptGenerationsFiles : "activeRevisionId (SET NULL)"
    PromptRevision ||--o{ ValidationFiles : "activeRevisionId (SET NULL)"
    PromptRevision ||--o{ PromptSwitchLog : "from/toRevisionId"
    PromptRevision ||--o{ PromptFileUsage : "revisionId (SET NULL)"
```

> **Ключевая идея связей:**
> - **Левый контур (`Post → PipelineRun → артефакты`):** `Post` стоит **над** `PipelineRun`. Удаление технического `PipelineRun` не трогает `Post`, а удаление `Post` каскадно сносит `PipelineRun` и все технические таблицы шагов.
> - **Правый контур (`PromptRevision ← PromptGenerationsFiles / ValidationFiles / PromptSwitchLog / PromptFileUsage`):** `PromptRevision` хранит уникальные тексты промптов (0 дублей). Рабочие таблицы держат только указатель `activeRevisionId`, `PromptSwitchLog` пишет события переключений/откатов, а `PromptFileUsage` связывает каждый `PipelineRun` (включая `failed`) с точными `revisionId`.

---

### 5.2. Точная структура таблиц и полей БД (что меняется в Этапе 0)

#### Контур постов и прогонов

| Таблица | Поля (ключевые и новые) | Изменения в Этапе 0 | Ключи и `ON DELETE` |
|---|---|---|---|
| **`Post`** *(главная таблица готового поста)* | `id`, `source` (`RunSource`), `reviewStatus` (`PostReviewStatus`), `type` (`PostType`), `anchorId`, `topic`, `title`, `draft` *(итог после Punctuation)*, `finalTitle?`, `final?`, `verdict?`, `modelProfile?`, `model?`, `winnerAngleId?`, `createdAt`, `updatedAt` | **Удалены legacy:** `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen`. **Добавлены:** `source`, `reviewStatus`, `anchorId`, `title`, `finalTitle`, `modelProfile`, `winnerAngleId`, `updatedAt`. | `PK(id)`. Родитель для `PipelineRun`, `Episode`, `ValidationRun(human_final)`. |
| **`PipelineRun`** *(корень технического прогона)* | `id`, `postId?`, `source` (`RunSource`), `modelProfile?`, `type`, `anchorId?`, `topic?`, `format?`, `status` (`RunStatus`), `error?`, `stepErrors?` (`Json`), `costs?` (`Json`), `durationMs?`, `finishedAt?`, `createdAt`, `updatedAt` | **Добавлены:** `postId`, `source`, `modelProfile`, `stepErrors`, `durationMs`, `finishedAt`. `costs` расширен объектами `{ cost, model, fallback, attempts, durationMs, subSteps/slots }`. | `PK(id)`, `UNIQUE(postId)`, `FK(postId → Post.id) ON DELETE CASCADE`. |
| **`DraftJudge`** *(сравнение 3 драфтов, G4/G5)* | `id`, `generatedPostId`, `promptFileVersion`, `drafts` (`Json`), `winnerLabel`, **`winnerAngleId?`**, **`winnerInstruction?`**, `createdAt` | **Добавлены:** `winnerAngleId`, `winnerInstruction`. | `PK(id)`, `FK(generatedPostId → GeneratedPost.id) ON DELETE CASCADE`, `INDEX(winnerAngleId)`. |
| **`ValidationRun`** *(переиспользуемая валидация V4)* | `id`, `generatedPostId?`, `pipelineRunId?`, **`postId?`**, `targetKind` (`ValidationTargetKind`), `inputText`, `inputHash`, `type`, `analysis`, `checks`, `summary?`, `verdict?`, `createdAt`, `updatedAt` | `targetKind` переведён в enum `ValidationTargetKind` (`generated \| human_final`). **Добавлено:** `postId` под будущий `human_final`. | `PK(id)`, `FK(pipelineRunId → PipelineRun.id) CASCADE`, `FK(postId → Post.id) CASCADE`, `INDEX(pipelineRunId, targetKind)`. |

#### Контур промптов и версионирования (4 таблицы)

| Таблица | Поля | Роль в системе | Ключи и ограничения |
|---|---|---|---|
| **`PromptGenerationsFiles`** и **`ValidationFiles`** *(рабочие таблицы)* | `id`, `name`, `text`, `fileVersion`, `order?`, **`activeRevisionId?`**, `createdAt`, `updatedAt` | Быстрый кэш **актуальных** текстов для `prompt-cache.ts` во время прогона (~35 строк суммарно с учётом 8 вынесенных из `.ts`). | `PK(id)`, `UNIQUE(name)`, `FK(activeRevisionId → PromptRevision.id) ON DELETE SET NULL`. |
| **`PromptRevision`** *(новая — банк уникальных версий)* | `id`, `registry` (`"generation" \| "validation"`), `name`, `version` (`Int`), `text` *(полный текст)*, `contentHash` (`sha256`), `baseVersion?` (`Int`), `diffFromPrev?`, `changeSource` (`"seed" \| "manual" \| "learning"`), `comment?`, `createdAt` | Неизменяемая история **уникальных** текстов промптов (1 строка = 1 версия, **0 дублей**). Номер всегда `MAX(version) + 1`. | `PK(id)`, `UNIQUE(registry, name, version)`, `UNIQUE(registry, name, contentHash)`. |
| **`PromptSwitchLog`** *(новая — журнал переключений)* | `id`, `registry`, `name`, `fromRevisionId?`, `fromVersion?` (`Int`), `toRevisionId`, `toVersion` (`Int`), `action` (`"init" \| "update" \| "rollback" \| "restore"`), `comment?`, `createdAt` | Лёгкий аудит-лог переключений указателя `activeRevisionId` (~100 байт/запись, без копии текста). Маркеры на графиках и память об откатах для самообучения. | `PK(id)`, `FK(fromRevisionId → PromptRevision.id) SET NULL`, `FK(toRevisionId → PromptRevision.id) RESTRICT`. |
| **`PromptFileUsage`** *(переделанная — связь прогона с промптами)* | `id`, **`pipelineRunId`**, **`revisionId?`**, **`registry`**, `name`, `version` (`Int`), `createdAt` | Фиксирует **в начале прогона** все реально задействованные версии промптов для каждого `PipelineRun` (в т.ч. `failed`). | `PK(id)`, `FK(pipelineRunId → PipelineRun.id) CASCADE`, `FK(revisionId → PromptRevision.id) SET NULL`, `INDEX(pipelineRunId)`, `INDEX(registry, name, version)`. |

---

### 5.3. Живой пример №1 в БД — сценарий промптов `v7 → v8 → откат на v7 → новая правка v9`

Ниже показано состояние всех 4 таблиц после того, как файл `Regeneration_Prompt`:
1. прошёл стартовый сид (`v7`),
2. получил правку (`v8`), на которой прогнали `run_102`,
3. был откатан назад на `v7` (`rollback`), после чего прогнали `run_103`,
4. получил новую правку (`v9`) поверх `v7`, на которой прогнали `run_104`.

#### Таблица `PromptGenerationsFiles` (рабочая — всегда 1 активная строка на файл)
| name | fileVersion | activeRevisionId | text *(укорочено)* |
|---|---|---|---|
| `Regeneration_Prompt` | `"9"` | `rev_009` | `"Ты редактор v9 (убрали штампы, оставили ритм v7)..."` |
| `Body_Role_Prompt` | `"1"` | `rev_001` | `"Ты — автор Telegram-постов. Пишешь как живой человек..."` |
| `Draft_Angles` | `"1"` | `rev_002` | `"[{\"id\":\"facts\",\"pillars\":[\"PROOF\",\"METHOD\"],...}]"` |

#### Таблица `PromptRevision` (уникальные версии — 0 дублей текста, `v8` не удалена!)
| id | registry | name | version | baseVersion | contentHash | changeSource | text *(укорочено)* | createdAt |
|---|---|---|---|---|---|---|---|---|
| `rev_007` | `generation` | `Regeneration_Prompt` | `7` | `null` | `a1b2c3...` | `seed` | `"Ты редактор v7..."` | 25.12 10:00 |
| `rev_008` | `generation` | `Regeneration_Prompt` | `8` | `7` | `d4e5f6...` | `manual` | `"Ты редактор v8 (слишком жёсткая правка)..."` | 27.12 14:00 |
| `rev_009` | `generation` | `Regeneration_Prompt` | `9` | **`7`** | `9988aa...` | `seed` | `"Ты редактор v9 (убрали штампы, оставили ритм v7)..."` | 29.12 11:00 |

> **Смотри на `rev_009`:** после отката `8 → 7` новая правка взяла `MAX(version) + 1 = 9` (не сломала `v8`), а `baseVersion = 7` (и `diffFromPrev` посчитан именно от активной `v7 → v9`, а не от неудачной `v8`!).

#### Таблица `PromptSwitchLog` (хронология всех переключений указателя)
| id | name | fromVersion | toVersion | fromRevisionId | toRevisionId | action | comment | createdAt |
|---|---|---|---|---|---|---|---|---|
| `sw_1` | `Regeneration_Prompt` | `null` | `7` | `null` | `rev_007` | `init` | `"Первичный backfill"` | 25.12 10:00 |
| `sw_2` | `Regeneration_Prompt` | `7` | `8` | `rev_007` | `rev_008` | `update` | `"Ужесточили борьбу с клише"` | 27.12 14:00 |
| `sw_3` | `Regeneration_Prompt` | **`8`** | **`7`** | `rev_008` | `rev_007` | **`rollback`** | `"Просел voice_tone, перегибает"` | 28.12 09:30 |
| `sw_4` | `Regeneration_Prompt` | `7` | `9` | `rev_007` | `rev_009` | `update` | `"Мягкий фикс штампов поверх v7"` | 29.12 11:00 |

#### Таблица `PromptFileUsage` (какой прогон на какой ревизии реально работал)
| pipelineRunId | registry | name | version | revisionId | Что это даёт |
|---|---|---|---|---|---|
| `run_101` | `generation` | `Regeneration_Prompt` | `7` | `rev_007` | Прогон до эксперимента (25.12) |
| `run_102` | `generation` | `Regeneration_Prompt` | **`8`** | **`rev_008`** | **Ссылка на `v8` не сломалась после отката!** Видно, почему 27.12 просело качество. |
| `run_103` | `generation` | `Regeneration_Prompt` | `7` | `rev_007` | Прогон после отката `sw_3` (28.12 — на графике отделяется по `createdAt > sw_3.createdAt`) |
| `run_104` | `generation` | `Regeneration_Prompt` | `9` | `rev_009` | Прогон на новой `v9` (29.12) |

---

### 5.4. Живой пример №2 в БД — успешный `cron`-прогон + упавший `dev`-прогон

#### Таблица `Post` (создаётся ТОЛЬКО для успешного `run_201`; у упавшего `run_202` поста нет)
| id | source | reviewStatus | type | anchorId | title | draft | final | verdict | modelProfile | winnerAngleId |
|---|---|---|---|---|---|---|---|---|---|---|
| `post_901` | `cron` | `pending_review` | `proof` | `CASE_0022` | `"Как сайт приносит 85 тыс. без суеты"` | `"Итоговый текст после Punctuation..."` | `null` | `pass` | `claudehub` | `scene` |

#### Таблица `PipelineRun`
| id | postId | source | modelProfile | status | durationMs | error | stepErrors *(Json)* | costs *(Json, укорочено)* |
|---|---|---|---|---|---|---|---|---|
| `run_201` | **`post_901`** | `cron` | `claudehub` | `generated` | `184200` | `null` | `[{"step":"punctuation","fatal":false,"message":"timeout 30s","model":"qwen3-8-flash","at":"..."}]` | `{"eval":{"cost":0.001,"fallback":false,...},"validation":{"cost":0.024,"subSteps":{...}},...}` |
| `run_202` | **`null`** | `dev` | `base` | **`failed`** | `91400` | `"[validation] ai_tells/B: Idle timeout"` | `[{"step":"validation","subStep":"ai_tells","fatal":true,"message":"ai_tells/B: Idle timeout","model":"deepseek/...","at":"..."}]` | `{"eval":{"cost":0.001,...},"cleaned":{"cost":0.004,...},"drafts":{"cost":0.021,...},"judge":{"cost":0.003,...},"validation":{"cost":0.011,...}}` |

> **Что видно прямо из этих 2 строк:**
> 1. Упавший `run_202` имеет `source = "dev"` → в Статистике боевых (`cron`) прогонов он **не портит** Success Rate % и цену крона, но в Dev-фильтре видны его сгоревшие `$0.040` (честная цена) и точный подэтап падения `validation / ai_tells`.
> 2. У `run_201` упала только `punctuation` → пост не выброшен (`Post` создан с `reviewStatus = "pending_review"`), но нефатальный сбой `punctuation` виден в `stepErrors`.
> 3. Если удалить `run_201` → `post_901` **остаётся целым**. Если удалить `post_901` → `run_201` и все его дочерние таблицы удаляются каскадом.

#### Таблица `DraftJudge` (для `run_201`)
| id | generatedPostId | winnerLabel | winnerAngleId | winnerInstruction |
|---|---|---|---|---|
| `dj_501` | `gp_301` | `"2"` | **`scene`** | `"Начни с живого эпизода или конкретной детали из якоря..."` |

#### Таблица `ValidationRun` (переиспользуемая таблица: автопрогон сейчас + `human_final` на Этапе 5)
| id | pipelineRunId | generatedPostId | postId | targetKind | verdict | Когда создаётся |
|---|---|---|---|---|---|---|
| `val_701` | `run_201` | `gp_301` | `null` | **`generated`** | `pass` | Сейчас, в шаге №7 `runPipeline` (читают Dev UI, `/compare` и Статистика автопостов) |
| `val_799` | `null` | `null` | **`post_901`** | **`human_final`** | `pass` | Будущее (Этап 5), после правок `post_901.final` копирайтером (не мешает `run_201`!) |

---

### 5.5. Матрица: кто пишет и кто читает каждую таблицу в системе

| Таблица | Кто пишет | Кто читает сейчас (Dev + Этап 0) | Как участвует в будущих этапах (Этапы 2–5) |
|---|---|---|---|
| **`Post`** | `runPipeline` (шаг 11, финал) | `/compare`, `run-from-db.ts` (читает готовый `title` + `draft` без реконструкции) | **Этап 2:** реестр постов; **Этап 3:** рабочее место копирайтера (`finalTitle`, `final`, `choiceRank`); **Этап 5:** источник `humanDiff` и `BEST`. |
| **`PipelineRun`** | `runPipeline` (старт, шаги, финал/catch, Stale Sweep) | Dev Dashboard, `/compare`, `GET /api/pipeline/run` | **Этап 2:** главный источник FinOps (`costs`, `modelProfile`, `durationMs`), надёжности (`status`, `stepErrors`) и фильтра `source`. |
| **`DraftJudge`** | `Generation` (G4/G5) | Dev Dashboard, `/compare` | **Этап 2:** win-rate углов по индексу `winnerAngleId`; **Этап 5:** обучение весов углов и `preferences` судьи. |
| **`ValidationRun`** | `Validation` (шаг 7) | Dev Dashboard, `/compare`, `GET /api/validation` (фильтр `targetKind="generated"`) | **Этап 2:** скоры 5 чекеров и топ проблем; **Этап 5:** повторная валидация `human_final` по `postId` и отбор в `BEST`. |
| **`PromptGenerationsFiles` / `ValidationFiles`** | Единый промпт-сервис (сид, откат, админка) | `prompt-cache.ts` (быстрое чтение в рантайме) | **Этап 5:** обновление активного указателя при утверждении `Prompt Proposal` или 1-клик откате. |
| **`PromptRevision`** | Единый промпт-сервис (только при уникальном `contentHash`) | CLI `prompts:export`, откат, просмотр истории | **Этап 2:** сопоставление качества с текстом промпта; **Этап 5:** UI истории версий, diff и 1-клик откат. |
| **`PromptSwitchLog`** | Единый промпт-сервис (`init / update / rollback / restore`) | Аудит переключений | **Этап 2:** маркеры обновлений/откатов промптов на графиках; **Этап 5:** память об откатанных версиях. |
| **`PromptFileUsage`** | `runPipeline` (в начале прогона из `prompt-cache.ts`) | `/compare` (`AssembledBlock`), `run-from-db.ts` | **Этап 2:** группировка качества/цены/падений по версиям любого промпта (`WHERE name=... AND version=...`). |

---

## 6. Статус решений по Этапу 0

### Утверждено
- Итоговый текст пайплайна пишется в очищенную таблицу **`Post`** (legacy-поля `tactFlags`, `fixHint`, `styleVersion`, `metrics`, `promptVersion`, `chosen` удалены).
- **`Post` главнее `PipelineRun`:** `PipelineRun.postId @unique` (`onDelete: Cascade`) — удаление `PipelineRun` оставляет `Post` живым, удаление `Post` каскадно удаляет `PipelineRun`.
- Единые enum-контракты во всех таблицах: **`RunSource`** (`dev | cron | calibration` — одинаковое поле `source` в `PipelineRun` и `Post`), **`PostReviewStatus`**, **`ValidationTargetKind`** (`generated | human_final`, плюс `ValidationRun.postId` под будущий `human_final`).
- **Единый лог ошибок `PipelineRun.stepErrors` (Json)** + строгий Вариант А: падение `Validation` / `Regeneration` роняет `PipelineRun` в `failed` (без создания `Post`), падение `Punctuation` не выбрасывает пост, но пишет `fatal: false` в `stepErrors`.
- **Токены не храним** — только USD и `durationMs`; профиль **`Gemini` бесплатный (`$0`)**.
- **Честные цены (`onCost` во всех 8 LLM-шагах)** с учётом сгоревших попыток и `fallback` + детализация 7 подэтапов `validation` + атомарный JSONB-merge + обратная совместимость во всех 6 точках кода.
- **Защита от «зомби-прогонов»:** `AbortSignal` + `SIGTERM`/`SIGINT` + `Stale Sweep`.
- **Вынос ВСЕХ 8 захардкоженных промптов из `.ts` в БД** (включая чистку «Романа Пузата» в `title-assemble.ts`) + **обязательное дублирование в `.md` в проекте** (бэкап в Git + CLI-экспорт `prompts:export`).
- **Умный сид-скрипт** (`trim` + `\n` + `sha256`, без ложных инкрементов `--only`, валидация маркеров и `Draft_Angles`).
- **Паттерн указателя (как Langfuse / Docker) для версий промптов:**
  - `PromptRevision` хранит только уникальные тексты (`@@unique([registry, name, contentHash])`, 1 строка = 1 версия, **0 дублей текста**);
  - при откате `v8 → v7` `v8` не удаляется и номера не меняются — просто переключается указатель `activeRevisionId` в рабочей таблице + пишется лёгкое событие в `PromptSwitchLog`;
  - номер следующей новой версии всегда считается как **`MAX(version) + 1` по `PromptRevision`** под `FOR UPDATE` (после отката `8 → 7` новая правка гарантированно получает `v9`, а `diffFromPrev` считается от активной `v7`);
  - сид-скрипт защищён от случайного наката старого откатаного `.md` поверх отката;
  - таблица **`PromptFileUsage`** переделана под привязку `pipelineRunId → revisionId`.
- **Старые тестовые `PipelineRun` не бэкфиллим в `Post`:** таблица `Post` начинается с чистого листа.
- **`DraftJudge`** хранит `winnerAngleId` и `winnerInstruction`.

### Открытые вопросы
Открытых архитектурных вопросов по Этапу 0 нет — план готов к разбивке на задачи реализации и миграцию БД.
