---

**Дата:** 20.12.2026
**Теги:** #features #punctuation #pipeline

---

# Этап орфографии, пунктуации и типографики (`Punctuation`)

## 1. Зачем

До добавления этапа текст после генерации (`G7`) или перегенерации (`Regeneration`) уходил сразу на генерацию заголовка (`Title`) и в финальный вывод с возможными механическими ошибками: опечатками, пропущенными закрывающими запятыми в придаточных и причастных оборотах, лишними пробелами перед знаками препинания и тройными переносами строк. В исходном `docs/System/Validation/plan/ValidationPlan.md` финальный корректор планировался как седьмой субагент внутри этапа валидации.

Фактически корректор реализован как самостоятельный подстраховочный этап конвейера `src/features/punctuation/` (`Этап 2.7` в `prisma/schema.prisma`), который выполняется **всегда** между `regeneration` и `title` — независимо от того, завершилась ли валидация с ошибкой и запускалась ли перегенерация. Этап выполняет один детерминированный микро-проход пробелов и один stateful-цикл LLM-правок в формате Span-Edit JSON под защитой программных гвардов (`dash-guard`, `word-guard`, `Number-Lock`, проверка локальности Левенштейна). Полный текст в БД не дублируется: в `PunctuationRun` сохраняется только `diff` с применёнными правками и метаданные, а обновлённый текст передаётся в `title`, `DoneEvent` и `PipelineOutput` строго в памяти. Любой сбой этапа перехватывается и не роняет пайплайн.

---

## 2. Где/что уже было

Новая функциональность опирается на существующую инфраструктуру и не дублирует общие примитивы:

- **Нумерация и разбиение абзацев (`src/features/validation/Validation/steps/analyst/metrics.ts`):** `numberParagraphs` форматирует текст в `[P1]..[Pn]` для промпта, `splitParagraphs` и `parseParagraphLabel` используются при привязке и валидации правок в `apply-and-guard.ts`.
- **Нормализация числовых токенов (`src/shared/lib/number-tokens.ts`):** `numberTokens()` (вырезающий URL и теги `[ID]` и склеивающий разряды тысяч) переиспользуется в орфографическом `Number-Lock` (`passesOrthographyGuard`).
- **Извлечение JSON и ретраи:** `extractJsonObject` (`src/shared/lib/extract-json.ts`) достаёт первый сбалансированный JSON-объект из ответа модели; лимит раундов берётся из `RETRY_DEFAULTS.validateAttempts` (`3`, `src/shared/lib/net/with-retry.ts`).
- **Хранение и кэширование промпта:** текст корректора лежит в `PromptGenerationsFiles` под именем `Punctuation_Prompt` (файл `docs/Info_ForGeneration/Punctuation_Prompt.md`, сидируется `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts`). Загрузка идёт через `getGenerationFile` (`src/shared/lib/prompt-cache.ts`): внутри `runPipeline` (`runWithPromptCache`) таблица кэшируется на один прогон через `AsyncLocalStorage`, вне прогона выполняется прямой `findUnique`.
- **LLM-транспорт и реестр моделей:** `chatWithFallback` (`src/shared/lib/llm/llm.ts`) маршрутизирует кейс `"punctuation"` через `MODEL_REGISTRY` (`src/config/model-registry.ts`) и автоматически поддерживает профиль `"gemini"` (`GEMINI_PROFILE_CASES`).
- **Оркестратор, учёт цен и UI ленты:** встроено в `runPipeline` (`src/features/pipeline/index.ts`), `PipelineRun.costs` (`recordPipelineRunCost` / `COST_STEPS`), SSE-поток без цен в событиях, `RunCard`, `CompareRunCard` и реконструкцию прогона из БД (`run-from-db.ts`, `from-db.ts`).

---

## 3. Архитектура

### Структура модулей

```
Punctuation
├── Orchestrator (features/punctuation/index.ts)       — дедлайн, цикл stateful-ретраев, накопление правок, откат в failed
├── Config & Prompt (config/*, steps/prompt.ts)        — константы, пороги, загрузка Punctuation_Prompt из БД, сборка сообщений
├── Typography & Reconstructor (shared/lib/punctuation)— идемпотентные regex-правила пробелов и по-раундовое применение diff
├── Parser (steps/parse.ts)                            — extractJsonObject + zod-схема { edits[] }
├── Guard & Applicator (steps/apply-and-guard.ts)      — привязка к [Pn], уникальность, dash-guard, word-guard, Number-Lock, overlap
├── Scoring (steps/score.ts)                           — сводка diff, штрафы по категориям, статус clean | done
├── Persistence & API (lib/persist-punctuation.ts, api)— запись PunctuationRun и GET /api/punctuation
└── Pipeline & UI Integration                          — шаг в runPipeline, SSE punctuated, PunctuationBlock, /compare
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `runPunctuation` | Оркестрация всего шага с дедлайном и graceful degradation | `(RunPunctuationInput, PunctuationDeps?)` → `Promise<RunPunctuationOutput>` | `loadPrompt`, `applyTypographyRules`, `chat`, `parsePunctuationResponse`, `applyAndGuardEdits`, `scorePunctuationEdits`, `persist` |
| `loadPunctuationPrompt` | Чтение актуального промпта из `PromptGenerationsFiles` | `()` → `Promise<{ text: string; version: string }>` | `getGenerationFile("Punctuation_Prompt")` |
| `applyTypographyRules` | Идемпотентная чистка пробелов и пустых строк без LLM | `string` → `TypographyRuleResult` | Общий модуль `src/shared/lib/punctuation/apply-edits.ts` |
| `applyPunctuationEdits` | Реконструкция текста по `applied`-правкам (сначала правила, затем LLM по раундам `1 → N`) | `(baseText, diff?)` → `string` | Вызывается из `apply-and-guard.ts`, `run-from-db.ts`, `from-db.ts` |
| `buildPunctuationMessages` | Сборка `system` + `user` сообщений, включая режим stateful-ретрая | `(workingText, systemPrompt, options?)` → `ChatMessage[]` | `numberParagraphs` |
| `parsePunctuationResponse` | Извлечение и zod-валидация `{ edits: RawLlmPunctuationEdit[] }` | `string` → `ParsePunctuationResult` | `extractJsonObject`, `PunctuationResponseSchema` |
| `applyAndGuardEdits` | Валидация каждой правки на цифры/слова/тире/пересечения и применение валидных | `(textAfterRules, rawEdits, round?)` → `ApplyAndGuardResult` | `splitParagraphs`, `parseParagraphLabel`, `numberTokens`, `applyPunctuationEdits` |
| `scorePunctuationEdits` | Фильтрация только `applied`-правок, расчёт `summary`, `errorCount`, `score`, `status` | `(edits, unresolvedRejected?)` → `PunctuationScoreResult` | Константы штрафов из `punctuation.config.ts` |
| `savePunctuationRun` | Запись строки в `PunctuationRun` без полного текста | `(PersistPunctuationInput, deps?)` → `Promise<string \| null>` | `prisma.punctuationRun.create`, `pillarToPostType`, `isMissingParentError` |

### Статусы этапа

- `clean` — 0 применённых правок (ни от правил, ни от LLM); `errorCount = 0`, `score = 1`, `correctedText = null`.
- `done` — применена хотя бы одна правка (rule и/или llm); `errorCount = punctuation + orthography`, `score` в диапазоне `0..1`, `correctedText` содержит итоговый текст.
- `failed` — не удалось загрузить промпт, либо ни один раунд не завершился чисто и не применил ни одной LLM-правки, либо произошла неперехваченная ошибка; `diff = null`, `errorCount = 0`, `score = null`, `correctedText = null`.

---

## 4. Реализация

### 4.1. Оркестратор `runPunctuation` и stateful-ретраи

```ts
// src/features/punctuation/index.ts
export async function runPunctuation(
  input: RunPunctuationInput,
  deps: PunctuationDeps = {},
): Promise<RunPunctuationOutput>
```

**`runPunctuation(input, deps)`**

- Назначение: запускает бесплатный микро-проход пробелов, затем до `RETRY_DEFAULTS.validateAttempts` (`3`) раундов LLM в рамках общего дедлайна `PUNCTUATION_STEP_TIMEOUT_MS` (`3` мин по умолчанию, переопределяется через env).
- Принимает: `{ pipelineRunId, pillar, text }` и опциональные DI-слоты `PunctuationDeps` (`chat`, `loadPrompt`, `persist`).
- Возвращает: `RunPunctuationOutput` (идентификатор записи в БД, `status`, `correctedText`, `diff`, `errorCount`, `score`, `durationMs`, `model`, `promptVersion`, `cost`, `attempts`, `error`).
- Взаимодействия: вызывает `chatWithFallback` с `case: "punctuation"`, `temperature: PUNCTUATION_TEMPERATURE` (`0`), `maxTokens: PUNCTUATION_MAX_TOKENS` (`16_000`), `responseFormat: { type: "json_object" }` и `AbortSignal` дедлайна.

Ключевая логика цикла ретраев устроена по stateful-паттерну `cleaner`:

```ts
// src/features/punctuation/index.ts
const guarded = applyAndGuardEdits(workingText, parsed.edits, attempt);
if (guarded.appliedEdits.length > 0) {
  workingText = guarded.correctedText;
  accumulatedApplied = [...accumulatedApplied, ...guarded.appliedEdits];
}

unresolvedRejected = guarded.rejectedEdits.length;

if (guarded.rejectedRatio < PUNCTUATION_MAX_REJECTED_RATIO) {
  completed = true;
  break;
}

pendingRejected = guarded.rejectedEdits;
lastError = `отклонено ${guarded.rejectedEdits.length} из ${parsed.edits.length} правок (${Math.round(guarded.rejectedRatio * 100)}%)`;
```

- Валидные правки текущего раунда сразу фиксируются в `workingText` и добавляются в `accumulatedApplied`.
- Если доля отклонённых правок `< 0.3` (`PUNCTUATION_MAX_REJECTED_RATIO`, включая пустой `edits: []`), цикл завершается с `completed = true`.
- Если доля отклонённых `>= 0.3`, на следующий раунд отправляется уже **обновлённый** `workingText` и список только отклонённых правок с кодами и описаниями причин (`pendingRejected`).
- После цикла: если `completed || accumulatedApplied.length > 0`, сохраняются `allApplied = [...ruleEdits, ...accumulatedApplied]` и `unresolvedRejected` из последнего раунда; иначе записывается `status: "failed"`.

Особенности:
- `totalCost` суммирует `llm.cost` по всем успешным ответам LLM, даже если JSON/гварды отклонили правки или итоговый статус оказался `failed`.
- При `status: "clean"` оркестратор возвращает `correctedText: null` (а не исходный текст).

### 4.2. Конфигурация моделей и промпта

В `src/config/model-registry.ts` зарегистрирован кейс `"punctuation"`:
- Основной профиль (OpenRouter): `DEEPSEEK_1214` (`anyscale`, `modelrun/fp4`) → `DEEPSEEK` (`sail-research`, `cohere`) → `GLM` (`wafer/us`, `pareto-inference/nvfp4`).
- Профиль `"gemini"` (`src/shared/lib/llm/llm.ts`): `"punctuation"` включён в `GEMINI_PROFILE_CASES` и маршрутизируется в цепочку `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` с минимальным лимитом `GEMINI_MIN_MAX_TOKENS = 64_000` и `GEMINI_STREAM_TTFT_MS = 120_000`.

Константы из `src/features/punctuation/config/punctuation.config.ts`:
- `PUNCTUATION_MAX_TOKENS = 16_000`
- `PUNCTUATION_TEMPERATURE = 0`
- `PUNCTUATION_STEP_TIMEOUT_MS = Number(process.env.PUNCTUATION_STEP_TIMEOUT_MS) || 3 * 60 * 1000`
- `PUNCTUATION_MAX_REJECTED_RATIO = 0.3`
- Штрафы скоринга `PUNCTUATION_SCORE_PENALTIES`: `orthography: 0.1`, `punctuation: 0.06`, `typography: 0.02`
- Пороги орфографической локальности: `ORTHOGRAPHY_MAX_WORD_COUNT_DELTA = 1`, `ORTHOGRAPHY_MIN_EDIT_DISTANCE_ALLOWANCE = 3`, `ORTHOGRAPHY_MAX_DISTANCE_RATIO = 0.35`

Системный промпт `Punctuation_Prompt` задаёт политику Zero Overcorrection, запрет добавления новых тире, безопасные зоны разговорного стиля, ловушки LLM (ложные вводные, союз «как», общий член в ССП, стык союзов), а также строгий порядок полей JSON: `paragraph`, `find`, `category`, `reason` **до** `replace`.

### 4.3. Микро-проход типографики и общий реконструктор

`src/shared/lib/punctuation/apply-edits.ts` не содержит серверных зависимостей и используется одновременно на бэкенде и при сборке прогона из БД в `/compare`.

`applyTypographyRules(text)` выполняет три строго идемпотентных прохода, записывая `source: "rule"`, `category: "typography"`, `status: "applied"`:
1. Удаление хвостовых пробелов и табов в конце строк (`/[ \t]+(?=\r?\n|$)/g`, `paragraph: "ALL"`).
2. Схлопывание 3 и более переводов строки подряд в один пустой абзац (`\n\n` или `\r\n\r\n`, `paragraph: "ALL"`).
3. Внутри каждого абзаца построчно: удаление пробелов перед `[,.!?:;]` (не в начале строки) и схлопывание двойных/множественных горизонтальных пробелов внутри строки (отступы в начале строк, например для вложенных списков, сохраняются). Тире/дефисы, кавычки и `е/ё` не затрагиваются.

`applyPunctuationEdits(baseText, diff)` восстанавливает итоговый текст:
- Фильтрует `status === "applied"`.
- Если среди применённых есть хотя бы одна правка с `source === "rule"`, повторно прогоняет `applyTypographyRules(baseText)`.
- LLM-правки группирует по `round` (по умолчанию `1`) и применяет раунды строго по возрастанию (`1 → N`).
- Внутри одного раунда и абзаца ищет диапазон через сохранённые `start`/`end` (если срез совпадает с `find`) либо через единственный `indexOf(find)`. Затем сортирует диапазоны по убыванию `start` и применяет с конца абзаца к началу, пропуская случайно пересекающиеся диапазоны.

### 4.4. Сборка сообщений и парсинг ответа

`buildPunctuationMessages(workingText, systemPrompt, options)` (`src/features/punctuation/steps/prompt.ts`) нумерует абзацы через `numberParagraphs` и выбирает один из трёх заголовков `user`-сообщения:
- первичный вызов — базовая инструкция вернуть только JSON `{ edits }`;
- ретрай после отклонённых правок (`rejectedEdits?.length > 0`) — предупреждение, что текст уже обновлён валидными правками, и подробный список только отклонённых позиций с `rejectReason`, `rejectDetail`, `find`, `replace`, `reason`;
- ретрай после ошибки LLM или JSON (`error?.trim()`) — причина ошибки и требование вернуть валидный JSON.

`parsePunctuationResponse(raw)` (`src/features/punctuation/steps/parse.ts`) извлекает объект через `extractJsonObject`, парсит JSON и проверяет схему `PunctuationResponseSchema`:

```ts
// src/features/punctuation/steps/parse.ts
const RawEditSchema = z.object({
  paragraph: z.string().trim().min(1),
  find: z.string().min(1),
  category: z.enum(["punctuation", "orthography"]),
  reason: z.string().trim().min(1),
  replace: z.string(),
});
```

Допускается пустая строка в `replace` (удаление лишнего знака), но `paragraph`, `find` и `reason` не могут быть пустыми.

### 4.5. Валидация и программные гварды (`apply-and-guard.ts`)

Каждая правка из `rawEdits` проверяется последовательно; при нарушении записывается в `rejectedEdits` с кодом `PunctuationRejectReason`:

1. **`invalid_paragraph`** — метка не разбирается `parseParagraphLabel` или выходит за `1..paragraphs.length`.
2. **`empty_find`** / **`noop`** — пустой `find` или `find === replace`.
3. **`not_found`** / **`ambiguous`** — `find` не найден в указанном абзаце либо встречается в нём более одного раза.
4. **`dash_added` (`addsDash`)** — запрещено увеличивать количество тире (`—`, `–`, `―`, `−`) или отдельных дефисов (не внутри слова/числового диапазона), а также отдельно контролируется рост числа unicode-тире (блокирует замену `3-5` → `3–5` или `-` → `—`). Внутрисловные дефисы (`из-за`, `всё-таки`, `во-первых`) разрешены.
5. **Дифференцированный гвард по `category`:**
   - Для `"punctuation"` — **`word_guard` (`passesPunctuationWordGuard`)**: последовательности всех букв и цифр (`[\p{L}\p{N}]`) в `find` и `replace` обязаны совпадать по длине и посимвольно. Смена регистра допустима только для первого буквенно-цифрового символа после `.`, `!`, `?`, `…` в `find` или `replace`.
   - Для `"orthography"` — **`passesOrthographyGuard`**:
     - `number_lock`: множества `numberTokens(find)` и `numberTokens(replace)` обязаны полностью совпадать;
     - `orthography_too_far` (кол-во слов): разница числа слов `|len(find) - len(replace)| <= 1` (`ORTHOGRAPHY_MAX_WORD_COUNT_DELTA`);
     - `orthography_too_far` (расстояние Левенштейна): перед расчётом отбрасываются совпадающие префикс и суффикс слов (чтобы длинный контекстный `find` не завышал лимит); для изменённого ядра допускается расстояние не выше `max(3, ceil(maxCoreLen * 0.35))`.
6. **`overlap`** — диапазон `[start, end)` пересекается с уже принятой правкой в том же абзаце в этом раунде.

Все принятые правки текущего раунда получают `round` и `start`/`end` относительно абзаца и применяются одним вызовом `applyPunctuationEdits`.

### 4.6. Скоринг и структура `diff`

`scorePunctuationEdits(edits, unresolvedRejected)` (`src/features/punctuation/steps/score.ts`):
- Фильтрует `edits` до **только** `status === "applied"`. Поле `diff.summary.rejected` хранит число неразрешённых отклонений последнего раунда (`Math.max(0, unresolvedRejected)`).
- При `summary.applied === 0` возвращает `status: "clean"`, `errorCount: 0`, `score: 1`.
- Иначе считает штраф: `orthography * 0.1 + punctuation * 0.06 + typography * 0.02`, ограничивает `1 - rawPenalty` в `[0, 1]`, округляет до сотых. В `errorCount` входят только `punctuation + orthography` (чистка пробелов `typography` снижает `score` на `0.02`, но не увеличивает `errorCount`).

### 4.7. Хранение данных и API

Таблица `PunctuationRun` (`prisma/schema.prisma`, миграция `prisma/migrations/20261220205400_add_punctuation_run/migration.sql`):

```prisma
// prisma/schema.prisma
model PunctuationRun {
  id            String   @id @default(cuid())
  pipelineRunId String?
  type          PostType
  // Исход прогона: done | clean | failed.
  status        String
  diff          Json?
  errorCount    Int      @default(0)
  score         Float?
  durationMs    Int?
  model         String?
  promptVersion String?
  cost          Float?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  run PipelineRun? @relation(fields: [pipelineRunId], references: [id], onDelete: Cascade)

  @@index([pipelineRunId])
  @@index([type, createdAt])
  @@index([createdAt])
}
```

В `PipelineRun` добавлена связь `punctuations PunctuationRun[]`. Ошибка запуска в таблицу не пишется (передаётся только в SSE-событии и `RunPunctuationOutput.error`).

`savePunctuationRun` перехватывает ошибку отсутствия родительского `PipelineRun` (`isMissingParentError`) и любые прочие ошибки БД, логирует предупреждение и возвращает `null` без выброса исключения.

HTTP-контракт: `GET /api/punctuation?pipelineRunId=<id>` (`src/app/api/punctuation/route.ts`) возвращает `400` без параметра либо `{ punctuation }` (последняя запись `PunctuationRun` по `createdAt desc`, при ошибке чтения — `{ punctuation: null }`).

### 4.8. Интеграция с пайплайном, SSE, UI и `/compare`

- **`runPipeline` (`src/features/pipeline/index.ts`):**
  - Вход: `textBeforePunctuation` = `regeneration.regeneratedText`, если `regeneration?.status === "done"` и текст непустой, иначе `gen.body`.
  - Шаг обёрнут в собственный `try/catch`; стоимость записывается через `recordCost(runId, "punctuation", punctuation.cost)` (ключ `"punctuation"` добавлен в `COST_STEPS` и клиентский `COST_KEYS`).
  - Эмитится событие `PunctuatedEvent` (`type: "punctuated"`, без `cost`, с полями `status`, `score`, `errorCount`, `durationMs`, `model`, `promptVersion`, `diff`, `error`). Примечание: комментарий над `PunctuatedEvent` в `src/features/pipeline/events.ts` упоминает временную передачу `diff`/`promptVersion` до подключения БД — таблица `PunctuationRun` уже подключена, однако поля по-прежнему едут в событии для мгновенного отображения, а затем клиент догружает запись из БД.
  - `finalBody` вычисляется в памяти как `punctuation.status === "done" && punctuation.correctedText?.trim() ? punctuation.correctedText : textBeforePunctuation` и передаётся в `generateTitle`, `DoneEvent.body` и `PipelineOutput.result.body`.
- **Порядок шагов и стор (`src/features/pipeline-run/`):**
  - `"punctuation"` добавлен в `STEP_ORDER` и `STEP_LABELS` между `"regeneration"` и `"title"` (11 шагов в ленте).
  - При `evt.type === "validated"` с ошибкой стор сразу переводит `punctuation` в `"active"` (т.к. `regeneration` пропускается, а `punctuation` запускается всегда).
  - При `evt.type === "punctuated"` стор сохраняет данные события и ставит `fetchState: "loading"`; SSE-клиент (`src/features/pipeline-run/api/sse.ts`) запускает `fetchPunctuation(runId)` (до `3` попыток с линейной задержкой `600 * attempt` мс). `setPunctuationData` заменяет поля данными из БД, сохраняя текст ошибки `prev?.error` из SSE.
  - При `evt.status === "failed"` шаг в ленте помечается статусом `"error"`.
- **Отображение (`PunctuationBlock.tsx`):** используется в `RunCard` и `CompareRunCard`; показывает бейджи статуса, `score`, `errorCount`, числа отклонённых гвардом правок (`summary.rejected`), длительности, модели, версии промпта, стоимости и список применённых правок с разбивкой `punct / ortho / typo`. В компоненте также предусмотрен свёрнутый список `rejectedEdits`, хотя текущий `scorePunctuationEdits` сохраняет в `diff.edits` только `applied`-правки.
- **Сравнение прогонов (`/compare`):** `getRunFromDb` читает последнюю строку `punctuations`; `serializeRunForCompare` добавляет секцию `--- PUNCTUATION ---` и реконструирует `--- FINAL ---` через `applyPunctuationEdits(baseBody, run.punctuation.diff)`; `runFromDbToCompare` аналогично восстанавливает `steps.final.body` при `punctuation.status === "done"`.

---

## 5. Потоки данных

```
runPipeline(pillar, deps, anchorOverride)
    ↓ runWithPromptCache (кэш PromptGenerationsFiles на прогон)
textBeforePunctuation = regeneration?.status === "done" ? regeneration.regeneratedText : gen.body
    ↓
runPunctuation({ pipelineRunId, pillar, text: textBeforePunctuation }, { chat })
    ├── loadPunctuationPrompt() → { text, version } из PromptGenerationsFiles
    ├── applyTypographyRules(input.text) → { textAfterRules, ruleEdits }
    ↓ withStepDeadline(PUNCTUATION_STEP_TIMEOUT_MS)
    └── цикл attempt = 1..RETRY_DEFAULTS.validateAttempts (до 3)
            ├── buildPunctuationMessages(workingText, systemPrompt, { error, rejectedEdits })
            ├── chat(messages) → { text, model, cost } (накопление totalCost)
            ├── parsePunctuationResponse(llm.text) → RawLlmPunctuationEdit[]
            ├── applyAndGuardEdits(workingText, edits, attempt)
            │       ├── привязка [Pn], noop/not_found/ambiguous, addsDash
            │       ├── punctuation → word_guard | orthography → Number-Lock + Левенштейн
            │       ├── overlap-фильтр
            │       └── applyPunctuationEdits(workingText, { edits: appliedEdits })
            ├── фиксация appliedEdits в workingText и accumulatedApplied
            └── если rejectedRatio < 0.3 → break (completed = true)
                иначе → pendingRejected = rejectedEdits и следующий раунд
    ↓
    ├── completed || accumulatedApplied.length > 0
    │       ├── scorePunctuationEdits([...ruleEdits, ...accumulatedApplied], unresolvedRejected)
    │       ├── savePunctuationRun(...) → запись в PunctuationRun (без полного текста)
    │       └── возврат { status: "clean" | "done", correctedText, diff, score, errorCount, ... }
    └── иначе
            ├── savePunctuationRun({ status: "failed", diff: null, score: null, ... })
            └── возврат { status: "failed", correctedText: null, error }
    ↓
recordCost(runId, "punctuation", punctuation.cost) → merge в PipelineRun.costs
    ↓
emit({ type: "punctuated", ... }) → SSE-клиент → setPunctuationData + GET /api/punctuation
    ↓
finalBody = punctuation.status === "done" && punctuation.correctedText?.trim()
    ? punctuation.correctedText
    : textBeforePunctuation
    ↓
generateTitle({ ..., body: finalBody }) → persistTitle → updateRun("generated") → DoneEvent
```

Поток восстановления в `/compare`:

```
getRunFromDb(id) / runFromDbToCompare(raw)
    ├── baseBody = regeneration?.status === "done" ? regeneratedText : post.body
    ├── если punctuation?.status === "done" && punctuation.diff
    │       └── applyPunctuationEdits(baseBody, punctuation.diff)
    │               ├── есть source="rule" → applyTypographyRules(baseBody)
    │               └── LLM-правки по round (1 → N), внутри абзаца с конца к началу
    └── финальный текст для отображения в FinalBlock и дампа GLM (/api/compare)
```

---

## 6. Граничные случаи и обработка ошибок

- **Ошибка загрузки промпта из БД (`Punctuation_Prompt` отсутствует):** `loadPunctuationPrompt()` бросает исключение, `runPunctuation` перехватывает его, сохраняет `PunctuationRun` со `status: "failed"`, `promptVersion: null`, `score: null`, `diff: null` и возвращает `correctedText: null` без падения пайплайна.
- **Сбой LLM, невалидный JSON или превышение дедлайна:** при ошибке отдельной попытки LLM (если `AbortSignal` дедлайна не сработал) или ошибке парсинга JSON раунд повторяется до `RETRY_DEFAULTS.validateAttempts` (`3`). Если сработал дедлайн `PUNCTUATION_STEP_TIMEOUT_MS`, цикл прерывается сразу.
- **Частичный успех после исчерпания попыток (`completed === false`, но `accumulatedApplied.length > 0`):** уже применённые в прошлых раундах валидные правки **не откатываются** — этап сохраняет их со статусом `"done"`, суммарным `diff` и `error: null`.
- **Ошибка внутри `doPunctuation` до возврата результата:** внешний `try/catch` в `runPipeline` перехватывает исключение, эмитит `punctuated` со `status: "failed"` и `cost: 0`, а `finalBody` остаётся равным `textBeforePunctuation`.
- **Отсутствие `rule`-правок и LLM-правок (`status: "clean"`):** `correctedText` возвращается как `null`; `runPipeline` оставляет `textBeforePunctuation` без изменений.
- **Повреждение текста при замене нескольких фрагментов в одном абзаце:** и в рантайме, и при реконструкции в `/compare` спаны сортируются по убыванию `start` и подставляются с конца к началу, чтобы более ранние правки не сдвигали индексы. Пересекающиеся правки внутри раунда отклоняются с кодом `overlap`.
- **Ошибки БД при сохранении или отсутствии родителя:** `savePunctuationRun` не роняет этап (возвращает `null`); `GET /api/punctuation` при ошибке чтения возвращает `{ punctuation: null }`.
- **Совместимость старых прогонов без `PunctuationRun`:** в `runFromDbToCompare` и `serializeRunForCompare` отсутствие записи `punctuation` безопасно трактуется как `pending` / `(нет данных)`, а в качестве `finalBody` используется текст после `regeneration` или `post.body`.
- **Рассинхрон `error` между БД и UI:** таблица `PunctuationRun` не содержит колонку `error`, поэтому в живом прогоне текст ошибки хранится в сторе из SSE-события (`setPunctuationData` сохраняет `prev?.error`), а при загрузке исторического прогона в `/compare` `error` будет `null`.
- **Неразрешённые отклонённые правки при `< 30%` брака:** если в одном раунде отклонена, например, 1 из 4 правок (`25% < 30%`), ретрай не запускается; 3 валидные правки попадают в `diff.edits`, а число `1` фиксируется в `diff.summary.rejected`.
