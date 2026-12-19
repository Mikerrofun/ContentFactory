---

**Дата:** 19.12.2026
**Статус:** РЕАЛИЗОВАНО (19.12.2026; пересид `Regeneration_Prompt` в БД и живые прогоны отложены до ревью владельца по §3/§7)
**Теги:** #plan #regeneration #pipeline #migration

---

# План реализации этапа перегенерации (`Regeneration`)

Задача — реализовать **полностью отдельный этап пайплайна** — новую FSD-фичу `src/features/regeneration/` со своей таблицей БД `RegenerationRun`, которая запускается в `runPipeline` после этапа валидации за **1 проход**, бережно устраняет найденные замечания, считает кодовый diff и сохраняет результат в `RegenerationRun`.

---

## 1. Контекст проекта (изучить до начала работы)

Перед началом работы изучи только перечисленные модули — в них находятся контракты, хелперы и ограничения проекта, на которые опирается задача:

| Файл / модуль | Что смотреть и зачем |
|---|---|
| `prisma/schema.prisma` | Модели `PipelineRun` (строки 223–244), `ValidationRun` (строки 414–444: поля `editorText`, `editorDiff`, `decision` под удаление), `PromptGenerationsFiles` (строки 303–313), `Chunk` (строки 32–90, `type: best`). |
| `docs/DB_MIGRATIONS.md` и `scripts/apply-migration.mjs` | **Обязательно до миграции:** Prisma CLI (`migrate dev` / `db push`) зависает через пулер `:6543`. Миграция выполняется строго вручную по §3 (`migrate diff` → транзакция через `pg` → запись в `_prisma_migrations` → `prisma generate`). В `scripts/apply-migration.mjs` (строки 60–65) захардкожена проверка старой колонки `ValidationRun.progress` — при проверке своей миграции сверяй таблицу `RegenerationRun` и удаление `editorText`/`editorDiff`/`decision` в `information_schema`. |
| `src/features/pipeline/index.ts`, `events.ts`, `types.ts`, `lib/pipeline-run.ts` | Оркестратор `runPipeline` (точка встройки после `doValidation`), `RunStep`, `CostStep`, allow-list `COST_STEPS`, контракт `PipelineEvent` и `PipelineOutput`. |
| `src/features/validation/Validation/steps/synthesizer/{types,input,validate,fallback,index}.ts` | Контракты `PreparedSynthesizerIssue`, `SynthesizedIssue`, `ValidationSummary` — сюда нужно пробросить `agreedByBoth` кодом (техдолг на стыке валидации и перегенерации). |
| `src/features/validation/Validation/steps/checkers/dedup.ts` и `types.ts` | Где и как выставляется `CheckerIssue.agreedByBoth`. |
| `src/features/validation/Validation/steps/checkers/compliance/input.ts` | Готовый загрузчик `loadGuardrails()` из `PromptGenerationsFiles` (переиспользовать, не дублировать запрос). |
| `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` | Сид-список `FILES` таблицы `PromptGenerationsFiles` (сюда добавляется `Regeneration_Prompt`; `assemble` и `collectUsedPromptFiles` берут только `SECTION_SOURCES`, поэтому добавление новой строки на G1 не влияет). |
| `src/features/validation/Validation/steps/analyst/metrics.ts` | Готовые хелперы `numberParagraphs` (`[P1]..[Pn]`) и `splitParagraphs`. |
| `src/shared/lib/prompt-sections.ts` | Готовая функция `splitAnchorFromBundle(bundleBody)` → `{ anchorPrefix, editableBundle }` для извлечения якоря. |
| `src/features/generation/Generation/steps/cleaner/guard.ts` | Референс нормализации числовых токенов (`stripNoisyDigitSources`, `numberTokens`) для `Number-Lock` гварда. |
| `src/features/validation/scripts/describe-best.ts` и `src/scripts/chunking/best/config.ts` | Паттерн чтения `BEST`-чанков из `prisma.chunk.findMany({ where: { type: "best", ... } })` и снятия мета-шапки через `BODY_MARKER_RE`. |
| `src/scripts/chunking/lib/markers/regex-markers.ts` | Готовый детерминированный детектор маркеров (`buildMarkerRules`, `detectMarkers`) для бесплатного подсчёта дельты `antiCount`. |
| `src/config/model-registry.ts` и `src/shared/lib/llm/llm.ts` | `ModelCase`, `MODEL_REGISTRY`, `chatWithFallback`, `GEMINI_PROFILE_CASES`, `GEMINI_MIN_MAX_TOKENS`, `GEMINI_STREAM_TTFT_MS`. |
| `src/app/api/validation/route.ts` и `src/features/pipeline-run/{config/index.ts,model/types.ts,model/store.ts,model/from-db.ts,server/run-from-db.ts,api/sse.ts,ui/RunCard.tsx,ui/StepBlock.tsx,ui/blocks/FinalBlock.tsx}` | Паттерн GET-эндпоинта, SSE-событий, `StepBlock` (уже включает цену и `CopyButton`), встройка нового шага в `STEP_ORDER`, `RunCard`, `store.ts` и чтение прогона из БД для `/compare` (`run-from-db.ts` / `from-db.ts`). |

---

## 2. Предварительные изменения (БД, синтезатор, модели)

### 2.1. Миграция БД: чистка `ValidationRun` + новая таблица `RegenerationRun`
1. В `prisma/schema.prisma`:
   - из модели `ValidationRun` **удалить** 3 поля, не относящиеся к валидации: `editorText`, `editorDiff`, `decision` (в коде `src/` ссылок на них нет);
   - на модель `PipelineRun` добавить обратную связь `regenerations RegenerationRun[]`;
   - создать новую модель **`RegenerationRun`** строго со следующим набором полей (без лишних FK и служебных полей):
     - `id String @id @default(cuid())`
     - `pipelineRunId String?` (FK → `PipelineRun`, `onDelete: Cascade`)
     - `type PostType`
     - `status String` (`"done" | "skipped" | "failed"`)
     - `mode String?` (`"surgical" | "deep"`)
     - `usedFullBundle Boolean @default(false)`
     - `oldText String` (исходный текст до перегенерации)
     - `regeneratedText String?` (итоговый чистый текст после перегенерации; `null` при `skipped`/`failed`)
     - `diff Json?` (кодовый diff `oldText → regeneratedText` + сводные счётчики)
     - `inputIssues Json` (снапшот замечаний из `ValidationRun.summary.issues[]` с `agreedByBoth`)
     - `bestExampleIds Json?` (массив ID `BEST`-эталонов, поданных в прогон)
     - `model String?` (фактическая сработавшая модель)
     - `promptVersion String?` (`fileVersion` промпта из `PromptGenerationsFiles`)
     - `cost Float?` (стоимость шага в USD)
     - `createdAt DateTime @default(now())`
     - `updatedAt DateTime @updatedAt`
     - Индексы: `@@index([type, createdAt])`, `@@index([pipelineRunId])`, `@@index([createdAt])`.
2. Применить миграцию строго по ручному протоколу `docs/DB_MIGRATIONS.md` §3 (`prisma format` → `prisma validate` → `prisma migrate diff` в `prisma/migrations/<YYYYMMDDHHMMSS>_add_regeneration_run/migration.sql` → проверка SQL глазами → транзакция через `pg` с таймаутами + запись в `_prisma_migrations` → проверка `information_schema` → `npx prisma generate`).
3. **`enum RunStatus` в `PipelineRun` НЕ менять:** статус `PipelineRun` остаётся `"generated"` после `G7` (как и для этапа валидации), чтобы не сломать `from-db.ts` и `/compare`. Статус самой перегенерации хранится в `RegenerationRun.status`.

### 2.2. Проброс `agreedByBoth` через `synthesizer` (100% кодом)
Промпт `Validation_Synthesizer_Prompt.md` не менять — поле вычисляется детерминированно:
1. В `steps/synthesizer/types.ts` добавить `agreedByBoth?: boolean` в `PreparedSynthesizerIssue` и `agreedByBoth: boolean` в `SynthesizedIssue`.
2. В `steps/synthesizer/input.ts` (`prepareSynthesizerInput`) переносить `agreedByBoth: Boolean(issue.agreedByBoth)` из `CheckerIssue` (в JSON-вход LLM-синтезатора это поле добавлять не обязательно).
3. Для каждого итогового `SynthesizedIssue` вычислять `agreedByBoth`: `true`, если среди `sourceIds` хотя бы один исходный пункт имел `agreedByBoth === true` **ИЛИ** если в `checkers` объединены `>= 2` разных чекера; иначе `false`.
4. Применить правило в трёх точках: `steps/synthesizer/validate.ts` (`validateSynthesizerAnswer`), `steps/synthesizer/fallback.ts` (`buildFallbackSummary`) и fast-path `N === 1` в `steps/synthesizer/index.ts`.

### 2.3. Регистрация кейса модели `"regenerator"` и профиля Gemini
1. В `src/config/model-registry.ts`: добавить `"regenerator"` в `ModelCase` и запись `regenerator: { primary: DEEPSEEK_1214, fallback: DEEPSEEK, fallback2: GLM }` в `MODEL_REGISTRY`.
2. В `src/shared/lib/llm/llm.ts`: добавить `"regenerator"` в `GEMINI_PROFILE_CASES`. Существующая логика ветки `gemini` автоматически использует primary **`gemini-helium`** (первый в `GEMINI_PROFILE_MODELS`) и **`reasoningEffort: "high"`** (как у `analyst`/`synthesizer`, без усложнения `llm.ts`), с `GEMINI_MIN_MAX_TOKENS` и `GEMINI_STREAM_TTFT_MS`.

---

## 3. Промпт перегенератора (`PromptGenerationsFiles`, без автосида)

1. Создать исходный файл промпта **`docs/Info_ForGeneration/Regeneration_Prompt.md`**.
2. Добавить запись `{ name: "Regeneration_Prompt", path: "docs/Info_ForGeneration/Regeneration_Prompt.md" }` в массив `FILES` внутри `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` (хранится в основной таблице `PromptGenerationsFiles`, **не** в `ValidationFiles`).
3. **Важно: сразу после создания файла пересид БД НЕ запускать.** Прогон `seed-prompt-files.ts --only=Regeneration_Prompt` выполнит разработчик/владелец отдельно после ручного ревью текста промпта.
4. **Обязательное содержание промпта `Regeneration_Prompt.md`** (один полноценный, обстоятельный системный промпт — не урезанный, полностью объясняющий механику и тонкости работы):
   - **Роль и задача:** выпускающий редактор канала Романа Пузата (аудитория 40–65). Задача — сделать уже готовый пост чуть лучше на основе отчёта валидации и общей связности, **не переписывая текст с нуля**.
   - **Жёсткие инварианты:** не менять главную мысль, сюжет, угол подачи и проверенные факты/цифры.
   - **Главный принцип правки:** не придумывать «суперкрасивые» формулировки и метафоры взамен проблемных мест — **проблемный фрагмент упрощать или вырезать и аккуратно подправлять/сшивать соседние фразы и абзацы**, чтобы текст естественно читался без вырезанного куска.
   - **Формат входящих замечаний и порядок обхода:** объяснить агенту, что текст пронумерован `[P1]..[Pn]`, а список замечаний от финального синтезатора идёт **сверху вниз по порядку абзацев текста** (`P1 → Pn`), и каждое замечание несёт реальные поля: `paragraph`, `quote`, `checkers`, `severity` (`high | medium | low`), `agreedByBoth` (`true | false`), `reason`.
   - **Подробное объяснение и обоснование `agreedByBoth` и `severity` (критически важный раздел промпта):**
     - объяснить устройство валидации: каждый чекер прогоняет пост **двумя независимыми моделями в ансамбле**, плюс по одному фрагменту могут совпасть сразу несколько разных чекеров;
     - **`agreedByBoth: true`** означает, что дефект независимо подтвердили **обе модели** (или `>= 2` разных чекера) — это максимально надёжный и релевантный сигнал с высокой ценой пропуска, такие правки имеют высший приоритет и подлежат обязательному исправлению;
     - **`severity: "high"` и `"medium"`** (в т.ч. при `agreedByBoth: false`, особенно от `groundedness` и `compliance`) — серьёзные нарушения, подлежат обязательному исправлению;
     - **`severity: "low"` при `agreedByBoth: false`** — мягкий одиночный сигнал (нашла только 1 из 2 моделей): внимательно проверь место в контексте всего абзаца; если реально портит смысл, логику или ритм — аккуратно поправь; если это живая авторская подача — оставь как есть.
   - **Иерархия приоритетов при пересечении правок:** достоверность фактов (`groundedness`) → красные линии (`compliance`) → логика и связность (`structure`) → естественность без ИИ-маркеров (`ai_tells`) → тон (`voice_tone`).
   - **Анти-ИИ предохранитель (компактный блок ~8–12 правил):** при правке запрещено вносить новые ИИ-клише — контрасты «не X, а Y», механические лестницы связок («Сначала… Затем… В итоге…»), ложную агентность («алгоритм решает / контент выстраивает»), морализаторскую концовку-пересказ, чат-хвосты и канцеляризмы.
   - **Правила работы с контекстом:**
     - `BEST`-эталоны даны исключительно как ориентир живого тона и ритма — факты, истории и фразы из них брать запрещено;
     - когда подан **полный бандл** (в режиме `deep` или при замечаниях `groundedness`) — опираться на него как на источник истины, не выдумывая цифр и деталей сверх бандла;
     - когда подан **только якорь** (единственный случай: режим `surgical` и 0 замечаний `groundedness`) — якорь задаёт основу структуры, а остальные факты в посте взяты из других чанков бандла по якорю, **их менять и удалять запрещено**.
   - **Формат вывода (строго XML, без JSON и без markdown-фенсов):** вернуть готовый текст целиком внутри одного тега `<regenerated_post>...</regenerated_post>` — **чистый текст поста**, без префиксов `[P1]..[Pn]`, без заголовка, без планов, пояснений и markdown-обёрток.

---

## 4. Архитектура и flow новой фичи `src/features/regeneration/`

Перегенерация строится как самостоятельная FSD-фича (зеркало `src/features/validation/` и `src/features/generation/`):
- `src/features/regeneration/index.ts` — публичный экспорт `runRegeneration` и типов;
- `src/features/regeneration/config/regeneration.config.ts` — константы (имя промпта `Regeneration_Prompt`, `GUARDRAILS_FILE`, `REGENERATOR_BEST_EXAMPLE_IDS`, `REGENERATOR_MAX_TOKENS`, `REGENERATOR_STEP_TIMEOUT_MS`, температуры режимов, пороги `deep` и коридора длины);
- `src/features/regeneration/types/regeneration.types.ts` — контракты `RunRegenerationInput`, `RunRegenerationOutput`, `RegenerationDeps`, `RegenerationMode`, `RegenerationDiff`, `BestExample`;
- `src/features/regeneration/lib/persist-regeneration.ts` — запись/обновление `RegenerationRun` в БД;
- `src/features/regeneration/lib/loaders.ts` — загрузчики из БД (`loadRegenerationPrompt` из `PromptGenerationsFiles`, переиспользование `loadGuardrails`, загрузка 3 `BEST`-эталонов из `prisma.chunk`);
- `src/features/regeneration/steps/` — чистая логика: `input.ts` (подготовка входа, выбор режима, условный бандл/якорь), `prompt.ts` (сборка сообщений), `parse.ts` (парсинг XML `<regenerated_post>`), `guard.ts` (Pre-Flight Guards), `diff.ts` (кодовый diff).

### 4.1. Вход, триггер и 1 проход
На вход `runRegeneration(input, deps)` приходят: `pipelineRunId`, `pillar`, `topic`, `format`, `oldText` (пост после G7), `verdict` (итоговый вердикт валидации), `summary` (`ValidationSummary` от синтезатора, где в `issues[]` уже проброшен `agreedByBoth`), опциональный `bundleContext` и опциональные `markerRules`.
- **Строго 1 проход перегенерации** (без циклов и без повторной валидации R2).
- Если `!summary || summary.issues.length === 0`: LLM не вызывается; создаётся запись `RegenerationRun` со `status: "skipped"`, `regeneratedText: null`, `diff: null`, `cost: 0`.
- Если `summary.issues.length > 0` (включая посты, где только `low`-замечания): запускается перегенерация.

### 4.2. Подготовка входа, режим и правило передачи бандла (`steps/input.ts`)
1. **Замечания без искусственной переклассификации:** берём `summary.issues[]` **как есть, в порядке сверху вниз по абзацам текста (`P1 → Pn`)**, сохраняя реальные поля `paragraph`, `quote`, `checkers`, `severity`, `agreedByBoth`, `reason`. Никаких новых ярлыков `MUST/OPTIONAL` не вводим — вес правки модель понимает из `severity` + `agreedByBoth` и системного промпта.
2. **Загрузка 3 `BEST`-эталонов из БД (`lib/loaders.ts`, с DI в `deps`):**
   - запрос `prisma.chunk.findMany({ where: { type: "best", id: { in: [...REGENERATOR_BEST_EXAMPLE_IDS] } }, select: { id: true, text: true, pillar: true } })`, где `REGENERATOR_BEST_EXAMPLE_IDS = ["BEST-0003", "BEST-0022", "BEST-0010"]`;
   - снятие мета-шапки каждого текста через существующий `BODY_MARKER_RE` (`src/scripts/chunking/best/config.ts`), сохранение порядка из конфига;
   - фактически загруженные ID сохраняются в `RegenerationRun.bestExampleIds`.
3. **Выбор режима редактуры (`mode: "surgical" | "deep"`):**
   - вычисляем `hasGroundednessIssues = summary.issues.some((i) => i.checkers.includes("groundedness"))`;
   - **`"deep"`**, если `verdict === "fail"`, ИЛИ количество серьёзных замечаний (`high` / `medium` / `agreedByBoth === true`) `>= REGENERATOR_DEEP_ISSUES_THRESHOLD` (например, `5`), ИЛИ есть `structure` с `severity === "medium"`, ИЛИ `ai_tells` с `severity === "high"`. В режиме `deep` у текста сильные/системные проблемы: сохраняя главную мысль, угол и все факты, редактор может существенно перестраивать переходы, связки и проблемные блоки по тексту;
   - **`"surgical"`** — во всех остальных случаях: редактор правит проблемные абзацы и **может затрагивать ближайшие соседние абзацы целиком** ради органичной сшивки стыков, не переписывая остальные чистые части поста.
4. **Правило передачи бандла (`needsFullBundle = hasGroundednessIssues || mode === "deep"`):**
   - **Полный `bundleContext` передаётся почти всегда** — и в режиме **`deep`** (обязательно, даже если у `groundedness` 0 замечаний, так как прав на перестройку текста много и модель должна на 100% видеть исходную фактуру), и при **любых замечаниях `groundedness`** в `surgical`.
   - **Только якорь** (`splitAnchorFromBundle(bundleContext).anchorPrefix` с явной пометкой про сохранность фактов доноров) передаётся **исключительно в одном случае:** режим `surgical` **И** 0 замечаний `groundedness`.
   - Если `bundleContext` не передан (локальный тест на `SLOP`) — блок фактуры/якоря опускается без ошибки.

### 4.3. Сборка сообщений (`steps/prompt.ts`)
- **`system`:** `Regeneration_Prompt` (из `PromptGenerationsFiles`) + полный `GUARDRAILS` (переиспользование `loadGuardrails`).
- **`user`:**
  1. Метаданные (`Пиллар`, `Тема`, `Формат`) + короткий динамический блок режима (`surgical` или `deep`).
  2. Блок **«Примеры живости речи (только для ориентира стиля, факты и сюжет отсюда не брать)»** — 3 `BEST` из БД.
  3. Условный блок фактуры: **«Полный бандл»** (при `deep` или `groundedness`) либо **«Якорь поста (основа структуры; факты из других чанков бандла в посте не трогать)»** (при `surgical` без `groundedness`).
  4. **«Исходный пост»** — пронумерованный через `numberParagraphs(oldText)` (`[P1]..[Pn]`).
  5. **«Замечания валидации (сверху вниз по абзацам)»** — исходный список `summary.issues[]` с `paragraph`, `quote`, `checkers`, `severity`, `agreedByBoth`, `reason`.
  6. При повторной попытке (`attempt > 1`): блок ошибки предыдущей попытки.

### 4.4. Вызов LLM, парсинг XML, Pre-Flight Guards и Diff (`index.ts`, `parse.ts`, `guard.ts`, `diff.ts`)
- Вызов модели через `chatWithFallback` с `case: "regenerator"`, **без** `responseFormat: { type: "json_object" }`, с `maxTokens: REGENERATOR_MAX_TOKENS` и температурой по режиму (`0.3` для `surgical`, `0.45` для `deep`).
- Внутренний retry по `RETRY_DEFAULTS.validateAttempts` (до 3 попыток) — только при невалидном XML или провале гвардов.
- **Парсинг XML (`parse.ts`):** извлечь содержимое `<regenerated_post>([\s\S]*?)<\/regenerated_post>` (trim); если тег отсутствует или пуст → retry.
- **Pre-Flight Guards (`guard.ts`):**
  1. Чистота формы: нет `[P1]..[Pn]` в начале строк, нет markdown-фенсов (` ``` `) и чат-вводок («Вот исправленный текст:»).
  2. Факт правки: если есть хотя бы одно замечание с `severity !== "low"` или `agreedByBoth === true`, текст обязан отличаться от `oldText`.
  3. Коридор длины: отклонение длины от `oldText` не превышает `±REGENERATOR_MAX_LEN_DELTA` (`±35%`).
  4. `Number-Lock` (когда `hasGroundednessIssues === false`): уникальные числовые токены (переиспользовать/вынести общую логику из `cleaner/guard.ts`) в `regeneratedText` не должны содержать новых цифр, отсутствующих в `oldText` и переданном контексте фактуры (`bundleContext` в `deep` или `anchorPrefix` в `surgical`; если `bundleContext` не передан — сверка только против `oldText`).
- **Кодовый `diff` (`diff.ts`):** разбивка `oldText` и `regeneratedText` через `splitParagraphs`, расчёт поабзацных изменений + счётчики `changedParagraphs`, `totalParagraphs`, `editRatio`, `lenBefore`, `lenAfter`, бесплатная дельта `antiCountBefore` / `antiCountAfter` через `detectMarkers` (`regex-markers.ts`) и список использованных промпт-файлов с версиями `usedFiles` (`[{ name: "Regeneration_Prompt", version }, { name: "GUARDRAILS", version }]`) для отображения в UI-блоке без дополнительных запросов.
- **Запись в БД (`lib/persist-regeneration.ts`):** сохранить `RegenerationRun` (при исчерпании попыток или ошибке — `status: "failed"`, `regeneratedText: null`, `diff: null`, накопленный `cost`; поле `error` в таблицу `RegenerationRun` не добавлять — текст ошибки остаётся только в логе и SSE-событии; сбой перегенерации не должен ронять пайплайн).
- **Контракт для следующего этапа:** `RegenerationRun` сохраняет `oldText`, `regeneratedText` и `diff` по `pipelineRunId`, закрывая входные данные для будущего следующего этапа без дополнительных миграций.

---

## 5. Встройка в пайплайн, события, цены и API

1. **`src/features/pipeline/events.ts` и `src/features/pipeline/lib/pipeline-run.ts`:**
   - Добавить `"regeneration"` в `RunStep` (после `"validation"`, до `"final"`), в `CostStep` и в allow-list `COST_STEPS`.
   - Добавить отдельное событие `RegeneratedEvent` в `PipelineEvent` (без цены, по контракту SSE: `{ type: "regenerated", runId, status, mode, model, hasText, error }`) — в `ValidationStepId` ничего не добавлять.
2. **`src/features/pipeline/index.ts` (`runPipeline`):**
   - После блока `doValidation` добавить отдельный изолированный блок `try/catch` для `doRegeneration` (DI через `PipelineDeps.runRegeneration`):
     - запускается только если валидация прошла без критической ошибки и вернула `summary`;
     - передаёт `pipelineRunId: runId`, `pillar`, `topic`, `format`, `oldText: gen.body`, `verdict: validation.verdict`, `summary: validation.summary`, `bundleContext: bundle.context`;
     - записывает цену в `recordCost(runId, "regeneration", cost)` и эмитит `regenerated`;
     - при падении (в т.ч. если `Regeneration_Prompt` ещё не засижен в БД) ошибка перехватывается в `try/catch`, эмитится `regenerated` с `status: "failed"` и `error`, а сохранённый пост и валидация не теряются;
     - возвращает `regeneration` в `PipelineOutput`.
   - **Финальный текст (`DoneEvent` и `PipelineOutput.result.body`):** `GeneratedPost.body` в БД остаётся неизменным артефактом G7 (исходник не перезаписываем). При этом в `DoneEvent.body` и `PipelineOutput.result.body` (то, что попадает в финальный блок `FinalBlock`) отдаём **`regeneration.regeneratedText`**, если перегенерация завершилась со `status === "done"` и непустым `regeneratedText`; при `skipped` или `failed` отдаём исходный `gen.body`.
3. **API и фронтенд `pipeline-run` (минимальная встройка нового отдельного блока, без смешивания с `Validation`):**
   - Создать роут `src/app/api/regeneration/route.ts` (`GET ?pipelineRunId=` → последняя запись `RegenerationRun` по `pipelineRunId`).
   - В `src/features/pipeline-run/config/index.ts` добавить `"regeneration"` в `STEP_ORDER` (после `"validation"`, перед `"final"`) и `STEP_LABELS`.
   - В `model/types.ts`, `model/store.ts`, `api/sse.ts` и новом `api/regeneration.ts`: поддержать `RegenerationData`, переход шага `"regeneration"` в `active` после события `"validated"`, обработку события `"regenerated"` и догрузку полной записи (`oldText`, `regeneratedText`, `diff`, `bestExampleIds`, `mode`, `model`, `cost`) через `GET /api/regeneration?pipelineRunId=`.
   - Создать минимальный UI-компонент **`src/features/pipeline-run/ui/blocks/RegenerationBlock.tsx`** и подключить его в `RunCard.tsx` внутри существующего `StepBlock` (который уже даёт кнопку `CopyButton` «скопировать шаг» и цену в заголовке шага). Внутри `RegenerationBlock.tsx` отобразить:
     - **сверху слева:** использованные для перегенерации файлы с версиями (`diff.usedFiles`: `Regeneration_Prompt vN`, `GUARDRAILS vN`), бейджи `bestExampleIds`, режим (`surgical`/`deep`), бандл/якорь и модель;
     - **сверху справа:** цена шага (`formatCost`) и статус (`done` / `skipped` / `failed`);
     - **основная часть:** исходный (`oldText`) и перегенерированный (`regeneratedText`) тексты;
     - **внизу:** кодовый `diff` (поабзацные изменения + сводные счётчики).
   - Поддержать `RegenerationRun` в `src/features/pipeline-run/server/run-from-db.ts` (`include: { regenerations: { orderBy: { createdAt: "desc" }, take: 1 } }`) и `model/from-db.ts`, чтобы шаг корректно отображался и на `/compare` (без поломки старых прогонов, где `regeneration === null`).
   - Локальный CLI-скрипт для закрытых прогонов (`SLOP`/`BEST`) **в этой итерации не делать**.

---

## 6. Организация кода и комментарии

- **Организация кода (FSD):** новая независимая фича `src/features/regeneration/` с разнесением контрактов в `types/`, констант и порогов в `config/`, работы с БД в `lib/`, чистой бизнес-логики без БД/сети в `steps/`. Максимально переиспользовать существующие хелперы (`loadGuardrails`, `splitAnchorFromBundle`, `numberParagraphs`, `splitParagraphs`, `BODY_MARKER_RE`, `detectMarkers`, нормализацию числовых токенов).
- **Комментарии:** добавлять кратко и только для действительно важных и неочевидных решений; не писать лишних комментариев к очевидному коду.

---

## 7. Минимальное тестирование и ограничения запуска

- **Ограничения:**
  - **Тестовые сборки (`npm run build`) НЕ прогонять.**
  - **Пересид БД (`seed-prompt-files.ts`) и живые LLM-прогоны НЕ запускать** — разработчик сначала отсмотрит код и промпт, и уже потом сам сделает пересид и прогоны.
  - CLI-скрипт для ручных прогонов `SLOP`/`BEST` в этой итерации не создавать.
- **Минимальные unit-тесты** (`src/features/regeneration/__tests__/regeneration.test.ts` + кейсы `agreedByBoth` в `synthesizer.test.ts`, без сети и БД через mock `deps`):
  1. Проброс `agreedByBoth` в `synthesizer` (`true` при `agreedByBoth: true` у источника или `>= 2` чекерах, `false` для одиночной находки, включая `fallback` и fast-path `N === 1`).
  2. Выбор режима `surgical` / `deep` и правило бандла: полный `bundleContext` уходит при `mode === "deep"` (даже без `groundedness`) и при наличии `groundedness`; только `anchorPrefix` с пометкой про факты доноров — строго при `surgical` без `groundedness`; при пустом `bundleContext` блок опускается.
  3. Порядок замечаний на входе (сохранение порядка сверху вниз `P1 → Pn` с реальными `severity` и `agreedByBoth` без переклассификации).
  4. Парсер XML `<regenerated_post>` и гварды: отсев `[P1]`, markdown-фенсов, неизменённого текста при серьёзных замечаниях, выхода за `±35%` длины и выдуманных цифр (`Number-Lock`).
  5. Оркестрация `runRegeneration`: `0` замечаний → `status: "skipped"` без вызова LLM; retry с пробросом ошибки гварда; `status: "failed"` после исчерпания попыток без падения.
- Запускать только юнит-тесты и при необходимости `npx tsc --noEmit`.

---

## 8. Архитектурные заметки для ручной обкатки владельцем (вне скоупа автозапуска)

- **3 `BEST`-эталона в БД (`REGENERATOR_BEST_EXAMPLE_IDS`):**
  1. `BEST-0003` (`HUMAN`, 1 774 симв., `1.00/1.00/1.00/1.00`, 0 находок во всех калибровках);
  2. `BEST-0022` (`PROOF`, 3 068 симв., V4 `pass`, `avg = 0.94`);
  3. `BEST-0010` (`METHOD`, 1 361 симв., `avg = 0.90`, самый чистый из калиброванных `METHOD`).
- **Ручная закрытая выборка (`3 SLOP + 3 BEST` из готовых V4 JSON в `data/calibration/` + 1 живой прогон с бандлом из БД):**
  - **3 `SLOP`:** `SLOP-02` (`ai_tells`, `fail`), `SLOP-06` (`compliance + ai_tells`, `fail`), `SLOP-07` (`structure`, `warn`);
  - **3 `BEST`:** `BEST-0009` (`warn`, реальные `medium`), `BEST-0024` (`warn`, опечатка + телеграфный стиль), `BEST-0001` (`pass`, только `low`).
