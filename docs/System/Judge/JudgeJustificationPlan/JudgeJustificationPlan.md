# План реализации: суммаризация обоснований победителя `DraftJudge` и подача в `Regeneration`

> **Дата:** 02.01.2027
> **Статус:** 📋 План не реализован
> **Теги:** `#judge` `#regeneration` `#prompts` `#pipeline`

---

## 1. Контекст проекта (что изучить перед началом работы)

Ниже перечислены только те файлы и модули, которые непосредственно затрагиваются задачей или задают обязательные контракты.

### БД и миграции
- `prisma/schema.prisma` (модели `DraftJudge` и `DraftJudgeStep`, строки ~439–470) — фактическая таблица судьи называется `DraftJudge` (связь `generatedPostId @unique`, поля `winnerLabel`, `winnerAngleId`, `winnerInstruction`, `steps`). Новая колонка добавляется именно сюда, отдельная таблица не нужна.
- `docs/DB_MIGRATIONS.md` — **обязательно прочитать до любых операций с БД**. `prisma migrate dev` / `db push` виснут через пулер Supabase (`6543`); применять миграцию можно только по ручному протоколу (§3: локальный `prisma migrate diff` → файл в `prisma/migrations/` → транзакция через `pg` с таймаутом → запись в `_prisma_migrations` → `prisma generate`).

### Реестр моделей и промптов
- `src/config/model-profiles.ts` — единый реестр `ModelCase`, `MODEL_CASES`, `BASE_CASES`, `GEMINI_CASES`, `CLAUDEHUB_CASES` и констант моделей (`DS_1017`, `MISTRAL_NANO`, `DS_1214`, `GEMINI_CHAIN`, `DS_FLASH_1017`, `QWEN_MAX`, `ASTRA`).
- `src/config/model-profiles-manifest.ts` — `CASE_STAGE_LABELS: Record<ModelCase, string>`. Exhaustive-словарь по `ModelCase`: без добавления нового кейса сюда `tsc --noEmit` не пройдёт.
- `src/features/prompts/config/prompt-files.config.ts` — массив `GENERATION_ENTRIES` (реестр всех промптов `PromptGenerationsFiles` и их `.md`-источников).
- `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` — CLI-сидер (`--only=<NAME>`), записывающий промпты в `PromptGenerationsFiles` через `updatePrompt`.
- `src/shared/lib/prompt-cache.ts` — run-scoped кэш `getGenerationFile(name)` на `AsyncLocalStorage`. Грузит всю таблицу `PromptGenerationsFiles` одним `findMany` при прогреве, поэтому новый промпт после сида автоматически попадает в кэш и `PipelineRun.promptSnapshot`.

### Контур `Generation` / `Judge`
- `src/features/generation/Generation/config/generation.config.ts` — константы имён промптов судьи (`JUDGE_BASE_PROMPT_FILE`, `JUDGE_TIEBREAKER_PROMPT_FILE`, `JUDGE_RULES_FILE`), лимиты токенов (`JUDGE_MAX_TOKENS`) и таймауты (`STEP_TIMEOUTS`).
- `src/features/generation/Generation/steps/judge/types.ts` — контракты `JudgeStepRecord`, `JudgeResult`, `JudgeDeps`.
- `src/features/generation/Generation/steps/judge/step.ts` — образец вызова LLM судьи с `extractJsonObject`, циклом по `RETRY_DEFAULTS.validateAttempts` и накоплением `cost`/`goodCost`/`model`/`fallback`/`attempts`.
- `src/features/generation/Generation/steps/judge/draft-judge.ts` — запись `DraftJudge` и `DraftJudgeStep` через Prisma (`createDraftJudge`, `saveJudgeStep`, `setDraftJudgeWinner`).
- `src/features/generation/Generation/steps/judge/index.ts` — `judgeDrafts`: параллельный Round-Robin ×3 (`step = 1..3`), условный шаг 4 (тай-брейк при `1,1,1`), определение `winner`, вызов `setWinner` и возврат `JudgeResult`.
- `src/features/generation/Generation/types/generation-flow.types.ts` — `RunGenerationOutput`, `GenerationDeps` (в т.ч. паттерн отдельного DI-чата `chatCleaner?: ChatFn`).
- `src/features/generation/Generation/index.ts` — оркестратор `runGeneration`: создание `baseJudge`/`trackedJudge`, вызов `doJudge`, запись стоимости в `recordCostOnce("judge", buildStepCostEntry(...))`, нефатальные ошибки через `deps.onStepError?.(createStepError(...))` (образец — откат `cleaner`), эмит SSE-события `judge`.

### Контур `Pipeline` и `Regeneration`
- `src/features/pipeline/index.ts` — сквозной оркестратор `runPipeline`: передача аргументов в `doValidation` (не трогать!) и `doRegeneration` (строки ~272–375), где `gen.generatedPostId` уже доступен.
- `src/shared/lib/costs.ts` — контракт `StepCostEntry` (`cost === goodCost + wastedCost`, опциональные `slots`) и `buildStepCostEntry`.
- `src/shared/lib/step-errors.ts` — `PipelineErrorStep` (`"judge"` уже входит в union) и `createStepError`.
- `src/features/regeneration/types/regeneration.types.ts` — `RunRegenerationInput`, `PreparedRegenerationInput`, `RegenerationDeps`.
- `src/features/regeneration/config/regeneration.config.ts` — константы и пороги режимов (`REGENERATOR_DEEP_ISSUES_THRESHOLD` и т.д.).
- `src/features/regeneration/lib/loaders.ts` — загрузчики из БД (`loadRegenerationPrompt`, `loadGuardrails`, `loadBestExamples`, `loadRegenerationMarkerRules`).
- `src/features/regeneration/steps/input.ts` — `selectRegenerationMode`, `hasGroundednessIssues`, `prepareRegenerationInput`.
- `src/features/regeneration/steps/prompt.ts` — `buildRegenerationMessages` (сборка `system` и `user` сообщений, нумерация `F1..Fn`).
- `src/features/regeneration/steps/parse.ts` — `parseRegenerationOutput` (строгий разбор `<fixes>` + `<regenerated_post>`, жёсткий retry только по пропущенным `high` из `expectedIssues`).
- `src/features/regeneration/steps/guard.ts` — `checkRegenerationGuards` (чистота формы, `requiresEdit`, длина `±35%`, `Quote-Survival Guard`, `Number-Lock`).
- `src/features/regeneration/index.ts` — оркестратор `runRegeneration` (в т.ч. ранний выход `status: "skipped"` при `issues.length === 0`).
- `docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md` — текущий системный промпт перегенератора (нужно изучить §1–§6, чтобы точечно встроить правила работы с заметками судьи без поломки существующей иерархии).

---

## 2. Архитектурные границы и переиспользование

### Что переиспользуем (не дублировать)
- **Хранение промптов:** существующий реестр `PromptGenerationsFiles` + `GENERATION_ENTRIES` (`prompt-files.config.ts`) + сидер `seed-prompt-files.ts` + кэш `getGenerationFile` (`prompt-cache.ts`).
- **LLM-вызовы и ретраи:** `chatWithFallback` (`src/shared/lib/llm/llm.ts`) с новым кейсом `judge_summary`, `extractJsonObject` (`src/shared/lib/extract-json.ts`), `RETRY_DEFAULTS.validateAttempts` (`src/shared/lib/net/with-retry.ts`).
- **Ошибки и цены:** `createStepError` (`step-errors.ts`) с `step: "judge"`, `fatal: false`; `buildStepCostEntry` (`costs.ts`) для записи расхода шага `judge`.
- **Хранилище результата:** существующая таблица `DraftJudge` (одна новая JSONB-колонка `WinnerProblemsSummury`, без создания новой таблицы).

### Жёсткие границы ответственности
1. **`Validation` (`src/features/validation/`) не изменяется вообще.** `WinnerProblemsSummury` туда не передаётся: чекеры, аналитик и синтезатор обязаны сохранять полную независимость (иначе ломаются ×2-ансамбль, `agreedByBoth`, `validation_after`, `human_final` и калибровка).
2. **Суммаризатор (внутри `Generation/steps/judge/`)** отвечает только за очистку и склейку двух `justification` победителя в структурированный JSON без упоминаний соперников. Он **не** видит текст драфта, **не** фильтрует полезные общие напутствия (например, о нехватке живости) и **не** роняет пайплайн при сбое.
3. **`Regeneration` (`src/features/regeneration/`)** отвечает за фильтрацию и применение: правит строго по конкретике (`F1..Fn` и `J1..Jn`), а общие напутствия (`general_notes`) использует как ориентир для формулировок, стыков и оценки одиночных `low`-замечаний валидации.
4. **Неприкосновенные механизмы `Regeneration`:** `WinnerProblemsSummury` **не** влияет на:
   - ранний выход `status: "skipped"` при `!input.summary || issues.length === 0`;
   - `selectRegenerationMode` (`surgical` vs `deep`);
   - `hasGroundednessIssues` и `Number-Lock`;
   - условие `requiresEdit` в `checkRegenerationGuards`;
   - `Quote-Survival Guard`;
   - `expectedIssues` в `parseRegenerationOutput` (жёсткий retry по `<fixes>` остаётся строго для `high`-замечаний валидации `F1..Fn`).

---

## 3. Пошаговый flow реализации

### Этап 1. Схема БД и миграция
- В `prisma/schema.prisma` в модель `DraftJudge` добавить nullable-колонку `WinnerProblemsSummury Json?` (точное имя колонки зафиксировано постановкой).
- Применить миграцию строго по ручному протоколу из `docs/DB_MIGRATIONS.md` §3 (`prisma format` → `prisma validate` → `prisma migrate diff` → `prisma/migrations/<TS>_add_draft_judge_winner_problems_summary/migration.sql` → `pg` в транзакции с таймаутом → регистрация в `_prisma_migrations` → `prisma generate`).
- Обратная совместимость: у старых записей `DraftJudge` и при сбое суммаризатора поле имеет значение `null`.

### Этап 2. Регистрация кейса модели `judge_summary`
- В `src/config/model-profiles.ts`:
  - добавить `"judge_summary"` в union `ModelCase` и массив `MODEL_CASES`;
  - в `BASE_CASES` прописать цепочку строго в заданном порядке: `[DS_1017, MISTRAL_NANO, DS_1214]`;
  - для `CLAUDEHUB_CASES` и `GEMINI_CASES` учесть неопределённость из §5 (по умолчанию: в `CLAUDEHUB_CASES` задать лёгкую цепочку по аналогии с `punctuation`, в `GEMINI_CASES` оставить на `base` по аналогии с `generation` либо уточнить до старта).
- В `src/config/model-profiles-manifest.ts` добавить метку для `"judge_summary"` в `CASE_STAGE_LABELS` (например, `"Judge · summary победителя"`).

### Этап 3. Новый промпт `Judge_Winner_Summary_Prompt` (БД + `.md` + сид)
- Создать `.md`-файл `docs/Info_ForGeneration/generation/judge/Judge_Winner_Summary_Prompt.md`.
- Зарегистрировать запись `{ name: "Judge_Winner_Summary_Prompt", path: "docs/Info_ForGeneration/generation/judge/Judge_Winner_Summary_Prompt.md" }` в `GENERATION_ENTRIES` в `src/features/prompts/config/prompt-files.config.ts` рядом с `Judge_Base_Prompt` и `Judge_Tiebreaker_Prompt`.
- Добавить константу `JUDGE_WINNER_SUMMARY_PROMPT_FILE = "Judge_Winner_Summary_Prompt"` и лимит токенов (например, `JUDGE_SUMMARY_MAX_TOKENS = 4000`) в `src/features/generation/Generation/config/generation.config.ts`.
- Засидить новый промпт в БД: `npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts --only=Judge_Winner_Summary_Prompt`.

**Требования к содержанию `Judge_Winner_Summary_Prompt.md`:**
- Роль: редактор-суммаризатор; вход — `winnerLabel` и 2 текста `justification`, в которых этот драфт победил (сам текст поста на вход не даётся).
- Полностью исключить упоминания соперников (номера, цитаты, плюсы/минусы других драфтов) и любые сравнительные формулировки («лучше, чем драфт 3», «короче соперника»).
- **Не обрезать полезные общие замечания и напутствия** о победителе (например, нехватка живости, сухой тон, тяжеловатый ритм, длинные абзацы для телефона) — сохранять их отдельно от конкретики.
- Убирать только чистую воду («по совокупности правил побеждает...», формальные похвалы без смысла для доработки).
- Ничего не выдумывать сверх переданных `justification`, объединять дубли, сохранять дословные цитаты победителя в `quote` без изменений (если цитаты нет, но названо место — указывать место в `where` и пустую строку в `quote`).
- Поле `keep` / список сильных сторон **не** включать.
- Строгий JSON-выход без markdown-фенсов:
  - `specific`: массив объектов `{ where: string, quote: string, category: "liveliness" | "ai_pattern" | "phrasing" | "structure" | "overload" | "ending" | "tone" | "other", issue: string }`;
  - `general_notes`: массив строк `string[]`.
  - Пустые массивы допустимы, если судья не оставил замечаний соответствующего типа.

### Этап 4. Сборка и сохранение `WinnerProblemsSummury` в шаге `judge`
1. **Контракты (`src/features/generation/Generation/steps/judge/types.ts`):**
   - определить типы `WinnerProblemCategory`, `WinnerSpecificProblem`, `WinnerProblemsSummary` (`{ specific: WinnerSpecificProblem[]; general_notes: string[] }`) и результат суммаризации (с `summary: WinnerProblemsSummary | null`, метаданными стоимости `cost`/`goodCost`/`model`/`fallback`/`attempts` и `error?: string | null`);
   - расширить `JudgeResult` опциональными полями `winnerProblemsSummary?: WinnerProblemsSummary | null`, метаданными стоимости/ошибки суммаризации (чтобы оркестратор `runGeneration` мог учесть расход и записать non-fatal ошибку в `stepErrors`);
   - расширить `JudgeDeps` опциональными `loadSummaryPrompt`, `chatSummary`, `saveWinnerSummary` (для чистой DI-тестируемости).
2. **Новый модуль суммаризации (`src/features/generation/Generation/steps/judge/winner-summary.ts`):**
   - **Вход:** `winnerLabel`, массив `steps: JudgeStepRecord[]`, `summaryPrompt: string`, `chat: ChatFn`.
   - **Отбор обоснований:** выбрать строго шаги, где `step.winnerLabel === winnerLabel`.
     - При `2,1,0` это ровно 2 попарных шага.
     - При `1,1,1` + тай-брейк (шаг 4) это 1 выигранный попарный шаг из `1..3` + выигранный шаг 4.
     - Отсортировать выбранные шаги по `step` по возрастанию для детерминированного порядка.
     - Если выбранных шагов с непустым `justification` оказалось 0 — вернуть `null` без вызова LLM.
   - **Сборка сообщений:** `system` = текст `Judge_Winner_Summary_Prompt` из БД; `user` = метка победителя (`winnerLabel`) + пронумерованные блоки `justification` (только выбранные шаги, без текста самого драфта) + при `attempt > 1` сообщение о причине невалидности прошлой попытки.
   - **Вызов LLM и парсинг:** цикл до `RETRY_DEFAULTS.validateAttempts` (как в `step.ts`), извлечение JSON через `extractJsonObject`, структурная валидация и нормализация:
     - проверить, что `specific` и `general_notes` — массивы;
     - отбросить пустые элементы (элемент `specific` валиден только при непустом `issue`; неизвестную `category` нормализовать в `"other"`; `quote`/`where` приводить к `trim()`);
     - `general_notes` очистить от пустых строк и тривиальных дублей.
   - **Non-fatal поведение:** если промпт отсутствует, LLM упала, превышен таймаут или все попытки вернули невалидный JSON — **не бросать исключение наружу**, а вернуть `{ summary: null, error: <сообщение>, cost, goodCost: 0, ... }`.
3. **Персист (`src/features/generation/Generation/steps/judge/draft-judge.ts`):**
   - либо расширить `meta` в `setDraftJudgeWinner` опциональным полем `winnerProblemsSummary?: WinnerProblemsSummary | null`, либо добавить отдельную функцию `setDraftJudgeWinnerSummary` (расширение `setDraftJudgeWinner` предпочтительнее: меньше лишних запросов к БД, один `update` по `draftJudgeId`, при `null` пишется `Prisma.JsonNull` или поле пропускается).
4. **Интеграция в `judgeDrafts` (`src/features/generation/Generation/steps/judge/index.ts`) и `runGeneration` (`src/features/generation/Generation/index.ts`):**
   - В `judgeDrafts`: после определения `winner` и до `setWinner` (или сразу после) лениво загрузить `Judge_Winner_Summary_Prompt` через `getGenerationFile(JUDGE_WINNER_SUMMARY_PROMPT_FILE)` (только если передан `deps.chatSummary`), вызвать `summarizeWinnerProblems` и сохранить результат в `DraftJudge.WinnerProblemsSummury`. Если `deps.chatSummary` не передан (например, в старых unit-тестах), шаг суммаризации пропускается без ошибки.
   - В `runGeneration` (`Generation/index.ts`):
     - добавить `chatJudgeSummary?: ChatFn` в `GenerationDeps` (по аналогии с `chatCleaner`);
     - по умолчанию строить `baseJudgeSummary` через `chatWithFallback` с `{ case: "judge_summary", temperature: 0, maxTokens: JUDGE_SUMMARY_MAX_TOKENS, responseFormat: { type: "json_object" }, signal: sig, onCost: ... }`, запускать в рамках `STEP_TIMEOUTS.judge` (или отдельного внутреннего дедлайна);
     - если суммаризация завершилась с ошибкой — залогировать через `deps.onStepError?.(createStepError({ step: "judge", fatal: false, message: ..., model, attempts }))`, шаг `judge` и пайплайн при этом продолжают работу штатно;
     - учесть стоимость суммаризации в `recordCostOnce("judge", buildStepCostEntry(...))` с сохранением инварианта `cost === goodCost + wastedCost` (при сбое суммаризации её расход идёт в `wastedCost` шага `judge`, не обнуляя `goodCost` попарного сравнения; при использовании `slots` разложить на `slots: { pairwise, summary }`).

### Этап 5. Загрузка и передача `WinnerProblemsSummury` в `Regeneration`
1. **Типы (`src/features/regeneration/types/regeneration.types.ts`):**
   - реэкспортировать/импортировать `WinnerProblemsSummary` (или определить совместимый тип + `PreparedJudgeNote` с добавленным локальным `id: string` формата `J1..Jn`);
   - добавить в `RunRegenerationInput`:
     - `generatedPostId?: string | null` (для подгрузки из `DraftJudge` по `generatedPostId`);
     - опционально `winnerProblemsSummary?: WinnerProblemsSummary | null` (если передано явно — используется напрямую без запроса в БД);
   - добавить в `PreparedRegenerationInput` поля `judgeSpecificNotes: PreparedJudgeNote[]` и `judgeGeneralNotes: string[]`;
   - добавить в `RegenerationDeps` опциональный `loadWinnerProblemsSummary?: (generatedPostId: string) => Promise<WinnerProblemsSummary | null>`.
2. **Загрузчик из БД (`src/features/regeneration/lib/loaders.ts`):**
   - добавить `loadWinnerProblemsSummary(generatedPostId: string): Promise<WinnerProblemsSummary | null>`: запрос `prisma.draftJudge.findUnique({ where: { generatedPostId }, select: { WinnerProblemsSummury: true } })` + безопасная нормализация JSON (если записи нет, колонка `null`, битый JSON или оба массива пустые → вернуть `null`).
3. **Оркестратор `runRegeneration` (`src/features/regeneration/index.ts`):**
   - **Сохранить ранний выход:** если `!input.summary || issues.length === 0`, LLM не вызывается и возвращается `status: "skipped"` (запрос `loadWinnerProblemsSummary` при этом даже не нужен).
   - Иначе, параллельно с `getPrompt` / `getGuardrails` / `getBestExamples` / `getMarkerRules` в `Promise.all`, получить `winnerProblemsSummary`: если оно передано в `input` — взять его, иначе при наличии `input.generatedPostId` вызвать `getWinnerProblemsSummary(input.generatedPostId).catch(() => null)` (сбой чтения не должен ронять `Regeneration`).
   - Передать `winnerProblemsSummary` в `prepareRegenerationInput`.
4. **Проброс в `runPipeline` (`src/features/pipeline/index.ts`):**
   - в вызове `doRegeneration(...)` добавить `generatedPostId: gen.generatedPostId` (он уже есть в области видимости после `makeGeneration`, используется строками выше в `doValidation`).
   - `doValidation(...)` не менять.
5. **Подготовка входа и сборка промпта (`steps/input.ts` и `steps/prompt.ts`):**
   - В `prepareRegenerationInput` (`steps/input.ts`):
     - присвоить элементам `winnerProblemsSummary?.specific` локальные ID `J1..Jn` (`judgeSpecificNotes`), очищенные `general_notes` положить в `judgeGeneralNotes`;
     - **не** добавлять `J1..Jn` в массив `issues` и **не** передавать их в `selectRegenerationMode` / `hasGroundednessIssues`.
   - В `buildRegenerationMessages` (`steps/prompt.ts`):
     - если оба списка (`judgeSpecificNotes` и `judgeGeneralNotes`) пусты — промпт остаётся побайтово прежним (без лишнего пустого заголовка);
     - если хотя бы один список не пуст — добавить блок строго **после** секции `## Замечания валидации` и **до** `## Примеры живости речи`:
       - заголовок блока с явным напоминанием о минимальном приоритете;
       - подсекция `### Конкретные места (J1..Jn)` (JSON-массив объектов `{ id, where, quote, category, issue }` — только если `judgeSpecificNotes.length > 0`);
       - подсекция `### Общие замечания и напутствия` (маркированный список строк — только если `judgeGeneralNotes.length > 0`).

### Этап 6. Обновление `Regeneration_Prompt.md` и пересид
В `docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md` внести 4 точечные правки (без переписывания остального промпта) и пересидить через `seed-prompt-files.ts --only=Regeneration_Prompt`:
1. **Введение:** указать, что после замечаний валидации может приходить блок `WinnerProblemsSummury` (`J1..Jn` и общие напутствия) с минимальным приоритетом, к которому нужно прислушаться при принятии решений.
2. **§3 (иерархия приоритетов):** добавить 6-й (самый нижний) уровень `judge_notes` ниже `voice_tone` и зафиксировать разделение ролей:
   - править можно **только** замечания валидации `F1..Fn` и **конкретные** пункты `J1..Jn` (плюс соседние фразы/абзацы для сшивки стыка); самостоятельный поиск новых проблем по всему тексту запрещён;
   - общие напутствия (`general_notes` — например, нехватка живости, сухость, тяжеловатый ритм) **не** дают права переписывать весь пост с нуля, но должны **влиять на решения**: выбор более живой и простой формулировки при правках `F*`/`J*`, сшивку стыков и решение по одиночным `low`-замечаниям валидации;
   - при любом конфликте с `GUARDRAILS`, проверенными фактами или `F1..Fn` всегда побеждают `GUARDRAILS`, факты и валидация.
3. **§4 п.4 (одиночные `low` при `agreedByBoth: false`):** обязать сверяться с блоком судьи — если фрагмент подтверждён в `J1..Jn` или совпадает по смыслу с `general_notes` (маложивость, сухость, перегруз), скорее править, чем оставлять `kept_low`.
4. **§6 (правила работы с контекстом):** добавить пункт про `WinnerProblemsSummury` — судья оценивал драфт **без бандла фактов**, поэтому опираться на его заметки для изменения/удаления/выдумки фактов, цифр, дат, имён и условий запрещено; добавлять живости можно только через ритм, длину фраз и простоту речи (без новых деталей и AI-штампов).

---

## 4. Требования к организации кода и комментариям

### Организация кода (FSD и соглашения проекта)
- **Типы и интерфейсы** размещать строго в профильных файлах типов:
  - контракты суммаризатора и `JudgeResult`/`JudgeDeps` — в `src/features/generation/Generation/steps/judge/types.ts`;
  - DI-зависимости `GenerationDeps` — в `src/features/generation/Generation/types/generation-flow.types.ts`;
  - контракты входа/подготовки `Regeneration` — в `src/features/regeneration/types/regeneration.types.ts`.
- **Конфигурацию** держать отдельно от бизнес-логики:
  - цепочки моделей и `ModelCase` — только в `src/config/model-profiles.ts` (+ метка в `model-profiles-manifest.ts`);
  - имена промптов и лимиты токенов — в `src/features/generation/Generation/config/generation.config.ts`;
  - регистрация промпт-файла — в `src/features/prompts/config/prompt-files.config.ts`.
- **Без лишних абстракций:** не создавать отдельную FSD-фичу под суммаризатор — он живёт модулем `winner-summary.ts` внутри `src/features/generation/Generation/steps/judge/` по аналогии со `step.ts` и `draft-judge.ts`. Загрузчик для перегенератора добавляется в существующий `src/features/regeneration/lib/loaders.ts`.

### Требования к комментариям
- Писать комментарии **только** для важных и неочевидных архитектурных решений или инвариантов, например:
  - почему в суммаризатор передаются только выигранные шаги и не передаётся текст драфта;
  - почему сбой суммаризации обрабатывается как `fatal: false` и не роняет `judge`;
  - почему `WinnerProblemsSummury` намеренно не подаётся в `Validation` и не участвует в `selectRegenerationMode` / `Number-Lock` / `requiresEdit` / `expectedIssues`.
- **Не комментировать** очевидные действия (маппинг полей, вызовы `trim()`, проверку на `null`, стандартные запросы Prisma) и не пересказывать комментариями сам код.

---

## 5. Явные неопределённости (уточнить до или в начале реализации)

1. **Профили `gemini` и `claudehub` для `case: "judge_summary"`:** в постановке явно зафиксирована только цепочка для `base` (`DS_1017 → MISTRAL_NANO → DS_1214`). По текущей логике `src/config/model-profiles.ts`:
   - `GEMINI_CASES` не содержит `generation` (судья идёт на `base`); нужно подтвердить, оставлять ли `judge_summary` на `base` (не добавлять в `GEMINI_CASES`) или добавить `GEMINI_CHAIN`;
   - `CLAUDEHUB_CASES` покрывает все этапы кроме `retrieve`; по аналогии с `punctuation` туда подходит `[DS_FLASH_1017, QWEN_MAX, ASTRA]`, но точную цепочку стоит подтвердить.
2. **Отображение в UI (`JudgeBlock.tsx`) и `/compare` (`run-from-db.ts`):** в постановке не указано, нужно ли в этой же задаче пробрасывать `WinnerProblemsSummury` в SSE `JudgeEvent`, `JudgeBlock.tsx` и текстовый дамп `/compare`, или на данном этапе достаточно сохранения в БД и подачи в `Regeneration`. Если UI не требуется — `events.ts` и `src/features/pipeline-run/` не трогаем.
3. **Детализация стоимости в `PipelineRun.costs.judge`:** можно складывать цену попарного судьи и суммаризатора плоско в `costs.judge` либо разложить в `costs.judge.slots: { pairwise, summary }` (паттерн `eval` в `src/features/pipeline/index.ts`). Стоит проверить, не ожидает ли `src/features/statistics/` плоский `costs.judge` без `slots` (через `normalizeStepCostEntry` в `costs.ts` `slots` опциональны и на верхнеуровневый `cost`/`goodCost`/`wastedCost` не влияют).

---

## 6. Минимальный план тестирования

Новая тестовая инфраструктура не требуется: проверки добавляются в существующие тест-файлы (`node --import tsx --test`).

### 6.1. Unit-тесты суммаризатора (`src/features/generation/Generation/__tests__/judge.test.ts`)
- **Основной сценарий `2,1,0`:** в `chatSummary` уходят ровно 2 выигранных `justification` победителя (без проигранного шага и без текста драфта); валидный JSON `{ specific, general_notes }` сохраняется в `DraftJudge.WinnerProblemsSummury`.
- **Сценарий тай-брейка `1,1,1` + шаг 4:** в `chatSummary` уходят 1 выигранный попарный шаг из `1..3` и шаг 4.
- **Граничные случаи:**
  - ошибка LLM или невалидный JSON на всех попытках → `winnerProblemsSummary: null`, `judgeDrafts` завершается успешно (`fatal: false`);
  - пустой валидный ответ (`specific: [], general_notes: []`) и фильтрация пустых элементов/неизвестных категорий.

### 6.2. Unit-тесты перегенератора (`src/features/regeneration/__tests__/regeneration.test.ts`)
- **Обратная совместимость:** при `winnerProblemsSummary: null` (или отсутствии в БД) `buildRegenerationMessages` не добавляет блок судьи.
- **Подача контекста:** при наличии `specific` и `general_notes` в `user`-сообщении после `## Замечания валидации` появляются секции `J1..Jn` и `general_notes`.
- **Инварианты без конфликта с `Validation`:**
  - наличие `WinnerProblemsSummury` не переводит `surgical` в `deep`, не включает/выключает `Number-Lock`, не триггерит `requiresEdit` и не требует `J*` в `<fixes>` (`parseRegenerationOutput`);
  - при `summary.issues.length === 0` и непустом `WinnerProblemsSummury` шаг всё равно завершается со `status: "skipped"` без вызова LLM.

### 6.3. Команды проверки
```bash
npm run typecheck
npm run test:generation
npm run test:regeneration
npm run test:pipeline
```
Плюс смок-проверка миграции по `docs/DB_MIGRATIONS.md` §3.6 (`create` → `findUnique` → `delete` с заполненным `WinnerProblemsSummury` через Prisma) и ручной прогон 1–2 генераций после сида обоих промптов (`Judge_Winner_Summary_Prompt` и `Regeneration_Prompt`).
