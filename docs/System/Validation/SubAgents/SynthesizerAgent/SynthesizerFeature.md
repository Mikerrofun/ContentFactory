---

**Дата:** 16.12.2026
**Теги:** #features #validation #synthesizer

---

## 1. Зачем

На этапе валидации после главного аналитика (`analyst`) параллельно работают пять субагентов-чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) в режиме x2-ансамбля: каждый чекер выполняет два прогона на разных моделях, а код складывает их находки в `ValidationRun.checks[]`. Из-за этого по итогам раунда в `checks[]` накапливаются:
- дубли одного и того же замечания от двух моделей внутри одного чекера;
- пересечения разных чекеров, указывающих на один и тот же фрагмент текста с разных сторон (например, `ai_tells` и `voice_tone`);
- внутренние ссылки на номера правил, пунктов и маркеров чекеров, которые следующий этап редактуры не знает.

Агент-синтезатор (`synthesizer`) собирает все замечания раунда из `checks[]` в единый структурированный отчёт `ValidationRun.summary`: объединяет дубли и пересечения без потери обоснований и без директив к правке, отсеивает только очевидные буквальные галлюцинации (с жёстким запретом отбрасывать `groundedness`) и гарантирует кодом 100% покрытие входных замечаний.

---

## 2. Где/что уже было

Новая логика опирается на существующую инфраструктуру этапа валидации и не требует миграций БД:
- **Схема БД (`prisma/schema.prisma`):** в модели `ValidationRun` уже существовали колонки `summary Json?` и `progress Json?`.
- **Разбивка и привязка цитат:** переиспользуются `splitParagraphs` (`src/features/validation/Validation/steps/analyst/metrics.ts`) для нумерации абзацев `[P1]..[Pn]` и `buildQuoteIndex` / `resolveQuote` (`src/features/validation/Validation/steps/analyst/validate.ts`) для дословной верификации цитат в тексте поста.
- **Загрузка промптов и LLM:** загрузка системного промпта использует `loadValidationFile` (`src/features/validation/lib/load-validation-files.ts`) и таблицу `ValidationFiles`; вызовы модели идут через `chatWithFallback` (`src/features/generation/BodyGeneration/lib/llm.ts`) с встроенным `withRetry` и реестром `MODEL_REGISTRY` (`src/config/model-registry.ts`); извлечение JSON — через `extractJsonObject` (`src/shared/lib/extract-json.ts`); лимит попыток — `RETRY_DEFAULTS.validateAttempts`.
- **Оркестратор и прогресс:** шаг встроен в `runValidation` (`src/features/validation/Validation/index.ts`), использует `withStepDeadline`, `updateValidationRunProgress`, `saveValidationRun` и SSE-событие `validation_step`.

---

## 3. Архитектура

### Структура модулей

```
Validation / Synthesizer
├── Orchestration (Validation/index.ts) — запуск после чекеров под дедлайном, прогресс, SSE, учёт цены
├── Step Runner (synthesizer/index.ts)   — fast-path (0/1), retry-цикл, перехват отказов
├── Input Prep (synthesizer/input.ts)    — сбор из checks[], привязка к [Pn]/charStart, сортировка, I1..In
├── Validator (synthesizer/validate.ts)  — проверка схемы, цитат, severity, запрета groundedness, Loss-Check
├── Fallback (synthesizer/fallback.ts)   — детерминированная группировка при отказе LLM (degraded: true)
├── Persistence & Events                 — ValidationRun.summary, VALIDATION_PROGRESS_STEPS, ValidationStepId
└── Frontend SubSteps (pipeline-run)     — отображение подэтапа synthesizer в ленте валидации
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `prepareSynthesizerInput` | Собирает, привязывает к `[Pn]` и сортирует замечания | `(text, checks[])` → `PreparedSynthesizerIssue[]` | `splitParagraphs` |
| `buildSynthesizerUserMessage` | Формирует `user`-сообщение с `[P1]..[Pn]` и `inputIssues` | `(text, items, lastError)` → `string` | `splitParagraphs` |
| `validateSynthesizerAnswer` | Валидирует JSON-ответ LLM и выполняет Loss-Check | `(raw, text, pCount, items, quoteIndex?)` → `SynthesizerValidation` | `buildQuoteIndex`, `resolveQuote` |
| `buildFallbackSummary` | Собирает детерминированную сводку при отказе LLM | `(items, meta)` → `ValidationSummary` | `SYNTHESIZER_CHECKER_PRIORITY` |
| `synthesizeValidation` | Оркестрирует fast-path, ретраи и fallback | `(SynthesizerInput, SynthesizerDeps)` → `Promise<ValidationSummary>` | `loadValidationFile`, `extractJsonObject` |
| `runValidation` | Встраивает синтезатор после `computeVerdict(checks)` | `(RunValidationInput, ValidationDeps)` → `Promise<RunValidationOutput>` | `saveValidationRun`, `recordCost`, `onEvent` |

---

## 4. Реализация

### Подготовка входа (`input.ts`)

`prepareSynthesizerInput(text, checks)` разворачивает `issues[]` из всех `CheckerEntry` в фиксированном порядке чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) и привязывает каждую цитату к исходному тексту:
1. `buildParagraphSpans` находит границы каждого абзаца из `splitParagraphs(text)` в исходном `text`.
2. `locateQuote` ищет первое вхождение `quote` (сначала точное, затем регистронезависимое) и определяет `charStart` и первый абзац `P<индекс>`, в котором цитата начинается. Если цитата не найдена, ставится `P1` и `charStart = 0`.
3. Плоский список сортируется по `(paragraphIndex ASC, charStart ASC, claimId ASC, checkerId ASC)`, чтобы дубли и пересечения по одному месту шли подряд.
4. После сортировки каждому элементу присваивается временный идентификатор `I1`..`In`.

`buildSynthesizerUserMessage` собирает `user`-сообщение из двух блоков: текст поста с префиксами `[P1]`, `[P2]`, … и JSON-массив `inputIssues` (поля `id`, `paragraph`, `checkerId`, `severity`, опционально `claimId`, `quote`, `reason`). При повторной попытке добавляется блок с текстом ошибки предыдущей попытки. Бандл и паспорт аналитика в синтезатор не передаются.

### Шаг синтезатора (`index.ts`)

```ts
// src/features/validation/Validation/steps/synthesizer/index.ts
export async function synthesizeValidation(
  input: SynthesizerInput,
  deps: SynthesizerDeps = {},
): Promise<ValidationSummary> {
  /* fast-path N === 0 и N === 1 -> retry-цикл до RETRY_DEFAULTS.validateAttempts -> buildFallbackSummary */
}
```

- **Назначение:** единая точка входа шага синтезатора.
- **Системный промпт:** загружается из `ValidationFiles` под именем `Validation_Synthesizer_Prompt` (`SYNTHESIZER_PROMPT_FILE`). В отличие от чекеров, `Validation_SubAgents_Base_Prompt` к синтезатору не добавляется.
- **Fast-path (`N === 0` и `N === 1`):** при `0` замечаний возвращается пустой `ValidationSummary` (`issues: [], dropped: [], model: null, cost: 0, attempts: 0, degraded: false`). При `1` замечании оно упаковывается кодом в `issues[0]` с `sourceIds: ["I1"]`, `checkers: [only.checkerId]`, `cost: 0`, `attempts: 0`. В обоих случаях `chat` не вызывается.
- **Основной цикл (`N >= 2`):** выполняет до `RETRY_DEFAULTS.validateAttempts` попыток. На каждой попытке суммирует `cost`, извлекает JSON через `extractJsonObject`, парсит и передаёт в `validateSynthesizerAnswer`. При ошибке валидации или парсинга `lastError` передаётся в следующее `user`-сообщение.

### Строгая валидация и Loss-Check (`validate.ts`)

```ts
// src/features/validation/Validation/steps/synthesizer/validate.ts
export function validateSynthesizerAnswer(
  raw: unknown,
  sourceText: string,
  paragraphCount: number,
  inputItems: PreparedSynthesizerIssue[],
  quoteIndex?: QuoteIndex,
): SynthesizerValidation
```

Валидатор отклоняет весь ответ целиком (возвращает `{ ok: false, error }`) при любом из нарушений:
- **Верхний уровень:** ответ не объект, либо отсутствует любой из массивов `issues` или `dropped`.
- **Поля `issues[]`:**
  - `paragraph` не соответствует `^P(\d+)$` или выходит за `1..paragraphCount`;
  - `quote` пустая или не привязывается к дословной подстроке `sourceText` через `resolveQuote`;
  - `sourceIds` пустой, содержит неизвестный `id`, дубликат внутри пункта или `id`, уже использованный в другом пункте;
  - `checkers` пустой, содержит дубликаты или как множество не совпадает с множеством `checkerId` входных замечаний из `sourceIds`;
  - `severity` вне `"high" | "medium" | "low"`, ниже максимального `severity` среди `sourceIds`, либо равен `"high"` при отсутствии hard-чекеров (`groundedness`, `compliance`) в `checkers`;
  - `claimId` указан, но отсутствует среди `claimId` входных замечаний из `sourceIds`;
  - `reason` пустой или нестроковый.
- **Поля `dropped[]`:**
  - `sourceId` неизвестен, дублируется или уже присутствует в `issues[]`;
  - `reason` пустой;
  - в `dropped[]` попал любой `sourceId` чекера `groundedness` (жёсткий запрет, так как у синтезатора нет бандла фактов). Код дописывает в каждый объект `SynthesizedDropped` поля `checkerId` и `quote` из входного элемента.
- **Loss-Check:** проверяется, что каждый входной `I1..In` попал ровно один раз либо в `issues[].sourceIds`, либо в `dropped[].sourceId`. Потерянные `id` перечисляются в тексте ошибки для следующей попытки.

### Кодовый fallback (`fallback.ts`)

`buildFallbackSummary(items, meta)` группирует входные замечания по нормализованному ключу цитаты (`quote.replace(/\s+/g, " ").trim().toLowerCase()`). Внутри группы:
- элементы упорядочиваются по `SYNTHESIZER_CHECKER_PRIORITY` (`groundedness`, `structure`, `ai_tells`, `compliance`, `voice_tone`);
- собираются уникальные `checkers[]`, все `sourceIds[]`, первый непустой `claimId` и максимальный `severity`;
- уникальные `reason` склеиваются через `\n`.

Результат возвращается с `dropped: []`, `degraded: true` и текстом причины в `error`.

### Конфигурация, контракты и интеграция

- **Модель и лимиты:** в `src/config/model-registry.ts` добавлен кейс `"synthesizer"` (`primary: DEEPSEEK_1214`, `fallback: DEEPSEEK`, `fallback2: GLM`). В `src/features/validation/Validation/config/validation.config.ts` заданы `SYNTHESIZER_MAX_TOKENS = 128000`, `SYNTHESIZER_STEP_TIMEOUT_MS = 10 * 60 * 1000` и `SYNTHESIZER_CHECKER_PRIORITY`.
- **Оркестратор (`src/features/validation/Validation/index.ts`):** после `computeVerdict(checks)` переводит шаг `"synthesizer"` в `active` (БД + SSE `validation_step`), запускает `synthesizeValidation` внутри `withStepDeadline("synthesizer", SYNTHESIZER_STEP_TIMEOUT_MS, ...)` с `temperature: 0` и `response_format: { type: "json_object" }`, записывает статус `done` и суммирует `synthesizerCost` в общий `cost` шага `"validation"`.
- **Персист и типы (`src/features/validation/lib/persist-validation.ts`, `src/features/validation/Validation/types/validation-flow.types.ts`):** `"synthesizer"` включён в `VALIDATION_PROGRESS_STEPS` и `ValidationStepId` (`src/features/pipeline/events.ts`). `SaveValidationRunInput` принимает `summary?: ValidationSummary | null` и сохраняет его в `ValidationRun.summary` (как при создании, так и при обновлении строки с тем же `inputHash`). В `RunValidationOutput` добавлено поле `summary?: ValidationSummary | null`.
- **Фронтенд (`src/features/pipeline-run/`):** `"synthesizer"` добавлен в `ValidationStepId` (`model/types.ts`), в конец `VALIDATION_STEP_ORDER` и в `VALIDATION_STEP_LABELS` (`"Сводка замечаний · синтезатор"`, `config/index.ts`). Обновление прогресса и отображение подэтапа в `ValidationSubSteps` работают через общий цикл по `VALIDATION_STEP_ORDER`.

```ts
// src/features/validation/Validation/steps/synthesizer/types.ts
export interface ValidationSummary {
  round: number;
  inputCount: number;
  issues: SynthesizedIssue[];
  dropped: SynthesizedDropped[];
  degraded: boolean;
  error: string | null;
  model: string | null;
  cost: number;
  promptVersion: string | null;
  attempts: number;
}
```

---

## 5. Потоки данных

```
runValidation(input, deps)
    ↓ [после analyzeText и Promise.all 5 чекеров + computeVerdict(checks)]
writeProgress("synthesizer", { status: "active" }) + emitStep({ step: "synthesizer", status: "started" })
    ↓
withStepDeadline("synthesizer", SYNTHESIZER_STEP_TIMEOUT_MS)
    ↓
synthesizeValidation({ text, checks, round: 1 }, deps)
    ↓ prepareSynthesizerInput(text, checks) → сортировка по [Pn]/charStart, ID I1..In
    ├── N === 0 → ValidationSummary (issues: [], cost: 0, degraded: false)
    ├── N === 1 → ValidationSummary (issues: [I1], cost: 0, degraded: false)
    └── N >= 2  → loadValidationFile("Validation_Synthesizer_Prompt")
                      ↓ цикл до RETRY_DEFAULTS.validateAttempts
                      ├── chat(system + user[Pn, inputIssues, lastError?]) → extractJsonObject → JSON.parse
                      ├── validateSynthesizerAnswer(...) → при ошибке: next attempt с lastError
                      ├── успех → ValidationSummary (degraded: false, cost, attempts)
                      └── исчерпаны попытки / исключение → buildFallbackSummary (degraded: true)
    ↓
writeProgress("synthesizer", { status: "done", model, cost, promptVersion, error? }) + emitStep("done")
    ↓
persist({ ..., summary, progress }) → запись ValidationRun.summary + ValidationRun.progress
    ↓
recordCost("validation", cost) → возврат RunValidationOutput { ..., summary }
```

---

## 6. Граничные случаи и обработка ошибок

- **Пустой или одиночный вход (`N === 0` или `N === 1`):** LLM не вызывается, `cost = 0`, `attempts = 0`, `model = null`, `promptVersion = null`. Для `N === 1` единственное замечание переносится в `issues[0]` без изменений.
- **Потерянный `sourceId`, дубль или пересечение `issues` и `dropped`:** `validateSynthesizerAnswer` отклоняет весь ответ с точным списком проблемных ID; `synthesizeValidation` передаёт эту диагностику в `lastError` следующей попытки.
- **Попытка отсеять `groundedness` в `dropped[]`:** ответ отклоняется с явным запретом (`Замечания groundedness запрещено переносить в dropped...`) и уходит на retry.
- **Отсутствие `deps.chat` или ошибка загрузки промпта / сети / парсинга на всех попытках:** `synthesizeValidation` не бросает исключение, а возвращает `buildFallbackSummary` с `degraded: true`, непустым `error` и накопленной суммой `cost`.
- **Таймаут шага (`withStepDeadline`):** при превышении `SYNTHESIZER_STEP_TIMEOUT_MS` исключение прерывает шаг синтезатора и пробрасывается из `runValidation` наверх (изолируется `try/catch` пайплайна), как у аналитика и чекеров.
- **Ошибка записи в БД (`persist`):** если `saveValidationRun` выбрасывает исключение после успешного синтеза, `runValidation` всё равно записывает накопленный `cost` через `recordCost` и возвращает `RunValidationOutput` с `summary` и `error`.
