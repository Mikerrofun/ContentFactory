---

**Дата:** 19.12.2026
**Теги:** #features #regeneration #pipeline #validation

---

# Этап перегенерации поста (`Regeneration`)

## 1. Зачем

До реализации этого этапа конвейер завершался на валидации в режиме Shadow: аналитик, пять x2-чекеров и синтезатор фиксировали дефекты в `ValidationRun.summary`, но итоговый текст поста (`DoneEvent.body`, `PipelineOutput.result.body`) всегда оставался сырым артефактом генерации G7. Служебные поля под будущего редактора (`editorText`, `editorDiff`, `decision`) в `ValidationRun` оставались `null`.

Этап `Regeneration` (`src/features/regeneration/`) закрывает разрыв между диагностикой валидации и финальным текстом. После завершения `runValidation` пайплайн запускает отдельный однопроходный этап редактуры: модель бережно устраняет найденные замечания без переписывания поста с нуля, проходит программные Pre-Flight Guards, получает кодовый поабзацный diff с дельтой анти-маркеров и сохраняет результат в самостоятельной таблице `RegenerationRun`. Исходный артефакт `GeneratedPost.body` в БД при этом не перезаписывается, а финальный блок UI и выход `runPipeline` получают улучшенный текст (с автоматическим откатом на G7 при пропуске или сбое).

---

## 2. Где/что уже было

Реализация встроена в существующий пайплайн и максимально переиспользует уже работающие модули и контракты:

- **Стык с валидацией (`src/features/validation/`):**
  - `runValidation` уже возвращал `verdict` и `summary: ValidationSummary` (с отсортированным по `[P1]..[Pn]` списком замечаний). В `synthesizer` проброшено вычисление `agreedByBoth` кодом из `CheckerIssue.agreedByBoth` (выставляется в `steps/checkers/dedup.ts`) и меж-чекерного пересечения.
  - Из `Validation/steps/analyst/metrics.ts` переиспользуются `numberParagraphs` (`[P1]..[Pn]`) и `splitParagraphs` (единая разбивка на абзацы).
  - Из `Validation/steps/checkers/compliance/input.ts` напрямую переиспользуется загрузчик `loadGuardrails()` — дублировать запрос к `PromptGenerationsFiles` не потребовалось.
- **Стык с генерацией и общими хелперами (`src/shared/`, `src/scripts/chunking/`):**
  - `splitAnchorFromBundle(bundleBody)` из `src/shared/lib/prompt-sections.ts` выделяет неизменяемый префикс якоря до маркера `ANCHOR_MARKERS.end`.
  - Нормализация числовых токенов (`stripNoisyDigitSources`, `numberTokens`) вынесена из `cleaner/guard.ts` в общий модуль `src/shared/lib/number-tokens.ts` и используется обоими гвардами (`cleaner` и `regeneration`).
  - Загрузка `BEST`-эталонов опирается на таблицу `Chunk` (`type = "best"`) и регулярку снятия мета-шапки `BODY_MARKER_RE` из `src/scripts/chunking/best/config.ts`.
  - Подсчёт дельты анти-маркеров переиспользует детерминированный детектор `buildMarkerRules` / `detectMarkers` (`src/scripts/chunking/lib/markers/regex-markers.ts`) и пути словарей `MARKER_REFERENCES` (`src/scripts/chunking/best/llm-validating/config.ts`).
- **LLM-транспорт и реестр моделей:**
  - `chatWithFallback` (`src/shared/lib/llm/llm.ts`) уже поддерживает профиль `gemini` через `AsyncLocalStorage` (`GEMINI_PROFILE_CASES`) и маршрутизацию провайдеров из `MODEL_REGISTRY` (`src/config/model-registry.ts`). Добавление кейса `"regenerator"` автоматически включило обе ветки (`Base` и `Gemini`).
- **Оркестратор, учёт цен и UI ленты:**
  - `runPipeline` (`src/features/pipeline/index.ts`), учёт цен `PipelineRun.costs` (`recordPipelineRunCost` / `COST_STEPS`) и SSE-стрим без цен в событиях.
  - Компонент `StepBlock` (`src/features/pipeline-run/ui/StepBlock.tsx`) уже обеспечивает сворачивание, отображение цены шага и `DownloadButton` — новый блок `RegenerationBlock` встроен внутрь него.
  - Слой `/compare` (`run-from-db.ts`, `from-db.ts`, `CompareRunCard.tsx`) уже собирает прогоны из БД в ту же view-модель `RunState`.

---

## 3. Архитектура

### Структура модулей

```
src/features/regeneration/
├── index.ts                     — оркестратор runRegeneration (1 проход, дедлайн, retry, fail-safe)
├── config/regeneration.config   — имя промпта, 3 BEST ID, 128k токенов, температуры, пороги deep/длины
├── types/regeneration.types     — контракты входа/выхода, diff, DI-зависимостей и записи в БД
├── lib/
│   ├── loaders.ts               — чтение Regeneration_Prompt, GUARDRAILS, 3 BEST-чанков и словарей маркеров
│   └── persist-regeneration.ts  — запись RegenerationRun с защитой от P2025 (удалённый PipelineRun)
└── steps/
    ├── input.ts                 — выбор режима (surgical | deep) и правила бандла/якоря
    ├── prompt.ts                — сборка system + user сообщений для LLM
    ├── parse.ts                 — извлечение чистого текста из XML <regenerated_post>
    ├── guard.ts                 — 4 Pre-Flight гварда (форма, факт правки, длина ±35%, Number-Lock)
    └── diff.ts                  — поабзацный LCS-diff, счётчики, дельта anti-маркеров и usedFiles

Точки интеграции вне фичи:
├── validation/steps/synthesizer — кодовый проброс agreedByBoth в SynthesizedIssue
├── pipeline/{index,events,types,lib/pipeline-run} — запуск после validation, cost, SSE regenerated, finalBody
├── app/api/regeneration/route   — GET ?pipelineRunId= (последний RegenerationRun)
└── pipeline-run/{config,model,api,server,ui} — шаг regeneration в сторе, SSE, RegenerationBlock и /compare
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `runRegeneration` | Оркестрация одного прохода с ретраями и изоляцией ошибок | `(RunRegenerationInput, RegenerationDeps)` → `Promise<RunRegenerationOutput>` | Вызывает загрузчики, `prepareRegenerationInput`, `chatWithFallback`, `parseRegeneratedPost`, `checkRegenerationGuards`, `computeRegenerationDiff`, `saveRegenerationRun` |
| `selectRegenerationMode` / `prepareRegenerationInput` | Выбор режима `surgical`/`deep` и выбор фактуры (`full`/`anchor`/`none`) | параметры поста, `verdict`, `issues`, `bundleContext`, `bestExamples` → `PreparedRegenerationInput` | Использует `splitAnchorFromBundle` |
| `buildRegenerationMessages` | Формирование промпта (`system` + `user`) и блока ошибки при retry | `(PreparedRegenerationInput, systemPrompt, guardrails, lastError)` → `ChatMessage[]` | Использует `numberParagraphs` |
| `parseRegeneratedPost` | Строгий разбор XML `<regenerated_post>...</regenerated_post>` | `raw: string` → `ParseRegeneratedResult` | Чистая функция |
| `checkRegenerationGuards` | Проверка чистоты формы, факта правки, длины `±35%` и `Number-Lock` | параметры исходного/нового текста, `issues`, `factContext` → `RegenerationGuardResult` | Использует `numberTokens` (`src/shared/lib/number-tokens.ts`) |
| `computeRegenerationDiff` | LCS-diff по абзацам, сводные метрики, дельта `antiCount`, список файлов | `{ oldText, regeneratedText, markerRules, usedFiles }` → `RegenerationDiff` | Использует `splitParagraphs`, `detectMarkers` |
| `loadRegenerationPrompt` / `loadBestExamples` | Загрузка промпта из `PromptGenerationsFiles` и 3 `BEST` из `Chunk` | `ids?` → `{ text, version }` / `BestExample[]` | Prisma (`promptGenerationsFiles`, `chunk`), `BODY_MARKER_RE` |
| `saveRegenerationRun` | Персист результата (`done`/`skipped`/`failed`) в `RegenerationRun` | `PersistRegenerationInput` → `Promise<string \| null>` | Prisma (`regenerationRun`), `pillarToPostType`, `isMissingParentError` |
| `GET /api/regeneration` | Отдача последней записи `RegenerationRun` на фронт | `?pipelineRunId=` → `{ regeneration \| null }` | Prisma (`regenerationRun`) |
| `fetchRegeneration` / `store.ts` / `RegenerationBlock` | Догрузка данных по SSE `regenerated`, нормализация и рендер шага | SSE `regenerated` → `RegenerationData` в `RunState` | `GET /api/regeneration`, `RunCard`, `CompareRunCard` |

### Жизненный цикл статусов `RegenerationRun.status`

```
validation.summary отсутствует или issues.length === 0
    └──► status: "skipped" (LLM не вызывается, mode: null, regeneratedText: null, diff: null, cost: 0)

validation.summary.issues.length > 0
    ├──► валидный XML + все Pre-Flight Guards пройдены (попытка 1..3)
    │       └──► status: "done" (regeneratedText + diff + cost; попадает в FinalBlock)
    └──► ошибка загрузчика / дедлайн / исчерпаны 3 попытки гвардов/XML
            └──► status: "failed" (regeneratedText: null, diff: null, накопленный cost; откат на G7)
```

`PipelineRun.status` не меняется и остаётся `"generated"` после G7 (совместимость с `from-db.ts` и `/compare`).

---

## 4. Реализация

### 4.1. Проброс `agreedByBoth` из валидации

Перегенератору критично различать подтверждённые проблемы (согласие обеих моделей x2-ансамбля или совпадение разных чекеров) и одиночный мягкий сигнал. Поле вычисляется кодом без изменения промпта синтезатора:

- В `PreparedSynthesizerIssue` добавлено `agreedByBoth?: boolean`, в `SynthesizedIssue` — обязательное `agreedByBoth: boolean` (`src/features/validation/Validation/steps/synthesizer/types.ts`).
- `prepareSynthesizerInput` переносит `agreedByBoth: Boolean(issue.agreedByBoth)` из `CheckerIssue`.
- Итоговое правило применено в трёх местах — в `validateSynthesizerAnswer`, `buildFallbackSummary` и fast-path `N === 1` (`synthesizer/index.ts`):

```ts
// src/features/validation/Validation/steps/synthesizer/validate.ts
const agreedByBoth =
  sourceEntries.some((e) => e.agreedByBoth === true) || checkers.length >= 2;
```

Для fast-path `N === 1` (единственное замечание, дублей нет) выставляется `Boolean(only.agreedByBoth)`. На фронте `normalizeSummary` (`src/features/pipeline-run/api/validation.ts`) сохраняет это поле в `SynthesizedIssueView`.

### 4.2. Конфигурация и основные контракты

```ts
// src/features/regeneration/config/regeneration.config.ts
export const REGENERATION_PROMPT_FILE = "Regeneration_Prompt";
export const GUARDRAILS_FILE = "GUARDRAILS";
export const REGENERATOR_BEST_EXAMPLE_IDS = ["BEST-0003", "BEST-0022", "BEST-0010"] as const;
export const REGENERATOR_MAX_TOKENS = 128000;
export const REGENERATOR_STEP_TIMEOUT_MS =
  Number(process.env.REGENERATOR_STEP_TIMEOUT_MS) || 10 * 60 * 1000;
export const REGENERATOR_TEMPERATURES = { surgical: 0.3, deep: 0.45 } as const;
export const REGENERATOR_DEEP_ISSUES_THRESHOLD = 5;
export const REGENERATOR_MAX_LEN_DELTA = 0.35;
```

```ts
// src/features/regeneration/types/regeneration.types.ts
export interface RunRegenerationInput {
  pipelineRunId: string | null;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  oldText: string;
  verdict: ValidationVerdict | null;
  summary: ValidationSummary | null;
  bundleContext?: string | null;
  markerRules?: MarkerRule[];
}

export interface RunRegenerationOutput {
  regenerationRunId: string | null;
  status: RegenerationStatus; // "done" | "skipped" | "failed"
  mode: RegenerationMode | null; // "surgical" | "deep"
  usedFullBundle: boolean;
  oldText: string;
  regeneratedText: string | null;
  diff: RegenerationDiff | null;
  inputIssues: SynthesizedIssue[];
  bestExampleIds: string[];
  model: string | null;
  promptVersion: string | null;
  cost: number;
  attempts: number;
  error: string | null;
}
```

Все внешние зависимости (`chat`, загрузчики промпта/guardrails/эталонов/маркеров и `persistRegenerationRun`) инжектируются через `RegenerationDeps`.

### 4.3. Загрузка данных из других систем (`lib/loaders.ts`)

- **`loadRegenerationPrompt()`** читает запись `name = "Regeneration_Prompt"` из таблицы `PromptGenerationsFiles` (не из `ValidationFiles`). Промпт сидится через `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` (`--only=Regeneration_Prompt`, текущая версия в БД — `v1`). На сборку G1 это не влияет, так как G1 читает только `SECTION_SOURCES`.
- **`loadGuardrails()`** реэкспортируется из `compliance/input.ts` и читает полный `GUARDRAILS` из `PromptGenerationsFiles`.
- **`loadBestExamples(ids)`** запрашивает `prisma.chunk.findMany({ where: { type: "best", id: { in: [...ids] } }, select: { id: true, text: true, pillar: true } })`, снимает мета-шапку по `BODY_MARKER_RE` и восстанавливает строгий порядок `["BEST-0003", "BEST-0022", "BEST-0010"]`. Фактически загруженные ID пишутся в `RegenerationRun.bestExampleIds`.
- **`loadRegenerationMarkerRules()`** собирает regex-правила из четырёх словарей `MARKER_REFERENCES` (`fear`, `bio`, `emotional`, `anti`). Если загрузка словарей не удалась, оркестратор деградирует до `[]`, не роняя шаг.

### 4.4. Выбор режима и условная подача бандла (`steps/input.ts`)

```ts
// src/features/regeneration/steps/input.ts
export function selectRegenerationMode(
  verdict: ValidationVerdict | null,
  issues: readonly SynthesizedIssue[],
): RegenerationMode {
  if (verdict === "fail") return "deep";

  const seriousCount = issues.filter(
    (i) => i.severity === "high" || i.severity === "medium" || i.agreedByBoth,
  ).length;
  if (seriousCount >= REGENERATOR_DEEP_ISSUES_THRESHOLD) return "deep";

  if (issues.some((i) => i.checkers.includes("structure") && i.severity === "medium")) return "deep";
  if (issues.some((i) => i.checkers.includes("ai_tells") && i.severity === "high")) return "deep";

  return "surgical";
}
```

Правило контекста фактуры в `prepareRegenerationInput`:

- `hasGroundednessIssues = issues.some((i) => i.checkers.includes("groundedness"))`.
- `needsFullBundle = hasGroundednessIssues || mode === "deep"`.
- Если `bundleContext` пустой/не передан → `contextKind = "none"`, `contextText = null`, `usedFullBundle = false`.
- Если `needsFullBundle === true` → передаётся весь `bundleContext` (`contextKind = "full"`, `usedFullBundle = true`). В режиме `deep` полный бандл идёт обязательно даже при 0 замечаний `groundedness`, поскольку модель получает право заметно перестраивать блоки и переходы.
- Единственный случай подачи **только якоря** (`contextKind = "anchor"`, `usedFullBundle = false`) — режим `surgical` **и** 0 замечаний `groundedness`: из `bundleContext` через `splitAnchorFromBundle` берётся `anchorPrefix`. Если маркеры якоря в строке отсутствуют (`anchorPrefix` пустой), срабатывает защитный откат на полный `bundleContext` (`usedFullBundle = true`).

Список `issues` передаётся в исходном порядке синтезатора (сверху вниз `P1 → Pn`) без искусственных ярлыков `MUST`/`OPTIONAL`.

### 4.5. Что именно летит в промпт (`steps/prompt.ts` + `Regeneration_Prompt.md`)

`buildRegenerationMessages` собирает два сообщения:

1. **`system`:** текст `Regeneration_Prompt` (из `PromptGenerationsFiles`) + разделитель `\n\n---\n\n` + полный текст `GUARDRAILS`.
   - `Regeneration_Prompt.md` задаёт: роль выпускающего редактора канала (аудитория 40–65), жёсткие инварианты (сохранение главной мысли, сюжета, угла и проверенных фактов), принцип правки («упростить или вырезать и сшить соседние фразы/абзацы, а не приукрашивать»), описание всех пяти чекеров (`groundedness`, `compliance`, `structure`, `ai_tells`, `voice_tone`) сразу в порядке приоритета, разбор ансамбля ×2 и веса полей `agreedByBoth`/`severity` (включая базу для решения по одиночным `low`), 10 правил анти-ИИ предохранителя, правила обращения с `BEST`/бандлом/якорем и строгий XML-формат `<regenerated_post>...</regenerated_post>`.
2. **`user`** (секции строго в этом порядке):
   1. **Метаданные и режим:** `Пиллар`, `Тема`, `Формат` + динамическая инструкция для `surgical` (точечная правка + соседние абзацы целиком для сшивки) или `deep` (перестройка связок и проблемных блоков при сохранении фактов).
   2. **Примеры живости речи** (если загружены `BEST`-эталоны): 3 текста с пометкой, что факты и сюжет отсюда брать запрещено.
   3. **Условный блок фактуры:** либо «Полный бандл (источник истины по фактам, цифрам и условиям)», либо «Якорь поста (основа структуры; факты из других чанков бандла в посте не трогать)» с явным запретом удалять/менять факты из доноров, либо блок опускается при `contextKind === "none"`.
   4. **Исходный пост:** `numberParagraphs(oldText)` с префиксами `[P1]..[Pn]`.
   5. **Замечания валидации (сверху вниз по абзацам):** JSON-массив объектов `{ paragraph, quote, checkers, severity, agreedByBoth, reason }` (без `claimId`, т.к. реестр `claims[]` аналитика перегенератору не передаётся; в `RegenerationRun.inputIssues` исходный снапшот сохраняется целиком).
   6. **Ошибка предыдущей попытки** (только при `attempt > 1`): точный текст отказа XML-парсера или Pre-Flight Guard.

### 4.6. Оркестратор, вызов LLM, парсинг и Pre-Flight Guards

В `runRegeneration` (`src/features/regeneration/index.ts`):

- При `!input.summary || issues.length === 0` LLM не вызывается: сразу пишется `RegenerationRun` со `status: "skipped"` и `cost: 0`.
- Иначе параллельно загружаются промпт, `GUARDRAILS`, 3 `BEST` и правила маркеров, затем внутри `withStepDeadline(REGENERATOR_STEP_TIMEOUT_MS, ...)` выполняется цикл до `RETRY_DEFAULTS.validateAttempts` (3 попытки).
- Вызов модели идёт через `chatWithFallback` с `case: "regenerator"`, **без** `responseFormat: { type: "json_object" }`, `maxTokens: 128000`, `temperature: 0.3` (`surgical`) или `0.45` (`deep`):
  - в профиле `Base`: `DEEPSEEK_1214` (`anyscale` → `modelrun/fp4`) → `DEEPSEEK` (`sail-research` → `cohere`) → `GLM` (`wafer/us` → `pareto-inference/nvfp4`);
  - в профиле `Gemini` (`GEMINI_PROFILE_CASES` включает `"regenerator"`): цепочка `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` с `reasoningEffort: "high"` (автоматически, т.к. в `llm.ts` `"medium"` только для `"drafts"`) и `GEMINI_STREAM_TTFT_MS = 120_000`.
- **Парсинг (`steps/parse.ts`):** `parseRegeneratedPost` проверяет все вхождения `/<regenerated_post>([\s\S]*?)<\/regenerated_post>/gi` через `matchAll` и делает `trim()`. Отсутствие тега, наличие `> 1` тега или пустое содержимое уходят на retry.
- **Pre-Flight Guards (`steps/guard.ts`):** `checkRegenerationGuards` последовательно проверяет 4 инварианта:
  1. **Чистота формы:** нет префиксов `[P1]..[Pn]` в начале строк (`/^\s*\[P\d+\]/m`), нет markdown-фенсов (`` ``` ``) и явных чат-вводок («Вот исправленный/обновлённый…», «Исправленный текст…», «Конечно/Хорошо/Готово, вот…» — с исключением, если исходный `oldText` сам начинался с такой фразы).
  2. **Факт правки:** если среди `issues` есть хотя бы одно замечание с `severity !== "low"` или `agreedByBoth === true`, нормализованный текст обязан отличаться от `oldText`. Если остались только одиночные `low` (`agreedByBoth === false`), неизменённый текст разрешён.
  3. **Коридор длины:** `Math.abs(regeneratedText.length - oldText.length) / oldText.length <= 0.35` (`±35%`).
  4. **`Number-Lock` (только при `hasGroundednessIssues === false`):** собирается множество разрешённых числовых токенов `numberTokens(oldText) ∪ numberTokens(factContext)` (без URL и `[ID]`-тегов, со склейкой разрядов тысяч и нормализацией `,` → `.`). Любое новое число в `regeneratedText` отклоняет попытку с перечислением выдуманных токенов. При наличии `groundedness`-замечаний гвард отключается, чтобы редактор мог исправлять неверные цифры по бандлу.

### 4.7. Расчёт кодового diff (`steps/diff.ts`)

```ts
// src/features/regeneration/steps/diff.ts
export function computeRegenerationDiff(params: {
  oldText: string;
  regeneratedText: string;
  markerRules: MarkerRule[];
  usedFiles: UsedPromptFile[];
}): RegenerationDiff
```

Механика работы:

1. `oldText` и `regeneratedText` разбиваются на абзацы через `splitParagraphs`.
2. Матрицей динамического программирования (`dp`) вычисляется **LCS (наибольшая общая подпоследовательность)** по точному равенству строк абзацев. Восстанавливается последовательность операций `equal` / `remove` / `add`. Это гарантирует, что вставка или удаление абзаца не сдвигает весь хвост поста в ложные `modified`.
3. Все смежные серии `remove` и `add` между `equal`-якорями схлопываются попарно:
   - пары `min(removed.length, added.length)` становятся `status: "modified"` (`before` и `after`);
   - остаток `removed` → `status: "removed"` (`after: null`);
   - остаток `added` → `status: "added"` (`before: null`);
   - `equal` → `status: "unchanged"` (`before === after`).
4. Вычисляются сводные поля:
   - `changedParagraphs`: число элементов с `status !== "unchanged"`;
   - `totalParagraphs`: `paragraphs.length`;
   - `editRatio`: `changedParagraphs / totalParagraphs` (округление до 4 знаков);
   - `lenBefore` / `lenAfter`: длина строк в символах;
   - `antiCountBefore` / `antiCountAfter`: количество distinct-совпадений `detectMarkers(text, markerRules).anti.length`;
   - `usedFiles`: `[{ name: "Regeneration_Prompt", version }, { name: "GUARDRAILS", version }]`.

Результат сериализуется в `RegenerationRun.diff` (JSON) и используется на фронте без дополнительных запросов к таблице промпт-файлов.

### 4.8. Схема БД и хранение

Миграция `prisma/migrations/20261219224500_add_regeneration_run/migration.sql` (применена вручную через `pg` по протоколу `docs/DB_MIGRATIONS.md`):

- из `ValidationRun` удалены неиспользуемые колонки `editorText`, `editorDiff`, `decision`;
- на `PipelineRun` добавлена связь один-ко-многим `regenerations RegenerationRun[]`;
- создана таблица `RegenerationRun`:

Путь: `prisma/schema.prisma`

```prisma
model RegenerationRun {
  id              String   @id @default(cuid())
  pipelineRunId   String?
  type            PostType
  status          String
  mode            String?
  usedFullBundle  Boolean  @default(false)
  oldText         String
  regeneratedText String?
  diff            Json?
  inputIssues     Json
  bestExampleIds  Json?
  model           String?
  promptVersion   String?
  cost            Float?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  run PipelineRun? @relation(fields: [pipelineRunId], references: [id], onDelete: Cascade)

  @@index([type, createdAt])
  @@index([pipelineRunId])
  @@index([createdAt])
}
```

Поля `error` в таблице нет намеренно: текст ошибки шага живёт в логе и в SSE-событии `regenerated`.

### 4.9. Интеграция в пайплайн, API и клиент `pipeline-run` + `/compare`

- **`runPipeline` (`src/features/pipeline/index.ts`):**
  - Запускает `doRegeneration` (DI через `PipelineDeps.runRegeneration`) только если `validation && !validation.error && validation.summary`.
  - В изолированном `try/catch` передаёт `oldText: gen.body`, `verdict: validation.verdict`, `summary: validation.summary`, `bundleContext: bundle.context`, пишет цену в `recordCost(runId, "regeneration", regeneration.cost)` (`"regeneration"` добавлен в `RunStep`, `CostStep` и `COST_STEPS`) и эмитит `RegeneratedEvent` (без поля `cost`):
    `{ type: "regenerated", runId, status, mode, model, hasText, error }`.
  - Финальное тело поста для `DoneEvent.body` и `PipelineOutput.result.body`:
    `regeneration?.status === "done" && regeneration.regeneratedText?.trim() ? regeneration.regeneratedText : gen.body`.
- **HTTP API (`src/app/api/regeneration/route.ts`):** `GET /api/regeneration?pipelineRunId=<id>` возвращает последнюю запись `RegenerationRun` (`orderBy: { createdAt: "desc" }, take: 1`) в виде `{ regeneration }`.
- **Клиент `pipeline-run` и `/compare`:**
  - `"regeneration"` добавлен в `STEP_ORDER` (между `"validation"` и `"final"`), `STEP_LABELS`, `StepId`, `StepCosts` и `COST_KEYS` (`api/costs.ts`).
  - В `store.ts` событие `validated` (при отсутствии `error`) переводит шаг `regeneration` в `"active"`; событие `regenerated` переводит `regeneration` в `"done"` (или `"error"` при `status === "failed"`), активирует `"final"` и ставит `fetchState: "loading"`.
  - В `api/sse.ts` при получении `regenerated` запускается `fetchRegeneration(runId)` с ретраями (`REGEN_FETCH_ATTEMPTS = 3`, `REGEN_FETCH_RETRY_MS = 600` из `pipeline-run/config/index.ts`), заполняющий `steps.regeneration` через `setRegenerationData` с сохранением `error` из SSE.
  - `RegenerationBlock` (`ui/blocks/RegenerationBlock.tsx`) встроен в `RunCard` и `CompareRunCard` внутри `StepBlock`: вверху слева выводит использованные промпт-файлы с версиями (`diff.usedFiles`), бейджи `bestExampleIds`, `mode`, «полный бандл»/«только якорь» и `model`; вверху справа — цену и `status`; в центре — двухколоночное сравнение `oldText` и `regeneratedText`; внизу — сводные счётчики diff и поабзацные изменения.
  - В `/compare` `getRunFromDb` (`server/run-from-db.ts`) подтягивает `regenerations: { orderBy: { createdAt: "desc" }, take: 1 }` и добавляет секцию `--- REGENERATION ---` в текстовый дамп `serializeRunForCompare`. В `runFromDbToCompare` (`model/from-db.ts`) восстанавливается `steps.regeneration`, а `steps.final.body` при успешной перегенерации отображает `regeneratedText`.

---

## 5. Потоки данных

### Живой прогон (`POST /api/pipeline/run`)

```
runPipeline(pillar, deps)
    ↓ G1–G7 сохраняет GeneratedPost.body (неизменный артефакт), статус PipelineRun = "generated"
    ↓
doValidation(...) → { verdict, summary (issues[] с agreedByBoth), error }
    ├── SSE: validated (без error) → фронт переводит шаг regeneration в active
    ↓ (если !validation.error && validation.summary)
doRegeneration({ pipelineRunId, pillar, topic, format, oldText: gen.body, verdict, summary, bundleContext })
    ├── issues.length === 0 → saveRegenerationRun(status: "skipped") → выход без LLM
    └── issues.length > 0:
          ├── Promise.all: loadRegenerationPrompt + loadGuardrails + loadBestExamples(3) + loadRegenerationMarkerRules
          ├── prepareRegenerationInput → mode ("surgical"|"deep"), contextKind ("full"|"anchor"|"none")
          ├── цикл attempt 1..3 (внутри withStepDeadline 10 мин):
          │     ├── buildRegenerationMessages(prepared, prompt, guardrails, lastError)
          │     ├── chatWithFallback(case: "regenerator", temp 0.3|0.45, maxTokens: 128000)
          │     ├── parseRegeneratedPost(llm.text) → <regenerated_post>
          │     └── checkRegenerationGuards(форма, факт правки, длина ±35%, Number-Lock)
          ├── computeRegenerationDiff(oldText, regeneratedText, markerRules, usedFiles)
          └── saveRegenerationRun → запись в RegenerationRun (done | failed)
    ↓
runPipeline:
    ├── recordCost(runId, "regeneration", regeneration.cost) → PipelineRun.costs.regeneration
    ├── SSE: regenerated { status, mode, model, hasText, error } (без cost)
    │     └── фронт (api/sse.ts):
    │           ├── fetchRunCosts(runId) → GET /api/pipeline/run?id=
    │           └── fetchRegeneration(runId) → GET /api/regeneration?pipelineRunId= → setRegenerationData
    └── SSE: done { title, body: finalBody } → FinalBlock получает regeneratedText (или gen.body при skipped/failed)
```

### Просмотр и сравнение из БД (`/compare`, `GET /api/runs/[id]` и `POST /api/compare`)

```
getRunFromDb(id)
    ├── prisma.pipelineRun.findUnique(..., include: { regenerations: { orderBy: desc, take: 1 } })
    ├── для /compare UI: runFromDbToCompare(raw)
    │     ├── normalizeRegeneration(raw.regeneration) → steps.regeneration (null у старых прогонов → status "pending")
    │     ├── normalizeCosts(raw.costs) → costs.regeneration
    │     └── steps.final.body = regeneration?.status === "done" ? regeneration.regeneratedText : raw.post.body
    └── для AI-сравнения: serializeRunForCompare(run) → добавляет секцию "--- REGENERATION ---"
```

---

## 6. Граничные случаи и обработка ошибок

- **Ноль замечаний валидации (`!summary || summary.issues.length === 0`):** LLM не вызывается, создаётся запись `RegenerationRun` со `status: "skipped"`, `regeneratedText: null`, `diff: null`, `cost: 0`; в `FinalBlock` идёт исходный `gen.body`.
- **Ошибка валидации (`validation.error !== null` или нет `summary`):** `doRegeneration` в `runPipeline` не запускается; в `store.ts` при `validated` с `error` шаг `regeneration` остаётся в `"pending"`, а при `done` любой зависший `"active"` закрывается.
- **Промпт не засижен в БД / таймаут / сетевой сбой / исчерпаны 3 попытки гвардов или XML:** `runRegeneration` перехватывает ошибку, сохраняет `RegenerationRun` со `status: "failed"`, `regeneratedText: null`, `diff: null` и накопленной стоимостью выполненных попыток, и возвращает отчёт без `throw`. В `runPipeline` поверх стоит второй изолированный `try/catch` — пайплайн не падает, `GeneratedPost` и `ValidationRun` не теряются, `FinalBlock` получает `gen.body`, а текст ошибки уходит в SSE `regenerated.error` и отображается баннером в `RegenerationBlock`.
- **Только мягкие одиночные замечания (`severity: "low"` и `agreedByBoth === false`):** перегенерация запускается, но гвард «факт правки» не требует обязательного изменения текста — модель имеет право оставить живую формулировку без правки.
- **Гвард `Number-Lock` при `groundedness`:** если есть хотя бы одно замечание от `groundedness`, `Number-Lock` отключается, чтобы редактор мог исправлять неверные числа по полному бандлу. Когда `groundedness`-замечаний нет, любые числа вне объединения `oldText ∪ factContext` отклоняются на retry.
- **Пустой `bundleContext` или бандл без маркеров якоря:** при отсутствии `bundleContext` (например, изолированный тест) блок фактуры опускается без ошибки, а `Number-Lock` сверяет числа только против `oldText`. Если `bundleContext` передан в режиме `surgical` без `groundedness`, но не содержит `ANCHOR_MARKERS.end`, система отдаёт его целиком (`usedFullBundle: true`), чтобы не потерять фактуру.
- **Гонка записи перед `GET /api/regeneration`:** `fetchRegeneration` делает до 3 попыток с нарастающей задержкой (`600ms * attempt`), аналогично `fetchValidationPassport`. Если запись не найдена, блок показывает сообщение об ошибке догрузки без поломки карточки.
- **Удалённый родительский `PipelineRun`:** `saveRegenerationRun` перехватывает `isMissingParentError` (`P2003`/`P2025`), логирует предупреждение и возвращает `null`, не роняя завершение прогона.
- **Старые прогоны в БД без `RegenerationRun`:** в `runFromDbToCompare` отсутствие `raw.regeneration` переводит `stepStatus.regeneration` в `"pending"`, `FinalBlock` показывает `raw.post.body`, старые прогоны на `/compare` открываются без ошибок.
