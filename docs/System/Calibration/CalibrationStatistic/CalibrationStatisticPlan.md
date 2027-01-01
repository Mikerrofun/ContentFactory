# CalibrationStatisticPlan — План реализации для агента

> **Область задачи:**
> 1. UI-исправление отображения `agreedByBothPct === null` в графике чекеров (`CheckersPairedChart`).
> 2. Обновление моделей `claudehub` (`+claude-sonnet-5-5` в `drafts`; замена `qwen3-8-flash` → `deepseek-v4.1-flash-1214`, `qwen-3.8-max` остаётся).
> 3. Новая сетка температур `DRAFT_SLOTS` (`[0.7, 0.85, 1.0]`) и ротация треугольника `model × temperature × angle` в G3 (`base.drafts` остаётся на `deepseek/deepseek-v4.1-flash-1214`).
> 4. Параллельный Round-Robin `DraftJudge` ×3 (`step = 1, 2, 3`) с кэшем уникальных пар и строгими инвариантами участий/побед + условный `step = 4` (тай-брейк на троих при цикле `1 : 1 : 1`) и новый дистиллированный промпт `Judge_Tiebreaker_Prompt` в основном сторе промптов.
> 5. Расширение статистики роллапов и Studio UI на 3 попарных шага `DraftJudge` и редкий `step = 4`.
>
> **Вне области (сознательно НЕ делаем):**
> - префильтры / векторные сводки перед `DraftJudge`;
> - смену модели `DraftJudge` (остаётся на текущем `case: "generation"`: `mistralai/mistral-5-nano` в `base`, `kimi-k3.1-pro` в `claudehub`, чтобы генераторы не судили сами себя);
> - правки и сужение промптов чекеров валидации;
> - диагностическое логирование сырых выходов Слотов A/B валидации;
> - запуск комплексного Golden Set (отложен до накопления статистики крона).

---

## 1. Контекст проекта (изучить перед началом работы)

### Конфигурация моделей и промптов
- `src/config/model-profiles.ts` — единый реестр профилей (`base`, `gemini`, `claudehub`), определений моделей `CLAUDEHUB_MODELS_DEF`, цепочек `CLAUDEHUB_CASES` (включая `drafts.slots`, `cleaner`, `title`, `synthesizer`, `punctuation`), и резолвера `resolveProfileRoute`.
- `src/features/prompts/config/prompt-files.config.ts` — список `GENERATION_ENTRIES` / `GENERATION_PROMPT_FILES`, через который промпты попадают в `PromptRevision`, `prompt-cache`, `promptSnapshot`, `promptConfigHash` и сидер.
- `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` — скрипт сида в `PromptGenerationsFiles` (читает `GENERATION_PROMPT_FILES`, поддерживает `--only=...`).
- `src/shared/lib/prompt-cache.ts` — run-scoped кэш (`warmupPromptCache`, `getGenerationFile`, `PromptSnapshot`, `computePromptConfigHash`). Показывает, почему условный промпт нужно класть в основной стор (таблица грузится одним `findMany`).
- `src/features/generation/lib/prompt-file-usage.ts` — `collectUsedPromptFiles()` для события `assembled` (опирается на `SECTION_SOURCES`; не менять).

### Генерация (G3: `multi`) и Судья (G4/G5: `judge`)
- `src/features/generation/Generation/config/generation.config.ts` — `DRAFT_SLOTS`, `DRAFT_ANGLES_FILE`, `JUDGE_BASE_PROMPT_FILE`, `JUDGE_RULES_FILE`, `JUDGE_MAX_TOKENS`.
- `src/features/generation/Generation/steps/multi/index.ts` — `seededRandom`, `pickAngles`, `generateDrafts` (параллельный вызов слотов `DRAFT_SLOTS` с температурой и углом).
- `src/features/generation/Generation/steps/multi/types.ts` — контракт `ChatTempFn` (`slotLabel?: Draft["label"]`), `GenerateDraftsFn`.
- `src/features/generation/Generation/index.ts` — оркестратор `runGeneration`: вызывает `doDrafts`, передаёт `slotLabel` в `chatWithFallback` (`slotStats` по ключу `slotLabel`), вызывает `doJudge` без `case` (дефолт `"generation"` в `src/shared/lib/llm/llm.ts`), пишет `JudgeEvent` и стоимость `judge`.
- `src/features/generation/Generation/steps/judge/types.ts` — `JudgeStepRecord`, `JudgeStepInput`, `JudgeResult`, `JudgeDeps`.
- `src/features/generation/Generation/steps/judge/draft-judge.ts` — `createDraftJudge`, `saveJudgeStep`, `setDraftJudgeWinner`.
- `src/features/generation/Generation/steps/judge/step.ts` — `runJudgeStep`, `parseVerdict`, `resolveWinner`, `buildMessages`.
- `src/features/generation/Generation/steps/judge/index.ts` — `judgeDrafts` (сейчас последовательные 2 шага `1v2 → winner vs 3`).
- `docs/Info_ForGeneration/generation/judge/Judge_Base_Prompt.md` — исходник для дистилляции `Judge_Tiebreaker_Prompt.md` (не переиспользовать напрямую для 3 текстов).
- `docs/Info_ForGeneration/generation/judge/Generation_Judge_Rules.md` — общие правила оценки (переиспользуются без изменений и в шагах 1–3, и в шаге 4).

### БД, контракты событий и отображение прогона
- `prisma/schema.prisma` — модель `DraftJudge` и `DraftJudgeStep` (поля `step`, `leftLabel`, `rightLabel`, `winnerLabel`, `justification`; отсутствует `thirdLabel`).
- `src/features/pipeline/events.ts` — контракт `JudgeEvent` (отправляет `steps: JudgeStepRecord[]`).
- `src/features/pipeline-run/model/types.ts` — `JudgeStepView`, `JudgeData`.
- `src/features/pipeline-run/server/run-from-db.ts` — чтение `draftJudge.steps` из БД и текстовый дамп шагов (раздел `--- JUDGE (G4/G5) ---`).
- `src/features/pipeline-run/model/from-db.ts` — маппинг `draftJudge.steps` в UI-модель прогона и `/compare`.
- `src/features/pipeline-run/ui/blocks/JudgeBlock.tsx` — карточка судьи в ленте прогона (сейчас отрисовывает только 2 стороны: `leftLabel` vs `rightLabel`).

### Статистика и Studio UI
- `src/features/studio/ui/stats/charts/CheckersPairedChart.tsx` — парная диаграмма чекеров (строка `agreedVal: c.agreedByBothPct ?? 0` маскирует `null` под `0%`).
- `src/features/statistics/config/statistics.config.ts` — `ROLLUP_SCHEMA_VERSION` (сейчас `4`; нужно поднять, чтобы `sync.ts` автоматически пересобрал роллапы).
- `src/features/statistics/types/statistics.types.ts` — `RawRollupRunInput.draftJudge`, `QualityRollupBucket` (`draftAngles`, `draftTemperatures`), выходные DTO для UI.
- `src/features/statistics/server/sync.ts` — загрузка `draftJudge` (сейчас не выбирает `steps` и не сохраняет `model` каждого черновика в `drafts`!).
- `src/features/statistics/lib/rollup-builder.ts` — `buildDailyRollups` и `resolveWinningDraftMeta` (сейчас агрегирует только финального победителя).
- `src/features/statistics/lib/rollup-merger.ts` — слияние `draftAngles`, `draftTemperatures` и формирование ответа для UI.
- `src/features/studio/ui/stats/sections/QualitySection.tsx` — блок `Победы драфтов (DraftJudge): температура и инструкции`.

---

## 2. Неопределённости и проверки до правок

1. **Точные параметры новых моделей на прокси ClaudeHub:** slug, `maxOutputTokens` и тарифы (`inputPricePerMTok` / `outputPricePerMTok`) для **`claude-sonnet-5-5`** и **`deepseek-v4.1-flash-1214`** на `https://api.claudehub.fun/v1` из кода/БД не подтверждаются. Перед фиксацией `CLAUDEHUB_MODELS_DEF` необходимо проверить их по доступным моделям/тарифам прокси (smoke-запросом).
2. **Развязка `Draft.label` и `slotLabel` при ротации в `claudehub`:** `resolveProfileRoute(profileId, "drafts", slotLabel)` привязан к статическим ключам `"1" | "2" | "3"`, а `Generation/index.ts` индексирует `slotStats` по `slotLabel`. Нужно явно сохранить прозрачность того, какой ключ используется для роутинга модели, а какой для метки драфта (подробно — §3.4).
3. **Учёт стоимости Шага 4 внутри `PipelineRun.costs.judge`:** сейчас `costs.judge` — плоский `StepCostEntry` (без подслотов). Стоимость `step = 4` суммируется в общие `cost`/`goodCost`/`attempts`/`fallback` шага `judge`; если понадобится отдельная цена именно тай-брейка в роллапах, её нужно либо считать отдельно в `JudgeResult`, либо не дробить `StepCostEntry` (рекомендуется сохранить плоский `StepCostEntry` без ломки контракта `costs`, а в статистике фиксировать `tiebreakerCount` / `cycleRate`).

---

## 3. Архитектура и пошаговые flow

### 3.1. UI-фикс графика согласия чекеров
- **Вход:** `checkers: ReadonlyArray<CheckerQualityItem>` в `CheckersPairedChart.tsx`.
- **Изменение поведения:**
  - Расчёт `agreedByBothPct` на бэкенде (`rollup-merger.ts`: `issuesTotal > 0 ? safePct(...) : null`) **не меняется**.
  - На фронте убрать неявное сведение `null → 0` при отрисовке бара согласия:
    - если `agreedByBothPct === null` (`issuesTotal === 0`, как у `compliance` на чистых текстах) — синий бар согласия не рисуется как `0%` / не вводит в заблуждение; вместо него отображать явную пометку / состояние «нет находок · единогласно чисто» (и корректную подпись в тултипе и подписи оси/легенды).
    - если `agreedByBothPct === 0` (`issuesTotal > 0`, реальное расхождение по находкам) — рисуется нулевое значение, как и раньше.

### 3.2. Конфигурация моделей (`src/config/model-profiles.ts`)
- **`CLAUDEHUB_MODEL_IDS` и `CLAUDEHUB_MODELS_DEF`:**
  - Добавить `claude-sonnet-5-5` (с проверенными `maxOutputTokens` и `pricing`).
  - Добавить `deepseek-v4.1-flash-1214` (с проверенными `maxOutputTokens` и `pricing`).
  - `qwen-3.8-max` **остаётся**.
  - `qwen3-8-flash` можно оставить в словаре определений (если используется где-то вне цепочек или для совместимости логов), но убрать из рабочих цепочек `CLAUDEHUB_CASES`.
- **`CLAUDEHUB_CASES`:**
  - `drafts`: 3 разные модели в слотах — `claude-opus-5`, `gpt-6-astra`, `claude-sonnet-5-5` (вместо `2×Opus + 1×Astra`). Порядок fallback в каждом слоте — две оставшиеся модели из этой тройки.
  - Замена `qwen3-8-flash` → `deepseek-v4.1-flash-1214`:
    - `cleaner`: primary `deepseek-v4.1-flash-1214`, затем `qwen-3.8-max`, `gpt-6-astra`.
    - `title`: `gpt-6-astra`, `deepseek-v4.1-flash-1214`, `claude-opus-5`.
    - `synthesizer`: `qwen-3.8-max`, `deepseek-v4.1-flash-1214`, `gpt-6-astra`.
    - `punctuation`: primary `deepseek-v4.1-flash-1214`, затем `qwen-3.8-max`, `gpt-6-astra`.
- **`BASE_CASES`:** не менять. `base.drafts` остаётся на `deepseek/deepseek-v4.1-flash-1214` (без `slots`). `generation` не трогать — `DraftJudge` остаётся на `case: "generation"` в обоих профилях.

### 3.3. Конфигурация генерации и новый промпт в основном сторе
- **`src/features/generation/Generation/config/generation.config.ts`:**
  - Изменить `DRAFT_SLOTS` температуры с `[0.75, 0.9, 1.05]` на **`[0.7, 0.85, 1.0]`**.
  - Добавить константу `JUDGE_TIEBREAKER_PROMPT_FILE = "Judge_Tiebreaker_Prompt"`.
- **Новый файл промпта `docs/Info_ForGeneration/generation/judge/Judge_Tiebreaker_Prompt.md`:**
  - Компактный дистиллят `Judge_Base_Prompt.md`, адаптированный строго под выбор **1 из 3** (без упоминаний «двух драфтов» и «один vs другой»).
  - Содержание:
    1. **Роль:** судья финального тай-брейка при цикле `1 : 1 : 1` — нужно сравнить все 3 черновика и выбрать ровно одного победителя без ничьей.
    2. **Границы:** как в `Judge_Base_Prompt` (не проверять факты/бандл, заголовок и соответствие типу поста; не быть валидатором).
    3. **Анти-bias блок:** порядок блоков `<draft label="...">` случаен (не давать бонус первому или последнему), цифра `label` не отражает порядок качества, длина и плотность фактов не дают автоматического преимущества.
    4. **Протокол `justification`:** решающие правила (номер и название) → краткий разбор каждого из трёх с конкретными местами/цитатами → короткий итоговый вывод. (Отдельный обязательный блок «почему проиграли двое других» не требуется; поле `ranking` не вводить.)
    5. **Строгий JSON-контракт:** сначала `justification`, последним ключом `winner` (строго одна цифра: `"1"`, `"2"` или `"3"`, соответствующая `label` победителя).
  - Правила **`Generation_Judge_Rules`** не дублировать — они передаются в `user` теми же, что и на шагах 1–3.
- **Регистрация и сид:**
  - Добавить `{ name: "Judge_Tiebreaker_Prompt", path: "docs/Info_ForGeneration/generation/judge/Judge_Tiebreaker_Prompt.md" }` в `GENERATION_ENTRIES` (`src/features/prompts/config/prompt-files.config.ts`).
  - Выполнить сид через существующий `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts --only=Judge_Tiebreaker_Prompt`.
  - В `prompt-cache.ts`, `PromptRevision`, `promptSnapshot`, `promptConfigHash` и `prompts:export` промпт попадёт автоматически (без изменений в `prompt-cache.ts` и `collectUsedPromptFiles()`).

### 3.4. Ротация треугольника `model × temperature × angle` (G3)
- **Вход:** `cleanPrompt`, `chatTemp`, `pillar`, `seed` (обычно `generatedPostId`), `anglesPool`.
- **Flow внутри `generateDrafts` (`src/features/generation/Generation/steps/multi/index.ts`):**
  1. Выбрать 3 разных угла с приоритетом текущего `pillar` через `pickAngles` (логика отбора по пиллару сохраняется).
  2. С использованием того же детерминированного `seededRandom(seed)`:
     - перемешать массив температур `[0.7, 0.85, 1.0]`;
     - перемешать выбранные 3 угла;
     - перемешать соответствие к модельным слотам (`"1"`, `"2"`, `"3"`), передаваемым в `chatTemp(..., temperature, modelSlotLabel)` — **или** использовать сдвиг латинского квадрата на основе `seed` так, чтобы на серии прогонов каждая модель равномерно встречала все 3 температуры и все 3 угла.
  3. **Важный инвариант:**
     - Внутри одного прогона все 3 температуры (`0.7`, `0.85`, `1.0`) и все 3 угла уникальны.
     - В `claudehub` внутри одного прогона все 3 модельных слота (`Opus`, `Astra`, `Sonnet 5.5`) уникальны.
     - `Draft.label` остаётся уникальным `"1" | "2" | "3"` (метки для судьи и `DraftJudge`), а фактически вызванная модель записывается в `Draft.model` из ответа `chatTemp` — `DraftJudge.drafts` продолжает хранить `{ label, model, temperature, angleId, instruction, pillars, text, fallback }`.
     - В `Generation/index.ts` ключ `slotStats` должен оставаться однозначным 1-к-1 для 3 вызовов (если `modelSlotLabel` перемешан, все 3 ключа `"1"`, `"2"`, `"3"` по-прежнему встречаются ровно по 1 разу).
  4. **Поведение `base`:** те же ротации температур и углов работают без изменений; `chatWithFallback` на всех 3 слотах вызывает `deepseek/deepseek-v4.1-flash-1214`.

### 3.5. Схема БД (Prisma)
- В `prisma/schema.prisma` в модели `DraftJudgeStep` добавить nullable-колонку **`thirdLabel String?`**.
- Создать миграцию Prisma и перегенерировать клиент (`prisma generate`).
- Существующие строки (исторические шаги 1–2) и новые попарные шаги 1–3 оставляют `thirdLabel = null`.
- На редком шаге 4 (`tie-breaker`) записываются все три метки (`leftLabel`, `rightLabel`, `thirdLabel`) **в том порядке, в котором драфты были показаны модели** (для контроля position bias на тай-брейке).

### 3.6. Параллельный Round-Robin `DraftJudge` ×3 и условный `step = 4`
- **Типы (`src/features/generation/Generation/steps/judge/types.ts`):**
  - В `JudgeStepRecord` добавить опциональное `thirdLabel?: string | null`.
  - Добавить контракт входа для тай-брейка (`JudgeTiebreakerInput`: `tiebreakerPrompt`, `rules`, `drafts: [Draft, Draft, Draft]` в перемешанном порядке, `preferences?`).
  - В `JudgeDeps` добавить опциональный загрузчик `loadTiebreakerPrompt?: () => Promise<string>`.
- **Хранение (`src/features/generation/Generation/steps/judge/draft-judge.ts`):**
  - `saveJudgeStep` пробрасывает `thirdLabel: step.thirdLabel ?? null` в `DraftJudgeStep.create`.
- **Построение сетки пар (с кэшем прошлых сражений и инвариантами):**
  - Из меток трёх входных драфтов сформировать ровно 3 уникальные неупорядоченные пары: `(a, b)`, `(a, c)`, `(b, c)`.
  - Использовать:
    - `seenPairs: Set<string>` с каноническим ключом `[x, y].sort().join("|")` (исключает дубли и зеркальные пары вроде `2 vs 1` после `1 vs 2`);
    - мини-кэш участий `appearances` (инициализируется нулями для всех 3 меток; на каждую пару инкремент обеих сторон).
  - Перед запуском LLM-вызовов выполнить **жёсткие проверки (fail-fast)**:
    - нет самоматчей (`left !== right`);
    - ровно 3 уникальные пары (`pairs.length === 3 && seenPairs.size === 3`);
    - каждый драфт участвует **строго 2 раза** (значения `appearances` равны `2, 2, 2`).
  - Внутри каждой пары случайно (50/50) перемешать `left` и `right`. Порядок самих 3 пар также случайно перемешать и пронумеровать `step = 1, 2, 3`.
- **Параллельный запуск шагов 1–3 (`src/features/generation/Generation/steps/judge/index.ts`):**
  - Загрузить параллельно `rules + version`, `Judge_Base_Prompt` (при срабатывании тай-брейка лениво загрузить `Judge_Tiebreaker_Prompt` из кэша — чтение из памяти через `getGenerationFile`).
  - Создать запись `DraftJudge` через `createDraftJudge`.
  - Запустить все 3 попарных `runJudgeStep(stepNumber, ...)` **параллельно через `Promise.all`**.
  - Каждый шаг строго валидирует `winnerLabel ∈ {left.label, right.label}` через существующий `resolveWinner` с ретраями `RETRY_DEFAULTS.validateAttempts`.
  - **Сохранить все 3 шага в БД** (`saveStep` для `step = 1, 2, 3`, отсортировано по `step` для детерминированного порядка).
  - *(Обработка сбоя: если любой из 3 вызовов упал после ретраев — `Promise.all` отклоняется и шаг `judge` завершается ошибкой, как и ранее.)*
- **Подсчёт побед (мини-кэш `wins`) и ветвление:**
  - Инициализировать `wins` нулями для трёх меток; пройти по 3 результатам и сделать `wins[s.winnerLabel] += 1`.
  - Жёсткий assert: сумма значений `wins === 3`.
  - Проверить отсортированные значения `wins`:
    - **`[2, 1, 0]`** → однозначный победитель (метка с `wins === 2`). **`step = 4` НЕ вызывается и в БД НЕ записывается** (итого ровно 3 строки `DraftJudgeStep`).
    - **`[1, 1, 1]`** → цикл Кондорсе → запускается **Шаг 4 (на свежую голову)**.
    - Иное распределение → fail-fast ошибка инварианта.
- **Вызов Шага 4 (`src/features/generation/Generation/steps/judge/step.ts`):**
  - Вынести/добавить `runJudgeTiebreakerStep(input, chat)` (переиспользуя `extractJsonObject`, `RETRY_DEFAULTS.validateAttempts` и паттерн ретрая с передачей `lastError` из `runJudgeStep`).
  - Перемешать 3 драфта (Fisher-Yates), зафиксировать порядок показа как `leftLabel = shown[0].label`, `rightLabel = shown[1].label`, `thirdLabel = shown[2].label`.
  - `system`: `Judge_Tiebreaker_Prompt`; `user`: `rules` + 3 блока `<draft label="...">` + инструкция строгого JSON `{"justification":"...","winner":"<одна цифра>"}`.
  - **Обоснования (`justification`) из шагов 1–3 НЕ передавать.**
  - Строгая проверка `resolveWinner3(value, validLabels)` — ровно одна цифра, входящая в 3 метки драфтов.
  - Сохранить 4-й строкой в БД (`step = 4`, `leftLabel`, `rightLabel`, `thirdLabel`, `winnerLabel`, `justification`).
- **Завершение `judgeDrafts`:**
  - Вызвать `setDraftJudgeWinner` с финальным `winner.label`, `winnerAngleId`, `winnerInstruction`.
  - Просуммировать `cost`, `goodCost`, `attempts`, `fallback` по **всем фактически выполненным шагам** (3 или 4); `model` взять из последнего выполненного шага.

### 3.7. Отображение и сериализация прогона (`pipeline-run`)
- `src/features/pipeline-run/model/types.ts` — в `JudgeStepView` добавить опциональное `thirdLabel?: string | null`.
- `src/features/pipeline-run/server/run-from-db.ts` и `src/features/pipeline-run/model/from-db.ts`:
  - Пробрасывать `thirdLabel` для каждого шага и сортировать `steps` по возрастанию `step`.
  - В текстовом дампе (`run-from-db.ts`) форматировать попарные шаги как `Шаг N: A vs B → победил W`, а `step = 4` (при наличии `thirdLabel`) как `Шаг 4 (тай-брейк): A vs B vs C → победил W`.
- `src/features/pipeline-run/ui/blocks/JudgeBlock.tsx`:
  - Отрисовывать все шаги из `data.steps` (поддержка 3 попарных и опционального 4-го; обновить устаревший комментарий про 2 сравнения).
  - Показать компактный итоговый счёт побед по попарным шагам (`step <= 3`, например `draft 1: 2 · draft 2: 1 · draft 3: 0`).
  - Если у шага задан `thirdLabel` (или `step === 4`), отрисовывать **3 стороны** (`leftLabel`, `rightLabel`, `thirdLabel`) и отдельный бейдж «тай-брейк ×3».

### 3.8. Расширение статистики третьего этапа `DraftJudge` (`statistics` + Studio UI)
- **`src/features/statistics/config/statistics.config.ts`:**
  - Поднять `ROLLUP_SCHEMA_VERSION` (`4 → 5`), чтобы `sync.ts` автоматически пересчитал существующие дневные роллапы без ручных скриптов.
- **`src/features/statistics/server/sync.ts`:**
  - В выборку `draftJudge` добавить:
    - `model` в маппинг элементов `drafts` (тексты черновиков по-прежнему отбрасывать!);
    - `steps` (`orderBy: { step: "asc" }`, поля `step`, `leftLabel`, `rightLabel`, `thirdLabel`, `winnerLabel` — без тяжёлого `justification`, но при необходимости `length` текстов считать прямо в `sync.ts` до отбрасывания `text` для метрики length bias).
- **`src/features/statistics/types/statistics.types.ts`:**
  - Расширить `RawRollupRunInput["draftJudge"]`, `QualityRollupBucket` и выходные DTO `DraftJudge`-секции аддитивными полями (сохраняя обратную совместимость со старыми полями `draftAngles` и `draftTemperatures`):
    - **Попарные матчи (`step IN 1..3`):** `matchWins` / `matchTotal` по углам, температурам и моделям (для исторических 2-шаговых прогонов тоже корректно суммируется по `steps`!).
    - **Матрица head-to-head по углам:** пары `angleA` vs `angleB` (`wins`, `matches`).
    - **Пересечения:** `model × temperature` и `model × angle` (`wins`, `matches`).
    - **Контроль bias судьи (на попарных шагах):** `leftWins` / `rightWins` (position bias); опционально `longerWins` / `shorterWins` (length bias, если в `sync.ts` проброшен `textLen`).
    - **Тай-брейк (`step = 4`):** `tiebreakerCount` (число прогонов с циклом `1:1:1`), `totalJudges` (для расчёта `cycleRatePct`), и победы в тай-брейках по углу / температуре / модели.
- **`src/features/statistics/lib/rollup-builder.ts` и `rollup-merger.ts`:**
  - В `buildDailyRollups`: сохранить текущий подсчёт финальных побед (`draftAngles`, `draftTemperatures`) и добавить обход `draftJudge.steps`:
    - шаги `1..3` (пары без `thirdLabel`) → попарные счётчики, head-to-head, пересечения, position/length bias;
    - шаг `4` (наличие `thirdLabel` или `step === 4`) → `tiebreakerCount` и победитель тай-брейка.
  - В `rollup-merger.ts`: аддитивно слить новые счётчики между дневными бакетами и вычислить производные проценты (`winRatePct`, `cycleRatePct`, `leftWinPct`, `longerWinPct`).
- **`src/features/studio/ui/stats/sections/QualitySection.tsx`:**
  - Не ломая существующие карточки побед по температуре и инструкциям, добавить компактную сводку 3-го этапа:
    - доля циклов / тай-брейков (`tiebreakerCount` / `cycleRatePct`);
    - попарные винрейты по углам, температурам и моделям;
    - head-to-head таблица углов и индикаторы `left/right` (и `length bias`, если проброшен).

---

## 4. Организация кода и комментарии

- **Разделение конфига, типов и логики:**
  - Конфигурация живёт только в `model-profiles.ts`, `generation.config.ts`, `prompt-files.config.ts`, `statistics.config.ts` — без хардкода моделей, температур и имён промпт-файлов внутри функций.
  - Типы и интерфейсы размещать в существующих `types`-файлах соответствующих слоёв (`steps/judge/types.ts`, `pipeline-run/model/types.ts`, `statistics/types/statistics.types.ts`) без создания лишних файлов-обёрток.
  - Соблюдать границы FSD: генерация (`features/generation`) не импортирует UI/статистику; `statistics` читает БД в `server/sync.ts`, а `rollup-builder.ts` и `rollup-merger.ts` остаются чистыми функциями без Prisma.
  - Не добавлять новых абстракций там, где достаточно расширить существующие модули (`steps/judge/{index,step,draft-judge,types}.ts`, `steps/multi/index.ts`, `JudgeBlock.tsx`).
- **Комментарии:**
  - Комментировать только неочевидные инварианты и решения (зачем канонический ключ `seenPairs` и assert `2, 2, 2`; почему Шаг 4 не получает `justification` из шагов 1–3; почему `agreedByBothPct === null` нельзя сводить к `0%`; почему `thirdLabel` пишется только при `step = 4` и хранит порядок показа).
  - Не писать комментарии, дублирующие очевидные действия кода.

---

## 5. Минимальный план тестирования (в конце реализации)

Расширять **существующие** тестовые файлы без создания новой тестовой инфраструктуры:

1. **`src/features/generation/Generation/__tests__/judge.test.ts`:**
   - **Основной сценарий (без цикла):** 3 попарных шага вызываются параллельно (нет дублей/зеркальных пар, каждый драфт ровно по 2 раза), счёт `[2, 1, 0]` → `saveStep` вызван ровно **3 раза**, `loadTiebreakerPrompt` и `step = 4` **НЕ вызывались**, выбран драфт с 2 победами, `cost`/`attempts` просуммированы по 3 шагам.
   - **Граничный сценарий (цикл `1 : 1 : 1`):** `step 1–3` дают цикл `1 > 2 > 3 > 1` → вызывается `step = 4` с `Judge_Tiebreaker_Prompt` и 3 драфтами (без прошлых `justification`), `saveStep` вызван **4 раза**, у 4-го шага заполнены все 3 метки (`leftLabel`, `rightLabel`, `thirdLabel`), финальный победитель и цена включают `step = 4`.
   - **Невалидный ответ тай-брейка:** метка вне набора `1/2/3` или мусор → ретрай с ошибкой до валидного ответа.
2. **Тест ротации `generateDrafts` (рядом в `src/features/generation/Generation/__tests__/`):**
   - Для разных `seed` возвращаются все 3 уникальные температуры `[0.7, 0.85, 1.0]` и 3 уникальных угла без повторов; разные `seed` дают разные комбинации; `Draft.label` всегда `1/2/3`.
3. **`src/features/pipeline-run/__tests__/from-db.test.ts`:**
   - Маппинг 3 попарных шагов и опционального `step = 4` с `thirdLabel` (включая текстовый дамп `run-from-db.ts`).
4. **`src/features/statistics/__tests__/rollup-builder-merger.test.ts`:**
   - `buildDailyRollups` + слияние: корректно считаются `matchWins`/`matchTotal`, head-to-head по углам, `leftWins`/`rightWins`, `tiebreakerCount` (1 прогон `[2,1,0]` + 1 прогон с `step = 4` → `cycleRatePct = 50`), обратная совместимость со старыми полями `draftAngles`/`draftTemperatures`.
5. **Финальная проверка сборки/типов:** прогнать затронутые `npm run test:generation`, `npm run test:pipeline-run`, `npm run test:statistics` и `npm run typecheck`.
