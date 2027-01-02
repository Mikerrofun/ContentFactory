---

**Дата:** 02.01.2027
**Теги:** #features #judge #regeneration #prompts #costs

---

# Суммаризация обоснований победителя `DraftJudge` и подача в `Regeneration`

## 1. Зачем

На этапе `judge` судья сравнивает три черновика поста в турнире Round-Robin ×3 (плюс условный тай-брейк на шаге 4 при цикле `1:1:1`) и сохраняет подробные текстовые обоснования (`justification`) каждого сравнения в `DraftJudgeStep`. До этой доработки полезные замечания судьи о победившем черновике (слабые формулировки, нехватка живости, тяжеловатый ритм, длинные абзацы) оставались только внутри `DraftJudgeStep` и не доходили до этапа `Regeneration`, а напрямую передавать сырые `justification` нельзя: в них смешаны сравнения с соперниками, их цитаты и формальные выводы о победе.

После реализации отдельный LLM-шаг суммаризатора (`judge_summary`) отбирает только выигранные шаги победителя, очищает их от упоминаний соперников и сохраняет структурированный JSON в `DraftJudge.WinnerProblemsSummury`. Этап `Regeneration` подгружает этот JSON и подаёт его в промпт как отдельный низкоприоритетный блок (`J1..Jn` и общие напутствия). Этап `Validation` при этом остаётся полностью изолированным от заметок судьи, чтобы не нарушать независимость чекеров, ×2-ансамблей и калибровки.

---

## 2. Где/что уже было

Новая функциональность встроена в существующие контуры `Generation`, `Pipeline` и `Regeneration` без создания отдельной FSD-фичи и новой таблицы БД:

- **Хранилище результата:** используется существующая таблица `DraftJudge` (связь `generatedPostId @unique`), расширенная одной nullable-колонкой `WinnerProblemsSummury Json?`.
- **Промпты и кэш:** переиспользуются реестр `PromptGenerationsFiles`, конфигурация `GENERATION_PROMPT_FILES` (`src/features/prompts/config/prompt-files.config.ts`), сидер `seed-prompt-files.ts` и run-scoped кэш `getGenerationFile(name)` (`src/shared/lib/prompt-cache.ts`). После сида новый промпт автоматически попадает в прогрев кэша и `PipelineRun.promptSnapshot`.
- **LLM, парсинг и ретраи:** используются `chatWithFallback` (`src/shared/lib/llm/llm.ts`), `extractJsonObject` (`src/shared/lib/extract-json.ts`) и `RETRY_DEFAULTS.validateAttempts` (`src/shared/lib/net/with-retry.ts`).
- **Реестр моделей:** маршрутизация по профилям `base` / `gemini` / `claudehub` берётся из `src/config/model-profiles.ts` и UI-манифеста `src/config/model-profiles-manifest.ts`.
- **Ошибки и стоимость:** переиспользуются `createStepError` (`src/shared/lib/step-errors.ts`, `step: "judge"`, `fatal: false`) и `buildStepCostEntry` (`src/shared/lib/costs.ts`, строгий инвариант `cost === goodCost + wastedCost`).
- **Связь в оркестраторе пайплайна:** в `runPipeline` (`src/features/pipeline/index.ts`) идентификатор `gen.generatedPostId` уже был доступен после `doGeneration` и использовался в `doValidation` — теперь он также передаётся в `doRegeneration`.

---

## 3. Архитектура

### Структура модулей

```
Generation / Judge
├── Config & Profiles  — JUDGE_WINNER_SUMMARY_PROMPT_FILE, JUDGE_SUMMARY_MAX_TOKENS, case "judge_summary"
├── Summarizer         — отбор выигранных шагов, нормализация JSON, non-fatal LLM-цикл
├── Judge Orchestrator — турнир Round-Robin / тай-брейк → ленивая суммаризация → запись победителя
├── Persistence        — единый update DraftJudge (winnerLabel + WinnerProblemsSummury)
└── Generation Runner  — DI-чат chatJudgeSummary, учёт стоимости в costs.judge, onStepError

Regeneration
├── Loader             — чтение и нормализация DraftJudge.WinnerProblemsSummury по generatedPostId
├── Input Preparation  — локальные ID J1..Jn и general_notes отдельно от validation issues
├── Prompt Builder     — условная секция между замечаниями валидации и BEST-эталонами
└── Orchestrator       — параллельная загрузка после раннего выхода skipped
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `selectWinnerSteps` | Отбор выигранных шагов с непустым `justification` по возрастанию `step` | `(steps, winnerLabel)` → `JudgeStepRecord[]` | Вызывается из `judgeDrafts` и `summarizeWinnerProblems` |
| `normalizeWinnerProblemsSummary` | Валидация структуры `{ specific, general_notes }`, чистка, нормализация категорий, дедупликация | `unknown` → `WinnerProblemsSummary \| null` | Переиспользуется в `winner-summary.ts`, `loaders.ts`, `steps/input.ts` |
| `summarizeWinnerProblems` | Non-fatal вызов LLM с ретраями и разбором JSON (без текста драфта) | `{ winnerLabel, steps, summaryPrompt, chat }` → `Promise<WinnerSummaryResult>` | Использует `extractJsonObject`, `RETRY_DEFAULTS.validateAttempts` |
| `setDraftJudgeWinner` | Запись победителя и `WinnerProblemsSummury` одним `update` | `(draftJudgeId, winnerLabel, meta?, deps?)` → `Promise<void>` | Пишет в `prisma.draftJudge` (`Prisma.JsonNull` при `null`) |
| `judgeDrafts` | Турнир ×3, условный тай-брейк, опциональная суммаризация и возврат метаданных | `(generatedPostId, drafts, chat, deps?)` → `Promise<JudgeResult>` | Вызывает `loadSummaryPrompt`, `summarizeWinnerProblems`, `setWinner` |
| `runGeneration` | Сборка `trackedJudgeSummary`, обработка `summaryError` и расчёт `costs.judge` | `(input, deps?)` → `Promise<RunGenerationOutput>` | Вызывает `judgeDrafts`, `onStepError`, `recordCostOnce("judge", ...)` |
| `loadWinnerProblemsSummary` | Загрузка `WinnerProblemsSummury` из БД и нормализация | `generatedPostId: string` → `Promise<WinnerProblemsSummary \| null>` | Читает `prisma.draftJudge.findUnique` |
| `prepareRegenerationInput` | Присвоение `J1..Jn`, отделение заметок судьи от `issues` валидации | `{ ..., winnerProblemsSummary? }` → `PreparedRegenerationInput` | Не передаёт заметки в `selectRegenerationMode` / `hasGroundednessIssues` |
| `buildRegenerationMessages` | Вставка блока заметок судьи в `user`-сообщение при непустых списках | `(prepared, systemPrompt, guardrails, lastError?)` → `ChatMessage[]` | Сохраняет промпт побайтово прежним при пустых заметках |
| `runRegeneration` | Ранний `skipped` до загрузки, параллельный fetch `WinnerProblemsSummury` | `(input, deps?)` → `Promise<RunRegenerationOutput>` | Вызывает `loadWinnerProblemsSummary` (если не передано явно) |

### Разделение ответственности и маршрутизация моделей

- **`Validation`** (`src/features/validation/`): не получает `WinnerProblemsSummury`. Все чекеры, аналитик, синтезатор, `validation_after` и калибровки остаются независимыми от мнения судьи.
- **Суммаризатор** (`judge_summary`): очищает и склеивает два `justification` победителя без доступа к тексту поста и без права отфильтровывать полезные общие напутствия о живости/ритме.
- **`Regeneration`**: фильтрует и применяет заметки с самым низким приоритетом (`judge_notes` ниже `voice_tone`), не меняя факты без бандла.

Маршрутизация `case: "judge_summary"` в `src/config/model-profiles.ts` (UI-метка в `model-profiles-manifest.ts`: `"Judge · summary победителя"`):

| Профиль | Цепочка моделей | Примечание |
|---|---|---|
| `base` | `deepseek/deepseek-v4.1-flash-1017` → `mistralai/mistral-5-nano` → `deepseek/deepseek-v4.1-flash-1214` | Прямой OpenRouter-маршрут |
| `gemini` | `gemini-helium` → `gemini-3.8-flash` | Собственная укороченная цепочка (без `gemini-4-hydrogen`) |
| `claudehub` | `deepseek-v4.1-flash-1017` → `qwen-3.8-max` → `gpt-6-astra` | Лёгкая цепочка (как у `punctuation` и `cleaner`) |

---

## 4. Реализация

### 4.1. Схема БД и персист

В `prisma/schema.prisma` в модель `DraftJudge` добавлена одна колонка (миграция `20270102164738_add_draft_judge_winner_problems_summary` применена вручную по протоколу `docs/DB_MIGRATIONS.md` §3):

```prisma
// prisma/schema.prisma
model DraftJudge {
  id                    String   @id @default(cuid())
  generatedPostId       String   @unique
  promptFileVersion     String
  drafts                Json
  winnerLabel           String
  winnerAngleId         String?
  winnerInstruction     String?
  WinnerProblemsSummury Json?
  createdAt             DateTime @default(now())

  generatedPost GeneratedPost    @relation(fields: [generatedPostId], references: [id], onDelete: Cascade)
  steps         DraftJudgeStep[]

  @@index([winnerAngleId])
}
```

SQL миграции (`prisma/migrations/20270102164738_add_draft_judge_winner_problems_summary/migration.sql`):

```sql
ALTER TABLE "DraftJudge" ADD COLUMN     "WinnerProblemsSummury" JSONB;
```

Старые записи `DraftJudge` и прогоны со сбоем суммаризатора имеют `WinnerProblemsSummury = NULL`.

Запись объединена с сохранением победителя в `setDraftJudgeWinner` — дополнительный `update` не требуется (если не передан отдельный DI-коллбек `deps.saveWinnerSummary`):

```ts
// src/features/generation/Generation/steps/judge/draft-judge.ts
export async function setDraftJudgeWinner(
  draftJudgeId: string,
  winnerLabel: string,
  meta?: {
    winnerAngleId?: string | null;
    winnerInstruction?: string | null;
    winnerProblemsSummary?: WinnerProblemsSummary | null;
  },
  deps: DraftJudgeDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.draftJudge.update({
    where: { id: draftJudgeId },
    data: {
      winnerLabel,
      ...(meta?.winnerAngleId !== undefined ? { winnerAngleId: meta.winnerAngleId } : {}),
      ...(meta?.winnerInstruction !== undefined ? { winnerInstruction: meta.winnerInstruction } : {}),
      ...(meta?.winnerProblemsSummary !== undefined
        ? {
            WinnerProblemsSummury:
              meta.winnerProblemsSummary === null
                ? Prisma.JsonNull
                : (meta.winnerProblemsSummary as unknown as Prisma.InputJsonValue),
          }
        : {}),
    },
  });
}
```

### 4.2. Контракты, отбор шагов и суммаризация

Типы определены в `src/features/generation/Generation/steps/judge/types.ts`:

```ts
// src/features/generation/Generation/steps/judge/types.ts
export const WINNER_PROBLEM_CATEGORIES = [
  "liveliness",
  "ai_pattern",
  "phrasing",
  "structure",
  "overload",
  "ending",
  "tone",
  "other",
] as const;

export type WinnerProblemCategory = (typeof WINNER_PROBLEM_CATEGORIES)[number];

export interface WinnerSpecificProblem {
  where: string;
  quote: string;
  category: WinnerProblemCategory;
  issue: string;
}

export interface WinnerProblemsSummary {
  specific: WinnerSpecificProblem[];
  general_notes: string[];
}

export interface WinnerSummaryResult {
  summary: WinnerProblemsSummary | null;
  cost: number;
  goodCost: number;
  model: string | null;
  fallback: boolean;
  attempts: number;
  error: string | null;
}
```

`JudgeResult` расширен опциональными полями `winnerProblemsSummary`, `summaryCost`, `summaryGoodCost`, `summaryModel`, `summaryFallback`, `summaryAttempts`, `summaryError`. В `JudgeDeps` добавлены опциональные `loadSummaryPrompt`, `chatSummary`, `saveWinnerSummary`.

Логика суммаризатора сосредоточена в `src/features/generation/Generation/steps/judge/winner-summary.ts`:

- **`selectWinnerSteps(steps, winnerLabel)`:** фильтрует строго шаги с `step.winnerLabel === winnerLabel` и непустым `justification.trim()`, сортирует по возрастанию `step`.
  - При раскладе `2,1,0` это ровно 2 попарных шага из `1..3`.
  - При цикле `1,1,1` с тай-брейком это 1 выигранный попарный шаг из `1..3` и шаг `4`.
- **`normalizeWinnerProblemsSummary(raw)`:** требует plain-объект с двумя массивами `specific` и `general_notes` (если хотя бы один отсутствует или не массив — возвращает `null`).
  - Элементы `specific` оставляются только при непустом `issue.trim()`; `where` и `quote` триммятся (нестроки → `""`); неизвестная `category` нормализуется в `"other"`.
  - Элементы `general_notes` фильтруются по непустым строкам и дедуплицируются без учёта регистра (`note.toLowerCase()`).
  - Пустые валидные массивы `{ specific: [], general_notes: [] }` допустимы.
- **`summarizeWinnerProblems({ winnerLabel, steps, summaryPrompt, chat })`:**
  - Если `winnerSteps.length === 0`, возвращает `{ summary: null, cost: 0, goodCost: 0, model: null, fallback: false, attempts: 0, error: null }` без вызова LLM.
  - Формирует `system = summaryPrompt` и `user` с `Победивший драфт: "<winnerLabel>"` и пронумерованными блоками `Обоснование N (шаг K): ...` — **сам текст драфта не передаётся**.
  - Повторяет до `RETRY_DEFAULTS.validateAttempts` попыток. При невалидном JSON в следующий `user`-запрос дописывается причина ошибки и требуемая JSON-схема.
  - Исключения `chat(messages)` перехватываются внутри цикла: накапливаются `totalCost`, `usedFallback`, `lastModel` и `lastError`.
  - При исчерпании попыток возвращает `{ summary: null, cost: totalCost, goodCost: 0, ..., error }`, не бросая исключение наружу.

### 4.3. Интеграция в `judgeDrafts` и `runGeneration`

В `judgeDrafts` (`src/features/generation/Generation/steps/judge/index.ts`) суммаризация запускается только если передан `deps.chatSummary` — поэтому существующие unit-тесты и вызовы без `chatSummary` работают без изменений. Промпт `JUDGE_WINNER_SUMMARY_PROMPT_FILE` (`"Judge_Winner_Summary_Prompt"`) грузится лениво через `getGenerationFile` внутри `try/catch`; ошибка загрузки не роняет шаг, а фиксируется в `summaryOutcome.error` с `summary: null`.

В `runGeneration` (`src/features/generation/Generation/index.ts`):

- В `GenerationDeps` добавлено поле `chatJudgeSummary?: ChatFn` (по аналогии с `chatCleaner`), при этом сигнатура `deps.judge?: (drafts: Draft[], chat: ChatFn) => Promise<JudgeResult>` сохранена.
- Когда `deps.judge` не переопределён, создаётся `baseJudgeSummary`, вызывающий `chatWithFallback` с `{ case: "judge_summary", temperature: 0, signal: sig, maxTokens: JUDGE_SUMMARY_MAX_TOKENS, responseFormat: { type: "json_object" }, onCost: trackCost("judge") }` внутри общего дедлайна `STEP_TIMEOUTS.judge` (`4000` токенов из `generation.config.ts`).
- При непустом `judged.summaryError` регистрируется нефатальная ошибка через `deps.onStepError?.(createStepError({ step: "judge", message: "judge summary: ...", fatal: false, attempts: judged.summaryAttempts, model: judged.summaryModel ?? null }))`.

### 4.4. Подсчёт денег (`costs.judge`)

Стоимость суммаризатора учитывается **плоско** внутри существующей записи `PipelineRun.costs.judge` (без `slots`), вместе с попарными шагами и тай-брейком:

```ts
// src/features/generation/Generation/index.ts
const pairwiseGoodCost = judged.goodCost ?? judged.cost;
const summaryTotalCost = judged.summaryCost ?? 0;
const summaryGoodCost = judged.summaryGoodCost ?? 0;
const judgeTotalCost = Math.max(partialCosts.judge ?? 0, judged.cost + summaryTotalCost);
const judgeGoodCost = pairwiseGoodCost + summaryGoodCost;
await recordCostOnce(
  "judge",
  buildStepCostEntry({
    totalCost: judgeTotalCost,
    goodCost: judgeGoodCost,
    model: judged.model ?? judgeModel,
    fallback: Boolean(judged.fallback ?? judgeFallback) || Boolean(judged.summaryFallback),
    attempts: (judged.attempts ?? judgeAttempts) + (judged.summaryAttempts ?? 0),
    durationMs: Date.now() - judgeStartedAt,
  }),
);
```

Как исключён двойной счёт и куда попадают сгоревшие попытки:

- **Штатный `chatWithFallback`:** расход всех попыток (включая сетевые ошибки и невалидные ответы) попадает в `partialCosts.judge` через `onCost: trackCost("judge")`. `trackedJudge` и `trackedJudgeSummary` **не** вызывают `trackCost("judge")` для штатного транспорта.
- **DI-моки (`deps.chat` / `deps.chatJudgeSummary`):** расход добавляется в `partialCosts.judge` внутри `trackedJudge` / `trackedJudgeSummary` по `r.cost`.
- **Попарный шаг + тай-брейк:** `judged.cost` — сумма всех попыток шагов `1..3` (и `4` при цикле), `judged.goodCost` — сумма стоимости только победивших валидных вызовов этих шагов.
- **Суммаризатор:** `summaryTotalCost` — сумма всех попыток `judge_summary`. При успехе `summaryGoodCost = llm.cost` (стоимость успешного вызова; сгоревшие ретраи остаются в `total - good`). При сбое `summaryGoodCost = 0`, поэтому **вся** стоимость попыток суммаризатора уходит в `wastedCost` шага `judge`, не обнуляя `goodCost` попарного сравнения.
- **Инвариант:** `buildStepCostEntry` гарантирует `cost === roundUsd(goodCost + wastedCost)` и `goodCost <= totalCost`. Поле `model` хранит модель основного судьи (`judged.model ?? judgeModel`), а модель упавшего суммаризатора пишется в `stepErrors`.
- **Падение попарного судьи:** суммаризатор ещё не запускался; `catch`-блок `runGeneration` записывает `partialCosts.judge` с `goodCost: 0` (`wastedCost = cost`).

### 4.5. Загрузка, подготовка и подача в `Regeneration`

В `src/features/regeneration/types/regeneration.types.ts`:

- реэкспортированы `WinnerProblemCategory`, `WinnerSpecificProblem`, `WinnerProblemsSummary`;
- добавлен `PreparedJudgeNote extends WinnerSpecificProblem { id: string }`;
- `RunRegenerationInput` дополнен `generatedPostId?: string | null` и `winnerProblemsSummary?: WinnerProblemsSummary | null`;
- `PreparedRegenerationInput` дополнен `judgeSpecificNotes: PreparedJudgeNote[]` и `judgeGeneralNotes: string[]`;
- `RegenerationDeps` дополнен `loadWinnerProblemsSummary?: (generatedPostId: string) => Promise<WinnerProblemsSummary | null>`.

Загрузка в `src/features/regeneration/lib/loaders.ts` (`loadWinnerProblemsSummary`): читает `prisma.draftJudge.findUnique({ where: { generatedPostId }, select: { WinnerProblemsSummury: true } })`, пропускает через `normalizeWinnerProblemsSummary` и возвращает `null`, если записи нет, колонка `null`, структура невалидна или оба массива пусты.

В `runRegeneration` (`src/features/regeneration/index.ts`):

- **Ранний выход сохранён:** при `!input.summary || issues.length === 0` шаг сразу завершается со `status: "skipped"` без вызова LLM и без запроса `loadWinnerProblemsSummary`.
- При наличии замечаний `winnerProblemsSummary` резолвится параллельно в `Promise.all` с промптом, `GUARDRAILS`, `BEST`-эталонами и правилами маркеров: если `input.winnerProblemsSummary !== undefined`, используется переданное значение напрямую; иначе при наличии `input.generatedPostId` вызывается `getWinnerSummary(input.generatedPostId).catch(...)` с откатом на `null`.

В `runPipeline` (`src/features/pipeline/index.ts`) в вызов `doRegeneration` передан `generatedPostId: gen.generatedPostId`. Вызов `doValidation` не изменён.

В `prepareRegenerationInput` (`src/features/regeneration/steps/input.ts`) заметки нормализуются через `normalizeWinnerProblemsSummary`, конкретные пункты получают локальные идентификаторы `J1..Jn` (`judgeSpecificNotes`), а `general_notes` кладутся в `judgeGeneralNotes`. Эти списки **не** добавляются в `issues` и **не** участвуют в:

- `selectRegenerationMode` (`surgical` vs `deep`);
- `hasGroundednessIssues` и `Number-Lock`;
- `requiresEdit` в `checkRegenerationGuards`;
- `Quote-Survival Guard`;
- `expectedIssues` в `parseRegenerationOutput` (жёсткий retry по `<fixes>` остаётся строго для `high`-замечаний валидации `F1..Fn`).

В `buildRegenerationMessages` (`src/features/regeneration/steps/prompt.ts`) блок заметок судьи добавляется **только** при непустом `judgeSpecificNotes` или `judgeGeneralNotes`, строго после `## Замечания валидации (сверху вниз по абзацам)` и до `## Примеры живости речи`:

```ts
// src/features/regeneration/steps/prompt.ts
if (prepared.judgeSpecificNotes.length > 0 || prepared.judgeGeneralNotes.length > 0) {
  parts.push(
    "",
    "## Заметки судьи по победителю (WinnerProblemsSummury — минимальный приоритет, ниже voice_tone)",
    "Судья оценивал драфт без бандла фактов: менять факты, цифры, даты и условия по этим заметкам запрещено.",
  );
  if (prepared.judgeSpecificNotes.length > 0) {
    parts.push(
      "",
      "### Конкретные места (J1..Jn)",
      JSON.stringify(prepared.judgeSpecificNotes, null, 2),
    );
  }
  if (prepared.judgeGeneralNotes.length > 0) {
    parts.push(
      "",
      "### Общие замечания и напутствия",
      ...prepared.judgeGeneralNotes.map((note) => `- ${note}`),
    );
  }
}
```

### 4.6. Промпты (актуальное содержимое в БД)

Оба файла зарегистрированы в `PromptGenerationsFiles` и засижены (`Rows in PromptGenerationsFiles: 28`).

**`Judge_Winner_Summary_Prompt` (v1)** — `docs/Info_ForGeneration/generation/judge/Judge_Winner_Summary_Prompt.md`:

- Вход: `winnerLabel` и 2 `justification` без текста поста.
- Полностью запрещены упоминания других драфтов, их цитаты и сравнительные формулировки; если в сравнении спрятана реальная проблема победителя — переформулируется самостоятельно.
- Полезные общие наблюдения (живость, сухой тон, ритм, длинные абзацы) обязательно сохраняются в `general_notes`; выкидывается только формальная вода без пользы для доработки. Поле `keep` не добавляется.
- Запрещены выдумки; дубли объединяются; дословные цитаты переносятся в `quote` без изменений (при отсутствии цитаты — место в `where`, `quote: ""`).
- 8 фиксированных категорий в `specific`: `liveliness`, `ai_pattern`, `phrasing`, `structure`, `overload`, `ending`, `tone`, `other`.
- Выход: строгий JSON `{ "specific": [...], "general_notes": [...] }` без markdown-фенсов; пустые массивы допустимы.

**`Regeneration_Prompt` (v3)** — `docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md`:

- **Введение:** зафиксировано, что после отчёта валидации может приходить блок `WinnerProblemsSummury` (`J1..Jn` и общие напутствия) с минимальным приоритетом, к которому нужно прислушаться при принятии решений.
- **§3 (иерархия приоритетов):** добавлен 6-й уровень `judge_notes` ниже `voice_tone` (`groundedness` → `compliance` → `structure` → `ai_tells` → `voice_tone` → `judge_notes`). Править можно только `F1..Fn` и конкретные `J1..Jn` (плюс соседние фразы для сшивки стыков); `general_notes` не дают права переписывать пост с нуля, но влияют на выбор формулировок, сшивку стыков и решения по одиночным `low`. При любом конфликте побеждают `GUARDRAILS`, факты и `F1..Fn`.
- **§4 п.4 (одиночные `low` при `agreedByBoth: false`):** при оценке нужно сверяться с `WinnerProblemsSummury` — если фрагмент подтверждён в `J1..Jn` или совпадает по смыслу с `general_notes`, скорее править, чем оставлять `kept_low`.
- **§6 (работа с контекстом):** добавлен п.5 — судья оценивал драфт без бандла фактов, поэтому менять, удалять или выдумывать факты, цифры, даты, имена и условия по его заметкам запрещено; живость добавляется только через ритм, длину фраз и простоту речи.

---

## 5. Потоки данных

```
runGeneration (G4/G5: judge)
    ↓
judgeDrafts(generatedPostId, drafts, trackedJudge, { chatSummary: trackedJudgeSummary })
    ├── Round-Robin ×3 (параллельно, step 1..3) → saveStep()
    ├── [если цикл 1:1:1] ленивая загрузка Judge_Tiebreaker_Prompt → шаг 4 → saveStep()
    ├── определение winnerLabel (2 выигранных шага: 2 попарных либо 1 попарный + шаг 4)
    ├── [если передан deps.chatSummary]
    │   ├── selectWinnerSteps(steps, winnerLabel)
    │   ├── ленивая загрузка Judge_Winner_Summary_Prompt из prompt-cache
    │   └── summarizeWinnerProblems() [case: "judge_summary", без текста драфта]
    │       ├── успех → { summary, summaryCost, summaryGoodCost: llm.cost, error: null }
    │       └── сбой  → { summary: null, summaryCost, summaryGoodCost: 0, error }
    └── setDraftJudgeWinner(draftJudgeId, winner.label, { ..., winnerProblemsSummary })
        └── UPDATE "DraftJudge" (winnerLabel + WinnerProblemsSummury JSONB | JsonNull)
    ↓
runGeneration:
    ├── [если judged.summaryError] onStepError({ step: "judge", fatal: false })
    └── recordCostOnce("judge", buildStepCostEntry(pairwise + summary))
    ↓
runPipeline:
    ├── doValidation(gen.generatedPostId)        [без WinnerProblemsSummury]
    └── doRegeneration({ ..., generatedPostId: gen.generatedPostId })
        ├── [!summary || issues.length === 0] → status: "skipped" (БД и LLM не вызываются)
        └── [issues.length > 0]
            ├── Promise.all([prompt, guardrails, bestExamples, markerRules, loadWinnerProblemsSummary()])
            ├── prepareRegenerationInput() → J1..Jn + judgeGeneralNotes (отдельно от issues)
            ├── buildRegenerationMessages() → [если непусто] блок между валидацией и BEST-эталонами
            └── LLM → parseRegenerationOutput (expectedIssues = только F*) → checkRegenerationGuards
```

---

## 6. Граничные случаи и обработка ошибок

| Сценарий | Что происходит | Влияние на выполнение и цены |
|---|---|---|
| Выигранных шагов с непустым `justification` нет | `summarizeWinnerProblems` сразу возвращает `summary: null, error: null` | Промпт не грузится, LLM не вызывается, `cost = 0` |
| `Judge_Winner_Summary_Prompt` отсутствует в БД или пуст | Ошибка перехватывается в `judgeDrafts` | `winnerProblemsSummary: null`, в `stepErrors` пишется `fatal: false`, `judge` завершается штатно |
| `chatSummary` бросает исключение или возвращает невалидный JSON на всех попытках | Цикл выполняет до `RETRY_DEFAULTS.validateAttempts` попыток и возвращает `summary: null` с `error` | `WinnerProblemsSummury = JsonNull`, `onStepError(step: "judge", fatal: false)`, расход суммаризатора уходит в `wastedCost`, `goodCost` попарного сравнения сохраняется |
| Ответ `{ "specific": [], "general_notes": [] }` | Считается валидным | Сохраняется как пустой JSON-объект; в `Regeneration` блок судьи не добавляется |
| Неизвестная `category`, пустой `issue`, дубли в `general_notes` | Нормализуются: `category → "other"`, пустые элементы отбрасываются, дубли строк (без учёта регистра) удаляются | Данные проходят без retry |
| Старый `DraftJudge` (`WinnerProblemsSummury = NULL`), нет записи или битый JSON | `loadWinnerProblemsSummary` возвращает `null` | `buildRegenerationMessages` строит промпт без блока судьи (побайтово прежний) |
| Ошибка чтения БД в `loadWinnerProblemsSummary` | Перехватывается `.catch(...)` в `runRegeneration` с `console.warn` | Откат на `null`, перегенерация продолжается |
| `validation.summary.issues.length === 0` при непустом `WinnerProblemsSummury` | Ранний выход в `runRegeneration` до `Promise.all` | `status: "skipped"`, БД и LLM не вызываются |
| В `<fixes>` отсутствует `J1` | `parseRegenerationOutput` проверяет только `prepared.issues` (`F1..Fn`) | Ошибки/retry нет |
| У поста 1 `low`-замечание валидации и непустые `J1..Jn` / `general_notes` | `selectRegenerationMode` остаётся `surgical`, `requiresEdit` не срабатывает, `Number-Lock` не меняет ветку | При неизменённом тексте guard возвращает `ok: true` |
