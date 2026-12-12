---

**Дата:** 10.12.2026
**Теги:** #features #generation #cleaner #eval

---

# Cleaner: чистка только бандла по заключению EvalKit

## 1. Зачем

Шаг G2 существует для удаления дублей, near-dup, мусора и off-topic блоков из собранного бандла фактуры. До текущего состояния cleaner получал весь `promptDraft`: роль, бандл и всю статичную часть 02–09. Из-за этого каждый запуск повторно читал и мог переписывать неизменные инструкции, а заключение EvalKit по бандлу в чистку не попадало.

Теперь cleaner работает только с телом секции 01 — собранным бандлом. На вход ему также передаётся смысловая часть ответа EvalKit: метрики и reasoning судьи. Так модель чистит именно тот материал, по которому судья уже описал шум, дубли и проблемы читаемости.

Статику cleaner больше не видит и не может случайно изменить. Её постоянное содержимое должно быть чистым на этапе сборки промпта, а не исправляться в каждом generation-прогоне.

## 2. Где/что уже было

Фича встроена в существующий конвейер generation и переиспользует готовые механизмы:

- `runPipeline` уже вызывал `evalRetrieve(..., { force: true })` строго перед генерацией;
- G1 уже собирал секции 00–09 и сохранял результат в `GeneratedPost.promptDraft`;
- cleaner уже использовал Aider SEARCH/REPLACE, парсер `parseDiffBlocks`, аппликатор `applyDiffBlocks` и guard по длине/цифрам;
- микропромпт чистильщика уже лежал в `PromptGenerationsFiles` под именем `Generation_Cleaner_Prompt` и загружался из БД.

Eval заново считать не нужно: новая логика только отделяет смысловую часть готового `EvalResult` и пробрасывает её через pipeline и generation в G2. Старый контракт больше не используется: cleaner не получает секции 00 и 02–09, applicator и guard не получают весь собранный промпт, защиты секции 01 в guard/applicator нет — hard-граница достигается составом входа, а не проверкой блоков.

## 3. Архитектура

```text
Pipeline
└── Eval gate       — проверяет успешность eval и формирует EvalContext

Generation
├── G1 assemble     — собирает promptDraft и сохраняет его в БД
└── G2 cleaner
    ├── Input       — загружает promptDraft и микропромпт, извлекает тело 01
    ├── Prompt      — собирает system/user сообщения с EvalKit-контекстом
    ├── Diff        — парсит SEARCH/REPLACE и NO_CHANGES
    ├── Applicator  — применяет блоки только к телу 01
    ├── Guard       — ограничивает потерю длины и цифр в теле 01
    └── Rebuild     — сплайсит очищенное тело обратно в исходный promptDraft
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `toEvalContext` | Выделяет из `EvalResult` только `metrics` и `reasoning` | `EvalResult \| null` → `EvalContext \| null` | Используется `runPipeline` |
| `assertEvalContext` | Fail-fast без EvalKit-контекста | `EvalContext \| null \| undefined` → `asserts EvalContext` | Вызывается в `runGeneration` и `cleanPrompt` |
| `runPipeline` | Выполняет eval, записывает цену/статус, при неуспехе останавливает прогон | `Pillar`, DI → `PipelineOutput` | `evalRetrieve`, затем `runGeneration(..., evalContext)` |
| `runGeneration` | Оркестрирует G1–G7, передаёт `EvalContext` и read-only `anchorContext` в G2 | `RunGenerationInput` → `RunGenerationOutput` | `assembleStep`, `cleanPrompt`, G3–G7 |
| `cleanPrompt` | Цикл чистки: загрузка, отделение якоря, сообщения, LLM, diff, applicator, guard, ретраи, пересборка | `generatedPostId`, `ChatFn`, `EvalContext`, `anchorContext?` → `CleanerResult` | `loadPromptDraft`, `loadCleanerPrompt`, `splitBundleBody`, `buildCleanerMessages`, `parseDiffBlocks`, `applyDiffBlocks`, `checkGuard` |
| `extractBundleSectionBody` | Извлекает тело секции 01 из собранного промпта | `string` → тело 01 | Используется `cleanPrompt` |
| `splitBundleBody` | Отделяет неизменяемый `anchorPrefix` (до `=== КОНЕЦ ЯКОРЯ ===`) от `editableBundle` | `string` → `{ anchorPrefix, editableBundle }` | Используется `cleanPrompt` |
| `spliceBundleSectionBody` | Вставляет очищенное тело 01 обратно в исходный `promptDraft` | `assembled`, `newBody` → собранный промпт | Используется при успехе |
| `buildCleanerMessages` | Собирает сообщения из микропромпта, EvalKit-контекста, read-only якоря и `editableBundle` | `CleanerMessageInput` → `ChatMessage[]` | Вызывается на каждой попытке |
| `parseDiffBlocks` | Преобразует ответ модели в блоки | `string` → `DiffBlock[]` | Цикл cleaner |
| `applyDiffBlocks` | Применяет блоки к телу 01 | `original`, `DiffBlock[]` → `{ text, rejected }` | Цикл cleaner |
| `checkGuard` | Проверяет потери длины/цифр и инвариант уникальных числовых токенов относительно исходного тела 01 | `original`, `cleaned`, `rejected`, `total` → `GuardResult` | При провале — retry |

Контракт между eval и cleaner — `EvalContext`. В него намеренно не попадают служебные поля `EvalResult` (модель судьи, `cost`, `reportPath`, `error`): cleaner нужен только смысл — метрики и reasoning.

```ts
// src/features/generation/Generation/steps/cleaner/types.ts
export interface EvalContext {
  metrics: EvalMetrics;
  reasoning: Record<keyof JudgeScores, string>;
}
```


## 4. Реализация

### 4.1. Формирование и проверка EvalContext

`toEvalContext` лежит рядом с DI-контрактами pipeline и возвращает `null`, если eval неуспешен либо отсутствуют метрики/reasoning:

```ts
// src/features/pipeline/types.ts
export function toEvalContext(result: EvalResult | null): EvalContext | null {
  if (!result?.ok || !result.metrics || !result.reasoning) return null;
  return { metrics: result.metrics, reasoning: result.reasoning };
}
```

`runPipeline` сначала записывает цену eval и эмитит событие `eval`, затем обновляет статус run в `evaluated`. Только после этого формируется `EvalContext`. Если контекст отсутствует, pipeline бросает ошибку до вызова `runGeneration`; существующий catch переводит run в `failed`.

Страховка повторяется в начале `runGeneration` и внутри `cleanPrompt` — до первой загрузки и до первого LLM-вызова:

```ts
// src/features/generation/Generation/steps/cleaner/types.ts
export function assertEvalContext(ctx: EvalContext | null | undefined): asserts ctx is EvalContext {
  if (!ctx || !ctx.metrics || !ctx.reasoning) {
    throw new Error("cleaner: отсутствует EvalKit-контекст (метрики/reasoning) — генерация невозможна без eval");
  }
}
```

### 4.2. Извлечение и пересборка тела секции 01

G1 сохраняет собранный текст в `GeneratedPost.promptDraft`. Cleaner читает его из БД, извлекает тело секции `id="01" source="bundle"`, а после успешной чистки вставляет новое тело на то же место — вход и хвост вне 01 не меняются:

```ts
// src/features/generation/Generation/steps/cleaner/input.ts
const SECTION_01_OPEN = '<section id="01" source="bundle">';
const SECTION_01_CLOSE = "</section>";

export function extractBundleSectionBody(assembled: string): string {
  const openIdx = assembled.indexOf(SECTION_01_OPEN);
  if (openIdx < 0) throw new Error("cleaner: секция 01 не найдена в promptDraft");
  const bodyStart = openIdx + SECTION_01_OPEN.length;
  const closeIdx = assembled.indexOf(SECTION_01_CLOSE, bodyStart);
  if (closeIdx < 0) throw new Error("cleaner: секция 01 не закрыта в promptDraft");

  let body = assembled.slice(bodyStart, closeIdx);
  if (body.startsWith("\n")) body = body.slice(1);
  if (body.endsWith("\n")) body = body.slice(0, -1);
  if (!body.trim()) throw new Error("cleaner: тело секции 01 пустое в promptDraft");
  return body;
}
```

`extractBundleSectionBody` снимает только служебные переводы строки рендера секции; остальное тело возвращается дословно. Обратная `spliceBundleSectionBody` заново находит границы 01 в исходном `promptDraft` и заменяет только содержимое между тегами, поэтому секции 00 и 02–09 в G3 попадают такими же, как после G1. Если данные бандла содержат `</section>`, extraction детерминированно остановится на первом закрытии — собранный кодом бандл такие теги в данные не кладёт.

### 4.3. Сообщения cleaner

`buildCleanerMessages` формирует два сообщения:

- `system` — микропромпт `Generation_Cleaner_Prompt` из БД (v9);
- `user` — инструкция попытки, блок «Заключение EvalKit по бандлу» (5 метрик + reasoning по 4 шкалам), затем при наличии — «Якорь (главный источник — ТОЛЬКО КОНТЕКСТ, РЕДАКТИРОВАТЬ ЗАПРЕЩЕНО)» (read-only контекст из `input.bundle.anchor` / `anchorPrefix`), и наконец «Бандл фактуры (чистить можно ТОЛЬКО этот блок)» (`editableBundle`).

На retry-попытке в user дополнительно попадают ошибка guard и прошлый сырой diff. Формат выхода не меняется: только SEARCH/REPLACE-блоки или `NO_CHANGES`.

### 4.4. Цикл cleanPrompt

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
export async function cleanPrompt(
  generatedPostId: string,
  chat: CleanerDeps["chat"],
  evalContext: EvalContext,
  deps: Partial<CleanerDeps> = {},
  anchorContext?: string,
): Promise<CleanerResult>
```

Порядок: `assertEvalContext` → параллельная загрузка `promptDraft` и микропромпта → извлечение тела 01 (`extractBundleSectionBody`) и отделение неизменяемого префикса с якорем (`splitBundleBody` → `anchorPrefix` + `editableBundle`) → цикл попыток (`buildCleanerMessages` → `chat` → `parseDiffBlocks` → `applyDiffBlocks` только по `editableBundle` → `checkGuard` по паре `editableBundle`/`cleanedBundle`). Якорь в `applyDiffBlocks` не подаётся и физически не может быть изменён. При успехе `anchorPrefix + cleanedBundle` сплайсится в исходный `promptDraft`, `percent` считается по полному телу секции 01. При провале guard ошибка и прошлый diff уходят в следующую попытку. LLM-исключение внутри попытки не роняет цикл: ошибка сохраняется и попытка повторяется. После исчерпания попыток возвращается `{ text: assembled, ok: false }` — откат.

При `ok: true` результат — пересобранный промпт; при `ok: false` — исходный `promptDraft` без изменений:

```ts
// src/features/generation/Generation/steps/cleaner/types.ts
export interface CleanerResult {
  text: string;
  ok: boolean;
  blocks?: DiffBlock[];   // применённые SEARCH/REPLACE блоки
  percent?: number;       // потеря длины секции 01 (0..1, floor до %)
  version?: string;       // fileVersion микропромпта
  maxTokens?: number;     // лимит вывода cleaner
}

### 4.5. Применение SEARCH/REPLACE

`parseDiffBlocks` разбирает блоки формата Aider. Пустой SEARCH игнорируется, незавершённые блоки в результат не попадают.

`applyDiffBlocks` сначала ищет SEARCH точным подстроковым совпадением. Если его нет, работает fallback: спецсимволы экранируются, а каждая пробельная последовательность в SEARCH превращается в `\s+`. Fallback прощает различия в пробелах, отступах и переводах строк (включая NBSP), но не нормализует остальное:

- регистр не приводится к нижнему — `Факт` и `факт` не совпадут;
- пунктуация и тип кавычек/тире должны совпасть;
- уникальность SEARCH не проверяется: при нескольких совпадениях применяется первое (микропромпт требует ровно одно вхождение);
- FTS/fuzzy-поиск не используются — для точечного патча уже находящегося в памяти текста это лишняя нормализация, теряющая позиции и точность.

Неприменившийся блок увеличивает `rejected`. Если все блоки отклонены и длина текста не изменилась, guard трактует ситуацию как «править нечего» и возвращает успех без изменений. Блок по статике не может примениться к другим секциям: applicator полный промпт не получает.

### 4.6. Guard и percent

`checkGuard` сравнивает исходный `editableBundle` с очищенным (а при прямых вызовах с маркерами якоря — проверяет и его сохранность):

- **неприкосновенность якоря** — если в `original` присутствуют маркеры `=== НАЧАЛО ЯКОРЯ ===` и `=== КОНЕЦ ЯКОРЯ ===`, оба маркера и текст между ними в `cleaned` должны совпадать с `original` байт-в-байт;
- потеря длины больше `CLEANER_MAX_LEN_DROP = 0.3` — попытка неуспешна;
- потеря цифр больше `CLEANER_MAX_DIGIT_DROP = 0.12` — попытка неуспешна;
- **потеря уникальных числовых токенов > 12% — попытка неуспешна** (v2-guard): проверка по символам-цифрам пропускала вырезание целых блоков («100 000» — 6 символов из сотен, а факт потерян полностью); теперь различные числа исходника нормируются (пробелы-разделители тысяч убираются), и потеря >12% различных токенов валит попытку. Дубли одного и того же числа срезать можно — токен остаётся в тексте;
- **фильтрация URL и `[ID]`-тегов перед подсчётом `digits` и `numberTokens`**: ссылки (`https?://...`, `vk.com/...`, `t.me/...` и др.) и идентификаторы блоков (`[CASE_0016]`, `[BEST-0029]`, `[SW-0012]`, `[F-0006]`, `[PF-0013]`, `[AUD-0005]`) вырезаются из проверяемой копии, чтобы удаление рекламных ссылок с длинными ID не провоцировало ложный откат по цифрам;
- **точные границы блоков по `[ID]`**: `BLOCK_HEADER` матчит только заголовки вида `## ... [ID]` (`/^## .+\[[A-Z]+[-_]\d+\]\s*$/gm`), поэтому обычные markdown-подзаголовки `## ...` без `[ID]` внутри текста не считаются границей блока и не дают ложный «пустой заголовок»;
- **заголовок блока роли без тела — попытка неуспешна** («пустышка» вместо блока хуже его отсутствия);
- все блоки отклонены и длина неизменна — успешный no-op.

`cleanerLossRatio` возвращает долю потери длины, округлённую вниз до целого процента (29.9% → `0.29`). Округление делается в источнике значения, поэтому UI-форматирование не двоит округление.

### 4.7. Сохранение результата и цена

`runGeneration` вызывает `cleanPrompt` внутри step deadline cleaner. Модель — через tracked-обёртку: цена всех попыток копится и один раз записывается как `cleaned`. Лимит вывода — `CLEANER_MAX_TOKENS = 25000`, model case `cleaner` (GLM→Qwen) маршрутизируется реестром моделей.

После G2:

- `ok: true` → в `GeneratedPost.prompt` пишется пересобранный промпт, статус `cleaned`;
- `ok: false` → пишется только статус `cleaned`, `prompt` не обновляется, в G3 уходит исходный `promptDraft`;
- событие `cleaned` несёт `ok`, `percent` (по 01), `version`, `maxTokens`, `blocks` — контракт прежний;
- `promptDraft` не переписывается: исходный результат G1 остаётся аудитным следом сборки.

## 5. Потоки данных

### Основной поток

```text
runPipeline
    ↓
retrieveBundle → bundle
    ↓
evalRetrieve(bundle, trace, { force: true, pipelineRunId }) → EvalResult
    ↓ recordCost("eval") → emit eval → status evaluated
toEvalContext(evaluation) → EvalContext { metrics, reasoning }   (null → throw, run failed)
    ↓
runGeneration({ ..., bundle, evalContext })
    ↓ assertEvalContext
assembleStep → promptDraft → createGeneratedPost(promptDraft)
    ↓
cleanPrompt(generatedPostId, trackedChat, evalContext, {}, anchorContext)
    ├── loadPromptDraft → assembled
    ├── loadCleanerPrompt → { text, version }        (БД, v9)
    ├── extractBundleSectionBody(assembled) → bundleBody
    ├── splitBundleBody(bundleBody) → { anchorPrefix, editableBundle }
    ├── buildCleanerMessages(anchorContext, editableBundle, evalContext, microPrompt)
    ├── chat(messages) → raw diff | NO_CHANGES
    ├── parseDiffBlocks(raw) → DiffBlock[]
    ├── applyDiffBlocks(editableBundle, blocks) → cleanedBundle
    ├── checkGuard(editableBundle, cleanedBundle, rejected, blocks.length)
    └── spliceBundleSectionBody(assembled, anchorPrefix + cleanedBundle) → rebuilt prompt
    ↓
persistPrompts({ prompt, status: "cleaned" }) при ok   ·   только status при откате
    ↓ recordCost("cleaned") → emit cleaned
G3 generateDrafts(flow.cleanPrompt)
```

### Retry и откат

```text
попытка: chat → diff → apply → guard = fail
    ↓ lastError + lastDiff в следующее user-сообщение
повтор (до RETRY_DEFAULTS.validateAttempts)
    ↓ исчерпаны попытки / LLM падает каждую попытку
return { text: assembled, ok: false } → G3 на исходном promptDraft
```

Отдельный путь вне этого потока: CLI `npm run generate` (`BodyGeneration/run.ts`) идёт через `generateBody` и не использует pipeline, eval и cleaner.

## 6. Граничные случаи и обработка ошибок

### Нет EvalKit-контекста

Eval вернул `null`, `ok=false` или пустые `metrics`/`reasoning`. В pipeline цена и событие eval записываются до проверки, затем `toEvalContext` даёт `null` → throw до `runGeneration`, run уходит в `failed` существующим catch. Прямые вызовы `runGeneration`/`cleanPrompt` останавливаются в `assertEvalContext` до assemble, загрузки и LLM-вызовов cleaner.

### Нет секции 01 или пустое тело

В `promptDraft` нет открывающего/закрывающего тега 01 либо тело пустое — `extractBundleSectionBody` бросает явную ошибку. Это не no-op: без границ секции нельзя отделить бандл от статики. Ошибка пробрасывается в общий catch generation: записывается partial cost, статус поста — `failed`.

### Ошибка LLM внутри попытки

`chat()` бросает исключение: cleaner сохраняет ошибку, сбрасывает `lastDiff` и повторяет попытку. Успешный ход прогона при этом не прерывается; после исчерпания попыток — обычный откат `ok: false`.

### Провал guard

Потеря длины тела 01 > 30% или цифр > 12%: попытка отклоняется целиком, причина и прошлый diff уходят в следующее сообщение, модель возвращает новый diff. После последней попытки — откат к исходному `promptDraft`, G3 продолжает работу.

### Блоки не применились / NO_CHANGES

SEARCH не найден — блок в `rejected`; все отклонены при неизменной длине — guard-ok без изменений. `NO_CHANGES` и битый/пустой ответ дают пустой список блоков: тело не меняется, `percent = 0`, результат байт-в-байт равен исходному собранному промпту.

```
