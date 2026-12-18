---

**Дата:** 17.12.2026
**Теги:** #features #validation #calibration #llm-transport

---

# Калибровка валидации и единый SSE-транспорт OpenRouter

## 1. Зачем

Аудит этапа валидации на эталонных постах выявил пять системных дефектов, из-за которых прогоны зависали, теряли цитаты и искажали итоговые вердикты:

1. **Зависания OpenRouter без раннего обрыва:** синхронный `fetch` без стриминга ждал весь шаг до дедлайна (10–20 минут), когда провайдер зависал на первом токене или слал бесконечные keep-alive без генерации; при повторе `withRetry` бил в того же зависшего провайдера.
2. **Потери и смещения цитат:** привязка `resolveQuote` искала фрагмент по всему тексту и отбрасывала повторяющиеся фразы как неоднозначные, а в `ai-tells/prompt.ts` отсутствовала карта `paragraphs[]` и допускалась путаница 0-based и 1-based индексов абзацев.
3. **Наивное сложение x2-ансамбля:** раннер конкатенировал `resA.issues + resB.issues` без дедупликации и дифференциации ролей чекеров — одинаковые замечания дублировались, одиночные срабатывания стилевых моделей завышали штрафы, а `score` и `verdict` не отражали согласие двух слотов.
4. **Рассинхрон вердиктов:** `ValidationRun.verdict` считался до запуска синтезатора (игнорируя отсев галлюцинаций в `dropped[]` и пересмотр стилевых `severity`), а пороги вердиктов дублировались между сервером и фронтендом.
5. **Переобучение и перекос промптов:** в промпты чекеров попали буквальные фразы из эталонного корпуса, а жёсткие стоп-условия гасили реальные срабатывания `ai_tells` и `voice_tone`.

После реализации весь проект переведён на общий SSE-транспорт OpenRouter с таймаутами TTFT/Idle и перебором провайдеров (`MODEL_PROVIDER_MAX_ATTEMPTS = 2`); чекеры работают исключительно в x2-ансамбле со Span-Overlap дедупликацией и раздельной матрицей агрегации `severity`; `resolveQuoteWithSpan` привязывает цитаты внутри границ абзаца `"P1".."Pn"`; `passport.suspicious[]` проброшен во все 5 чекеров; `computeFinalVerdict` пересчитывает итог прогона после синтезатора по единому изоморфному модулю с фронтендом (`warn < 0.75`, `fail < 0.35`, единый шаг `low = −0.08`); промпты аналитика, базы и 5 чекеров обновлены на диске в рамках калибровки V3 (17.12.2026; пересид в `ValidationFiles` выполняется владельцем отдельно).

## 2. Где/что уже было

Новая функциональность встроена в существующий контур валидации `runValidation()` (`src/features/validation/Validation/index.ts`), который вызывается после шага G7 в пайплайне генерации и пишет результат в таблицу `ValidationRun` через `startValidationRun` / `updateValidationRunPartial` / `saveValidationRun`.

Переиспользуемые существующие механизмы:

- **`src/config/model-registry.ts`** — реестр кейсов `MODEL_REGISTRY` (`analyst`, `groundedness`, `groundedness_ensemble_b`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `validation_ensemble_b`, `synthesizer`), задающий цепочку `primary → fallback → fallback2` и маршруты `ProviderRoute`. Повторная реализация выбора моделей не потребовалась.
- **`src/shared/lib/net/with-retry.ts`** — `withRetry`, `RetryableError`, `isRetryableStatus`, `RETRY_DEFAULTS`. Используется для повторов retryable HTTP/сетевых ошибок и цикла валидации JSON (`RETRY_DEFAULTS.validateAttempts`).
- **`src/shared/lib/extract-json.ts`** — извлечение JSON-объекта из сырого ответа модели.
- **`src/features/validation/lib/load-validation-files.ts`** — загрузка промптов валидации из таблицы `ValidationFiles` (в рантайме чекеры и синтезатор продолжают читать БД, а не файлы на диске).
- **`src/features/pipeline-run/api/validation.ts` и `ValidationChecksBlock.tsx`** — существующий GET-канал `/api/validation?pipelineRunId=` и UI-карточки чекеров, в которые добавлены проброс новых полей и общий расчёт локального вердикта.

Старые модули `src/features/generation/BodyGeneration/lib/{openrouter,llm,chat-types}.ts` и `generation.config.ts` сохранены как тонкие реэкспорты из `src/shared/lib/llm/`, поэтому генерация и тесты не потребовали смены импортов.

## 3. Архитектура

### Структура модулей

```
Shared LLM Transport (src/shared/lib/llm/)
├── openrouter.ts        — SSE-клиент chatText с таймерами TTFT / Idle, детектором циклов reasoning и usage.cost
├── reasoning-loop.ts    — ReasoningLoopDetector / detectExactSuffixLoop (Z-функция) и ReasoningLoopError
├── llm.ts               — chatWithFallback: round-robin провайдеров (с пропуском зациклившихся) + primary → fallback → fallback2
└── config.ts / types.ts — дефолты таймингов, параметры детектора циклов, MODEL_PROVIDER_MAX_ATTEMPTS, ChatTextOptions / ChatDeps

Validation Calibration (src/features/validation/Validation/)
├── index.ts             — оркестратор: однократная загрузка Base_Prompt, LARGE_INPUT_STREAM_TTFT_MS,
│                          вызов computeFinalVerdict после synthesizeValidation
├── steps/analyst/
│   ├── metrics.ts       — 1-based хелперы абзацев (ParagraphSpan, buildParagraphSpans, formatParagraphTag)
│   └── validate.ts      — QuoteIndex со spans и resolveQuoteWithSpan (поиск в абзаце + фолбэк)
├── steps/checkers/
│   ├── validate.ts      — валидация CheckerIssue с полем paragraph и вычислением span
│   ├── dedup.ts         — внутрислотовый дедуп, жадный 1-к-1 Span-Overlap, матрица severity
│   ├── run-checker.ts   — боевой x2-раннер (Слот A || Слот B → mergeEnsembleIssues → score)
│   ├── score.ts         — калиброванный расчёт score (ai_tells и общий профиль)
│   ├── verdict.ts       — computeVerdict / computeCheckerVerdict / computeFinalVerdict
│   └── */prompt.ts      — 1-based теги [Pn] и карта paragraphs[] (в т.ч. ai-tells)
└── steps/synthesizer/
    ├── input.ts         — locateQuote с приоритетом issue.paragraph при сортировке входных замечаний
    └── validate.ts      — запрет понижения severity только для Safety-чекеров

Shared Verdict & Pipeline-Run UI
├── src/shared/lib/validation/verdict.ts — изоморфные пороги и computeSingleCheckerVerdict / computeChecksVerdict
└── src/features/pipeline-run/           — проброс paragraph/agreedByBoth и бейджи [P#] / x2 в ValidationChecksBlock
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `chatText` (`shared/lib/llm/openrouter.ts`) | SSE-запрос к `/chat/completions`, контроль TTFT/Idle, детекция зацикливания `reasoning`, сбор `content` и `usage.cost` | `(ChatMessage[], ChatTextOptions)` → `Promise<ChatResult>` | `fetch`, `ReasoningLoopDetector`, `isRetryableStatus`, `RetryableError` |
| `ReasoningLoopDetector` / `detectExactSuffixLoop` (`shared/lib/llm/reasoning-loop.ts`) | Поиск точного периодического повторения в хвосте `reasoning` через Z-функцию за `O(W)` | `chunk: string` → `ReasoningLoopMatch \| null` | Вызывается из `chatText` пока `content.length === 0`; при срабатывании бросается `ReasoningLoopError` |
| `chatWithFallback` (`shared/lib/llm/llm.ts`) | Перебор провайдеров модели round-robin (с пропуском зациклившихся) и переход на `fallback` / `fallback2` | `(ChatMessage[], ChatDeps)` → `Promise<ChatResult>` | `getCase`, `withRetry`, `chatText`, `ReasoningLoopError`, `extractJsonObject` |
| `buildParagraphSpans` / `parseParagraphLabel` (`analyst/metrics.ts`) | Построение карты `[start, end)` для `"P1".."Pn"` и разбор меток абзацев | `(text, paragraphs?)` → `ParagraphSpan[]`; `string` → `number \| null` | `splitParagraphs` |
| `resolveQuoteWithSpan` (`analyst/validate.ts`) | Привязка цитаты с учётом подсказки абзаца и возврат `[start, end)` + фактического `paragraph` | `(QuoteIndex, sourceText, rawQuote, paragraphHint?)` → `ResolvedQuoteSpan \| null` | `parseParagraphLabel`, `findQuoteInRange`, `normalizeWithMap` |
| `validateCheckerAnswer` (`checkers/validate.ts`) | Валидация JSON чекера и построение `LocatedCheckerIssue` со `span` | `(raw, sourceText, claimIds, quoteIndex?)` → `CheckerValidation` | `parseParagraphLabel`, `resolveQuoteWithSpan` |
| `mergeEnsembleIssues` (`checkers/dedup.ts`) | Внутрислотовый дедуп, жадный 1-к-1 Span-Overlap матчинг, склейка `reason` и агрегация `severity` | `(checkerId, sourceText, slotA, slotB)` → `CheckerIssue[]` | Константы порогов и групп из `validation.config.ts` |
| `runChecker` (`checkers/run-checker.ts`) | Всегда запускает Слот A и Слот B параллельно, схлопывает дубли и считает `score` | `(RunCheckerInput, chat, CheckerDeps)` → `Promise<CheckerResult>` | `validateCheckerAnswer`, `mergeEnsembleIssues`, `computeCheckerScore` |
| `computeCheckerScore` (`checkers/score.ts`) | Детерминированный расчёт `score` по `checkerId` и агрегированным `issues[]` | `(checkerId, CheckerIssue[])` → `number` (`0..1`) | `HARD_CHECKERS` |
| `computeSingleCheckerVerdict` / `computeChecksVerdict` (`shared/lib/validation/verdict.ts`) | Изоморфный расчёт локального и общего вердикта | `CheckerVerdictInput` / `CheckerVerdictInput[]` → `ValidationVerdict \| null` | Используется в `checkers/verdict.ts` и `ValidationChecksBlock.tsx` |
| `computeFinalVerdict` (`checkers/verdict.ts`) | Пересчёт итогового `ValidationRun.verdict` по `summary.issues` после синтезатора | `(CheckerEntry[], ValidationSummary \| null)` → `ValidationVerdict \| null` | `computeCheckerScore`, `computeChecksVerdict`, `computeVerdict` |

### Матрица агрегации `severity` в x2-ансамбле

| Группа чекеров | 1 модель (`agreedByBoth: false`) | 2 модели: `low + low` | 2 модели: `low + medium` | 2 модели: `medium + medium` | Особое правило |
|---|---|---|---|---|---|
| Полный Safety-Union (`groundedness`) | Исходный `severity` без понижения | `low` | `medium` | `medium` (`max(A, B)`) | Любой `high` от 1 или 2 моделей → `high` (`fail`) |
| High-Only Safety-Union (`compliance`) | `high` → `high`; `medium`/`low` → `low` | `low` | `medium` | `medium` (`max(A, B)`) | Одиночный `high` сохраняется; одиночный `medium` без консенсуса не бьёт ниже порога 0.75 (V2/V3, 17.12.2026) |
| Стилевой hard (`ai_tells`) | Потолок `low` | `low` | `medium` | **`high`** (`fail`) | Явный `M20` с `high` от любой модели → сразу `high` |
| Warn-only (`voice_tone`, `structure`) | Потолок `low` | `low` | `medium` | `medium` | `high` запрещён (`capToMedium` перед агрегацией) |

## 4. Реализация

### 4.1. Общий SSE-транспорт и оркестрация OpenRouter

Весь трафик `/chat/completions` в проекте вынесен в `src/shared/lib/llm/`. На него переведены `Validation`, `BodyGeneration` (через реэкспорт), `src/features/retrieval/eval/llm.ts`, `src/scripts/chunking/lib/llm/openrouter.ts`, `src/app/api/compare/route.ts` и `src/app/api/summarize/route.ts`.

```ts
// src/shared/lib/llm/config.ts
export const DEFAULT_MAX_TOKENS = 7000;
export const DEFAULT_STREAM_TTFT_MS = 45_000;
export const DEFAULT_STREAM_IDLE_MS = 30_000;
export const MODEL_PROVIDER_MAX_ATTEMPTS = 2;

export const REASONING_LOOP_WINDOW_CHARS = 6_000;
export const REASONING_LOOP_WARMUP_CHARS = 1_500;
export const REASONING_LOOP_CHECK_INTERVAL_CHARS = 250;
export const REASONING_LOOP_MIN_PERIOD = 30;
export const REASONING_LOOP_MAX_PERIOD = 1_200;
export const REASONING_LOOP_SHORT_PERIOD_THRESHOLD = 120;
export const REASONING_LOOP_MIN_REPEATS_SHORT = 5;
export const REASONING_LOOP_MIN_REPEATS_LONG = 4;
```

```ts
// src/shared/lib/llm/openrouter.ts
export async function chatText(messages: ChatMessage[], opts: ChatTextOptions = {}): Promise<ChatResult> {
  /* ... */
  const combinedSignal = opts.signal
    ? AbortSignal.any([opts.signal, localCtrl.signal])
    : localCtrl.signal;

  /* POST ${baseUrl}/chat/completions с stream: true */
  while (!streamDone) {
    const { value, done } = await Promise.race([reader.read(), abortPromise]);
    /* декодирование чанков, разбор строк "data: ..." */
  }
}
```

**`chatText(messages, opts)`**

- Назначение: выполняет запрос к OpenRouter в режиме `stream: true` и защищает вызов от «тихих» зависаний провайдера.
- Вход: `ChatMessage[]` и `ChatTextOptions` (`model`, `temperature`, `maxTokens`, `signal`, `provider`, `responseFormat`, `ttftTimeoutMs`, `idleTimeoutMs`, `apiKey`).
- Выход: `ChatResult` (`{ text, model, fallback: false, cost }`).
- Логика таймеров:
  1. До первого реального токена активен таймер `ttftTimer` (`45s` по умолчанию; `60s` для тяжёлых входов валидации через `LARGE_INPUT_STREAM_TTFT_MS`).
  2. SSE-комментарии (`: OPENROUTER PROCESSING`) и пустые строки игнорируются — они **не** сбрасывают таймеры.
  3. Первое непустое поле `delta.content`, `delta.reasoning` или `delta.reasoning_content` снимает `ttftTimer` и взводит скользящий `idleTimer` (`30s`). В итоговый `text` попадает только `delta.content`; токены рассуждений лишь поддерживают стрим живым и считаются в `reasoningChunks`.
  4. Чтение потока идёт через `Promise.race([reader.read(), abortPromise])`, чтобы отмена `localCtrl` или внешнего `opts.signal` немедленно прерывала зависшее чтение сокета; в `finally` таймеры очищаются, слушатель `abort` снимается, вызывается `reader.cancel()`.
  5. При срабатывании TTFT/Idle бросается обычный `Error` (не `RetryableError`), чтобы `withRetry` не повторял запросы к зависшему провайдеру.
  6. Пока `content.length === 0`, входящие чанки `delta.reasoning` / `delta.reasoning_content` подаются в `ReasoningLoopDetector` (`src/shared/lib/llm/reasoning-loop.ts`). Как только приходит первый символ `delta.content`, вызывается `loopDetector.disable()` (буфер освобождается; на сам `content` детектор не работает).

**`ReasoningLoopDetector` / `detectExactSuffixLoop(tail)`**

- Назначение: ловит точное периодическое зацикливание в фазе `reasoning` без жёсткого ограничения по времени или `reasoning.max_tokens`.
- Логика: хранит скользящий хвост последних `6000` символов `reasoning`, активируется после прогрева `1500` символов и запускает `detectExactSuffixLoop()` раз в `250` новых символов. На развёрнутом хвосте вычисляется Z-функция (проход до `limitP <= 1200`): блок длиной `p` повторяется `r` раз строго подряд в конце хвоста тогда и только тогда, когда `Z[p] >= (r - 1) * p`. Консервативные пороги: `>= 5` повторов подряд для коротких блоков (`30..119` симв.) и `>= 4` повтора подряд для длинных (`120..1200` симв.). Инвариантность к циклическому сдвигу позволяет ловить цикл на любой границе SSE-чанка. При детекте `chatText` вызывает `localCtrl.abort()` и бросает `ReasoningLoopError` (не `RetryableError`).

```ts
// src/shared/lib/llm/llm.ts
const providers = route?.order.filter(Boolean) ?? [];
const queue = providers.length > 0 ? providers : [""];
const attemptQueue =
  queue.length > 1
    ? Array.from({ length: MODEL_PROVIDER_MAX_ATTEMPTS }, (_, i) => queue[i % queue.length])
    : queue;
const loopedProviders = new Set<string>();
```

**`chatWithFallback(messages, deps)`**

- Назначение: управляет маршрутизацией `primary → fallback → fallback2` по кейсу `MODEL_REGISTRY` и round-robin перебором провайдеров внутри одной модели.
- Логика: при нескольких провайдерах формирует очередь длины `MODEL_PROVIDER_MAX_ATTEMPTS` (`2` в V3) — ровно один проход по паре провайдеров (`A → B`, например `relace/fp4 → deepinfra/fp8`) без повторного возврата на уже упавший провайдер. На каждом провайдере `withRetry` повторяет только `RetryableError` (429/5xx/сетевые), а ошибки TTFT/Idle, `ReasoningLoopError`, пустой ответ или невалидный JSON (при `responseFormat: { type: "json_object" }`) сразу переводят запрос к следующему провайдеру. Провайдер, вернувший `ReasoningLoopError`, запоминается в `loopedProviders` и больше не повторяется в оставшейся очереди `attemptQueue`. Если все провайдеры модели исчерпаны, запрос переходит на `fallback` (с добавлением user-сообщения о причине отказа), затем при наличии — на `fallback2`.

### 4.2. 1-based адресация абзацев и привязка цитат по `paragraph`

В `src/features/validation/Validation/steps/analyst/metrics.ts` собраны единые функции разметки текста, чтобы аналитик, 5 чекеров и синтезатор оперировали одними координатами:

- `buildParagraphSpans(text, paragraphs?)` — вычисляет массив `ParagraphSpan` (`{ index, label: "P1".."Pn", start, end }`) последовательным поиском `text.indexOf(p, cursor)`.
- `numberParagraphs(text)` — форматирует текст с префиксами `[P1] ...`.
- `formatParagraphTag(zeroBasedIndex)` и `formatParagraphTags(zeroBasedIndexes)` — переводят 0-based `paragraphIndex` из паспорта аналитика в 1-based теги `[P1]..[Pn]`.
- `parseParagraphLabel(label)` — разбирает строку строгого формата `/^P(\d+)$/` (`>= 1`) в 1-based номер или возвращает `null`.

Все пять билдеров чекеров (`groundedness`, `compliance`, `voice-tone`, `ai-tells`, `structure`) используют `numberParagraphs`, `formatParagraphTag`/`formatParagraphTags` и получают блок `Подозрительные места (suspicious):` из `(passport.suspicious ?? [])` (проброс в `compliance`, `groundedness` до блока `БАНДЛ` и `voice-tone` добавлен в V3). В `ai-tells/prompt.ts` выводится карта абзацев `paragraphs[]` (1-based `p.index`, функция, связь с соседом, длина) и обновлён диапазон маркеров `М01–М22`.

```ts
// src/features/validation/Validation/steps/analyst/validate.ts
export interface QuoteIndex {
  norm: string;
  map: number[];
  spans: ParagraphSpan[];
}

export interface ResolvedQuoteSpan {
  quote: string;
  start: number;
  end: number;
  paragraph: string;
}

export function resolveQuoteWithSpan(
  index: QuoteIndex,
  sourceText: string,
  rawQuote: string,
  paragraphHint?: string | null,
): ResolvedQuoteSpan | null {
  if (!rawQuote || !rawQuote.trim()) return null;
  const spans = index.spans;

  const hintedNum = parseParagraphLabel(paragraphHint);
  if (hintedNum !== null && hintedNum >= 1 && hintedNum <= spans.length) {
    const pSpan = spans[hintedNum - 1];
    const inParagraph = findQuoteInRange(sourceText, pSpan.start, pSpan.end, rawQuote, spans);
    if (inParagraph) return inParagraph;
  }

  const exactIdx = sourceText.indexOf(rawQuote);
  if (exactIdx !== -1) {
    const end = exactIdx + rawQuote.length;
    return { quote: rawQuote, start: exactIdx, end, paragraph: paragraphLabelForOffset(spans, exactIdx) };
  }

  /* уникальный регистронезависимый нормализованный поиск по index.norm */
}
```

**`resolveQuoteWithSpan(index, sourceText, rawQuote, paragraphHint)`**

- Назначение: находит точные координаты `[start, end)` цитаты в исходном тексте и фактическую метку абзаца `"P1".."Pn"`.
- Логика:
  1. Если передан валидный `paragraphHint` в пределах `1..spans.length`, `findQuoteInRange` ищет цитату строго внутри `[pSpan.start, pSpan.end)` (точное совпадение → `trim` → нормализованное совпадение через `normalizeWithMap` с заменой `ё→е`, кавычек, тире и схлопыванием пробелов). Это снимает неоднозначность повторяющихся фраз в разных абзацах.
  2. При отсутствии подсказки, невалидном формате или промахе внутри указанного абзаца выполняется мягкий фолбэк по всему тексту: сначала `sourceText.indexOf(rawQuote)`, затем поиск по `index.norm` (только если нормализованное вхождение единственное).
  3. Фактический `paragraph` всегда вычисляется по смещению `start` через `paragraphLabelForOffset(spans, start)`, а не берётся на веру из ответа модели.

### 4.3. Боевой x2-ансамбль, Span-Overlap дедупликация и агрегация `severity`

В отличие от первоначального плана, режим одиночного прогона (флаг `CHECKER_ENSEMBLE_ENABLED` / `ensembleEnabled`) удалён из кода и тестов: `runChecker()` всегда запускает два параллельных слота (Слот A и Слот B).

```ts
// src/features/validation/Validation/steps/checkers/run-checker.ts
const [resA, resB] = await Promise.all([
  runSingleAttemptCycle({ label: `${input.checkerId}/A`, /* ... */ chat }),
  runSingleAttemptCycle({ label: `${input.checkerId}/B`, /* ... */ chat: chatB }),
]);

const mergedIssues = mergeEnsembleIssues(input.checkerId, input.text, resA.located, resB.located);

return {
  conclusion: {
    score: computeCheckerScore(input.checkerId, mergedIssues),
    issues: mergedIssues,
  },
  model: `${resA.model || "—"} + ${resB.model || "—"}`,
  cost: resA.cost + resB.cost,
  /* ... */
};
```

В `validateCheckerAnswer()` каждая валидная находка преобразуется в `LocatedCheckerIssue` (исходный `CheckerIssue` плюс служебный `span: { start, end }`). Если `item.paragraph` не соответствует `P<число>`, подсказка обнуляется и срабатывает фолбэк по всему тексту — сама находка не отбрасывается.

Дальше `mergeEnsembleIssues(checkerId, sourceText, slotA, slotB)` в `src/features/validation/Validation/steps/checkers/dedup.ts` выполняет четыре шага:

1. **Внутрислотовый дедуп (`dedupWithinSlot`):** в каждом слоте отдельно удаляет точные дубли по ключу `${span.start}:${span.end}:${normalizeReasonKey(reason)}`, сохраняя `claimId` и максимальный `severity`. Разные механизмы на одной цитате внутри одного слота не склеиваются.
2. **Поиск кандидатов перекрытия:** для всех пар `(i ∈ cleanA, j ∈ cleanB)` с положительным пересечением интервалов вычисляются:
   - `containment = overlapLen / Math.min(lenA, lenB)` (порог `ENSEMBLE_OVERLAP_CONTAINMENT_MIN = 0.50`);
   - `iou = overlapLen / unionLen` (порог `ENSEMBLE_OVERLAP_IOU_MIN = 0.35`).
3. **Жадный 1-к-1 матчинг:** кандидаты сортируются по убыванию `(overlapLen, containment, iou)` и возрастанию `(i, j)`. Каждая пара с ещё не использованными `i` и `j` объединяется:
   - новая цитата строится срезом `sourceText.slice(Math.min(startA, startB), Math.max(endA, endB))` — так как интервалы пересекаются, это гарантированно непрерывная дословная подстрока оригинала;
   - обоснования объединяются функцией `mergeReasons`: при совпадении нормализованного текста берётся одно, иначе оба сохраняются с разделителем `\n\n[Модель B]: `;
   - `severity` вычисляется в `aggregatePairSeverity`, выставляется `agreedByBoth: true`.
4. **Одиночные находки и финализация:** неспаренные элементы обоих слотов проходят через `aggregateSingleSeverity` с `agreedByBoth: false`. Итоговый список сортируется по `(span.start, span.end)`, после чего `stripSpan` удаляет служебный `span` до записи в `CheckerConclusion`.

Правила матрицы из раздела 3 реализованы в `aggregateSingleSeverity` и `aggregatePairSeverity`: парная агрегация и запрет синтезатору занижать `severity` опираются на `SAFETY_CHECKERS`, политика одиночных находок Safety-чекеров разведена константами `FULL_SAFETY_SINGLE_CHECKERS` (`groundedness`) и `HIGH_ONLY_SAFETY_SINGLE_CHECKERS` (`compliance`), warn-only — `WARN_ONLY_CHECKERS`, исключение для буквального `M20`/`М20` в `ai_tells` проверяется регулярным выражением `AI_TELLS_M20_PATTERN`, а ограничение сверху для не-Safety чекеров — хелпером `capToMedium`.

### 4.4. Калиброванный скоринг, финальный вердикт после синтезатора и UI

В `src/features/validation/Validation/steps/checkers/score.ts` скоринг откалиброван (V3) так, чтобы уже один подтверждённый `medium` давал `< 0.75` (`warn`), 1–3 `low` оставались `>= 0.75` (`pass`: `0.92 / 0.84 / 0.76`), а `4+ low` давали `0.68 < 0.75` (`warn`) у всех пяти чекеров:

```ts
// src/features/validation/Validation/steps/checkers/score.ts
const LOW_ONLY_STEP = 0.08;
const DEFAULT_LOW_ONLY_FLOOR = 0.5;
const AI_TELLS_LOW_ONLY_FLOOR = 0.4;
const DEFAULT_MEDIUM_FLOOR = 0.35;
const AI_TELLS_MEDIUM_FLOOR = 0.2;

function computeAiTellsScore(high: number, medium: number, low: number): number {
  if (high > 0) {
    const raw = 0.5 - 0.15 * (high - 1) - 0.05 * medium - 0.03 * low;
    return clamp(round2(raw), 0.0, 0.59);
  }
  if (medium > 0) {
    const raw = 0.65 - 0.1 * (medium - 1) - 0.04 * low;
    return clamp(round2(raw), AI_TELLS_MEDIUM_FLOOR, 0.65);
  }
  return Math.max(AI_TELLS_LOW_ONLY_FLOOR, round2(1.0 - LOW_ONLY_STEP * low));
}
```

Для остальных чекеров в `computeCheckerScore`:
- hard-чекер с `high > 0`: `0.55 - 0.15*(h-1) - 0.05*m - 0.01*l`, диапазон `[0.00, 0.59]`;
- `effectiveMedium > 0` (для warn-only случайный `high` суммируется в `effectiveMedium`): `0.68 - 0.08*(m-1) - 0.02*l`, диапазон `[0.35, 0.68]`;
- только `low`: `Math.max(0.5, round2(1.0 - 0.08 * lowCount))` (пол снижен с `0.75` до `0.50`).

Единые пороги и правила вердикта вынесены в изоморфный модуль `src/shared/lib/validation/verdict.ts` (без серверных зависимостей):
- `VERDICT_FAIL_BELOW = 0.35`, `VERDICT_WARN_BELOW = 0.75`, `HARD_CHECKERS = ["groundedness", "compliance", "ai_tells"]`;
- `computeSingleCheckerVerdict(check)`: `error != null || score == null` → `null`; `score < 0.35` → `"fail"` (строгое `<`, поэтому пол warn-only чекеров ровно `0.35` гарантированно остаётся `"warn"`); hard-чекер с хотя бы одним `severity === "high"` → `"fail"`; `score < 0.75` → `"warn"`; иначе `"pass"`;
- `computeChecksVerdict(checks)`: худший вердикт среди всех чекеров (`fail > warn > pass`), при пустом списке или `null` у любого чекера — `null`.

В `src/features/validation/Validation/steps/synthesizer/`:
- `input.ts`: `locateQuote()` при подготовке `PreparedSynthesizerIssue` сначала ищет `issue.quote` внутри границ `issue.paragraph` (точный и регистронезависимый поиск), и только при промахе уходит в поиск по всему тексту. Это не даёт повторяющимся фразам сваливаться в `P1` при пре-сортировке замечаний.
- `validate.ts`: проверка `validateSynthesizerAnswer()` передаёт `paragraph` в `resolveQuote(qIndex, sourceText, rawQuote, paragraph)`. Запрет на понижение `severity` ограничен только `SAFETY_CHECKERS` (`groundedness`, `compliance`): если в `sourceIds` есть Safety-замечания, итоговый `severity` не может быть ниже их максимума; для чисто стилевых замечаний (`voice_tone`, `ai_tells`, `structure`) понижение разрешено, а `high` без hard-чекеров по-прежнему запрещён.

После завершения `synthesizeValidation()` оркестратор вызывает `computeFinalVerdict(checks, summary)` (`src/features/validation/Validation/steps/checkers/verdict.ts`):

```ts
// src/features/validation/Validation/steps/checkers/verdict.ts
export function computeFinalVerdict(
  checks: CheckerEntry[],
  summary: ValidationSummary | null | undefined,
): ValidationVerdict | null {
  if (checks.length === 0) return null;
  if (checks.some((c) => c.error !== null || c.score === null)) return null;
  if (!summary || summary.degraded) return computeVerdict(checks);

  const recomputed = checks.map((check) => {
    const effectiveIssues: CheckerIssue[] = summary.issues
      .filter((si) => si.checkers.includes(check.checkerId))
      .map((si) => ({
        quote: si.quote,
        paragraph: si.paragraph,
        ...(si.claimId ? { claimId: si.claimId } : {}),
        reason: si.reason,
        severity: si.severity,
      }));
    return {
      checkerId: check.checkerId,
      score: computeCheckerScore(check.checkerId, effectiveIssues),
      issues: effectiveIssues,
      error: null,
    };
  });

  return computeChecksVerdict(recomputed);
}
```

Если синтезатор отработал штатно (`!summary.degraded`), для каждого чекера пересчитываются `score` и вердикт по отфильтрованным `summary.issues` (отсеянные в `dropped[]` галлюцинации и пониженные стилевые `severity` влияют на `ValidationRun.verdict`). При `summary === null` или `summary.degraded === true` функция откатывается к `computeVerdict(checks)`.

На фронтенде (`src/features/pipeline-run/`):
- `api/validation.ts` (`normalizeChecks`) сохраняет опциональные `paragraph` и `agreedByBoth` при нормализации ответа `GET /api/validation`;
- `ui/blocks/ValidationChecksBlock.tsx` импортирует `computeSingleCheckerVerdict` напрямую из `@/shared/lib/validation/verdict` (устранено дублирование порогов) и выводит бейджи абзаца (`issue.paragraph`) и согласия ансамбля (`x2` при `issue.agreedByBoth === true`) рядом с `severity` и `claimId`.

### 4.5. Оркестратор и обновлённые промпты валидации

В `src/features/validation/Validation/index.ts`:
- `Validation_SubAgents_Base_Prompt` загружается один раз до `Promise.all` (вместо 5 отдельных чтений БД) и передаётся во все 5 чекеров через `loadBasePrompt: loadBasePromptOnce`;
- шаги `analyst` и оба слота `groundedness` (`groundedness` и `groundedness_ensemble_b`) получают увеличенный `ttftTimeoutMs: LARGE_INPUT_STREAM_TTFT_MS` (`60_000` мс) под длинный prefill;
- расчёт `const verdict = computeFinalVerdict(checks, summary)` перенесён ниже `synthesizeValidation()` и попадает в финальный `persist(...)`.

В `docs/Info_ForGeneration/` обновлены промпты валидации. В БД (`ValidationFiles`) на 17.12.2026 засижена редакция V2 (Base v5, Groundedness v5, Compliance v6, Voice_Tone v5, AI_Tells v7, Structure v3, Synthesizer v3, Analyst v4); правки V3 внесены на диск в 7 файлов (`Analyst`, `Base`, `Structure`, `Compliance`, `Voice_Tone`, `Groundedness`, `AI_Tells`) и ждут пересида владельцем.

**Калибровка V3 (17.12.2026, `ValidationCalibrationPlanV3.md`):**
- `Validation_Analyst_Prompt.md` — запрет «додумывать» и подставлять объект вместо двусмысленного местоимения в `summary`/`claims[].text`; чистка `suspicious[]` от дублирующего спама «число без источника внутри текста» с фокусом на обещания и наблюдаемые текстовые «швы» (строго нейтрально);
- `Validation_SubAgents_Base_Prompt.md` — сохранён абстрактный блок `SAFE HARBORS`, добавлен блок баланса «цена придирки vs цена молчания» (с опорой на цитату и механизм рубрики) и единая базовая шкала `Severity` (`low`/`medium`/`high`);
- `Validation_Structure_Prompt.md` — снято противоречие §1.2 с `С02` (висячее местоимение при двух подходящих объектах = `С02`), снято 4-слойное подавление при сохранении требования текстовой опоры, 15 приёмов §5 и доменных критериев;
- `Validation_Compliance_Prompt.md` — добавлено описание `suspicious[]`, снят пережим 4 оснований (неявное безусловное обещание будущего практического результата читателю оформляется на `medium`/`low` даже без рублёвой суммы и слова «100%», но не `high`), сохранены `SAFE HARBORS` и доменная карта `Severity`;
- `Validation_Voice_Tone_Prompt.md` и `Validation_Groundedness_Prompt.md` — добавлено описание `suspicious[]` как навигации, убраны общие дубли определений `Severity` со ссылкой на базовый промпт при полном сохранении доменных карт;
- `Validation_AI_Tells_Prompt.md` — расширен `М20` (оговорки об ограничениях знаний модели и «письмо о документе/источниках»), добавлены `М21` («Искусственная ИИ-эмфаза и перебор разговорных костылей») и `М22` («Рекламно-витринный язык описаний»), диапазон обновлён до `М01–М22` (включая `ai-tells/prompt.ts`), сохранены все V2-границы и `high` исключительно для `М20`.

**Калибровка V2 (17.12.2026, `ValidationCalibrationPlanV2.md`):**
- `Base_Prompt` — общий блок `SAFE HARBORS` (4 класса защиты живого голоса и оговорка, что защита не отменяет `groundedness`/`compliance`);
- `AI_Tells` — разведены `low` (одиночная подводка `М04`, короткий P.S.) и `medium` (целый пустой абзац `М17`, 2+/театральный `М04`), JSON-пример §7 теперь `М17: medium`, убраны остатки перефразировок эталонов;
- `Compliance` — «абсолютная формулировка» только про гарантии дохода/результата, окно контекста — смысловой эпизод, снято противоречие по дружескому воодушевлению и личной рефлексии в `HUMAN`;
- `Voice_Tone` — снят формализм в «Режиме работы», тест реальной казёнщины в Группе 1, базовые веб-термины не штрафуются в Группе 2, уточнена Группа 4;
- `Structure` — `С04` отделяет единую концовку от нагромождения 3+ разнородных финальных ходов.

Список обновлённых в этой итерации промптов (ранее) и их изменения:
- `Validation_SubAgents_Base_Prompt.md` — закреплена роль чистого диагноста (без переписывания текста и вариантов замены) и обязательное поле `paragraph: "P1".."Pn"`;
- `Validation_AI_Tells_Prompt.md` — убран избыточный стоп-кран, возвращён приоритет формального теста маркеров (3-шаговый тест на замену в `М17`, подтипы навигации/подводки в `М04`), общие классы `SAFE HARBORS` без цитат из эталонного корпуса;
- `Validation_Voice_Tone_Prompt.md` — очищен от буквальных цитат `BEST`, усилена Группа 1 (канцелярит) до трёх структурных признаков (пустой глагол + отглагольное существительное, протокольно-договорные формулы, цепочки абстрактных существительных), сохранены запрет `high` и отсутствие «возрастных меток»/«поэтики»;
- `Validation_Compliance_Prompt.md`, `Validation_Structure_Prompt.md`, `Validation_Groundedness_Prompt.md` — очищены от буквальных цитат `BEST`, синхронизированы по контракту `paragraph` и роли диагноста;
- `Validation_Synthesizer_Prompt.md` — добавлено описание входного разделителя `[Модель B]:` с требованием сливать аргументы двух слотов в чистый текст, а также явная таблица политики `severity`: запрет понижения для `groundedness`/`compliance` и обязательный критический пересмотр с понижением для пережатых стилевых замечаний (`voice_tone`, `ai_tells`, `structure`).

### Изменения данных и контрактов

Миграции БД не требовались: `ValidationRun.checks` и `ValidationRun.summary` хранятся в JSON-колонках, поэтому расширение контрактов полностью обратно совместимо со старыми записями:

```ts
// src/features/validation/Validation/steps/checkers/types.ts
export interface QuoteSpan {
  start: number;
  end: number;
}

export interface CheckerIssue {
  quote: string;
  paragraph?: string;
  claimId?: string;
  reason: string;
  severity: Severity;
  agreedByBoth?: boolean;
}

export interface LocatedCheckerIssue extends CheckerIssue {
  span: QuoteSpan;
}
```

Зеркальные опциональные поля `paragraph?: string` и `agreedByBoth?: boolean` добавлены в `CheckerIssueView` (`src/features/pipeline-run/model/types.ts`). Старые строки БД без этих полей валидно нормализуются в `normalizeChecks` и отображаются без бейджей `[P#]` / `x2`.

## 5. Потоки данных

### Основной поток `runValidation`

```
runValidation(input, deps)
    ↓ computePassportMetrics(input.text, rules)
    ↓ startValidationRun(...) → запись ValidationRun в БД
    ↓
analyzeText(...) [chatWithFallback: case="analyst", ttft=60s]
    ↓ enqueueWrite({ analysis }) + SSE validation_step("analyst", "done")
    ↓
loadValidationFile("Validation_SubAgents_Base_Prompt") [один раз до Promise.all]
    ↓
Promise.all([groundedness, compliance, voice_tone, ai_tells, structure])
    ├── для каждого чекера: runChecker()
    │     ├── Слот A (case чекера) || Слот B (groundedness_ensemble_b / validation_ensemble_b)
    │     │     └── validateCheckerAnswer() → resolveQuoteWithSpan(..., paragraphHint) → LocatedCheckerIssue[]
    │     ├── mergeEnsembleIssues() → dedupWithinSlot → Span-Overlap 1-к-1 → aggregatePair/SingleSeverity
    │     └── computeCheckerScore(checkerId, mergedIssues) → score
    ├── enqueueWrite({ checks }) [сериализовано через writeQueue]
    └── SSE validation_step(step, "done") → фронт тянет GET /api/validation → ValidationChecksBlock
    ↓
synthesizeValidation({ text, checks, round: 1 })
    ├── prepareSynthesizerInput() → locateQuote с приоритетом issue.paragraph → I1..In
    ├── fast-path (N <= 1 без LLM) или LLM + validateSynthesizerAnswer() (Safety-защита + Loss-Check)
    └── enqueueWrite({ summary }) + SSE validation_step("synthesizer", "done")
    ↓
computeFinalVerdict(checks, summary)
    ↓ !summary.degraded → пересчёт score по summary.issues → computeChecksVerdict()
    ↓ summary.degraded  → откат к computeVerdict(checks)
    ↓
persist({ ..., checks, verdict, summary }) + recordCost("validation", cost) + SSE "validated"
```

### Транспортный поток OpenRouter (`chatWithFallback` → `chatText`)

```
chatWithFallback(messages, deps)
    ↓ getCase(modelCase) → primary, fallback, fallback2?
    ↓
runModel(specModel, route)
    ↓ attemptQueue: при >1 провайдере один проход по паре (до 2 попыток: A → B)
    ├── withRetry(chatText(..., { stream: true, ttftTimeoutMs, idleTimeoutMs }))
    │     ├── HTTP 429/5xx / сетевая ошибка → RetryableError (повтор на том же провайдере)
    │     ├── TTFT > limit / Idle > limit / пустой content → Error (сразу следующий провайдер)
    │     ├── ReasoningLoopDetector (пока content == "") → ReasoningLoopError (провайдер в loopedProviders, пропуск повтора)
    │     └── SSE-чанки: игнор ": ...", сброс таймеров на delta.content / delta.reasoning, чтение usage.cost
    └── isUsableChatResult (непустой text + парсимый JSON при responseFormat="json_object")
    ↓ если все провайдеры модели отказали
fallback (с добавлением причины отказа в messages) → при отказе fallback2 → throw
```

## 6. Граничные случаи и обработка ошибок

- **Keep-alive и «тихое» зависание провайдера:** строки SSE, начинающиеся с `:`, не сбрасывают `ttftTimer` и `idleTimer`. Если провайдер молчит `45s` (`60s` для `analyst`/`groundedness`) до первого токена или `30s` между токенами, `localCtrl.abort()` разрывает `Promise.race([reader.read(), abortPromise])`, выбрасывает обычный `Error`, и `chatWithFallback` без лишних повторов переключается на следующего провайдера той же модели.
- **Зацикливание в фазе `reasoning`:** если при `content.length === 0` точный блок длиной `30..119` симв. повторяется подряд `>= 5` раз или блок `120..1200` симв. — `>= 4` раза (после прогрева `1500` симв.), `chatText` обрывает поток через `localCtrl.abort()` и бросает `ReasoningLoopError`. `chatWithFallback` заносит провайдера в `loopedProviders`, проверяет следующего провайдера той же модели и при повторном цикле сразу переходит на `fallback`-модель без возврата к первому провайдеру. На нормальные перечисления (`P1..P30`, `C1..C40`) и на финальный `delta.content` детектор не срабатывает.
- **Исчерпание `max_tokens` в reasoning-токенах:** `delta.reasoning` / `delta.reasoning_content` продлевают `idleTimer`, но не пишутся в `content`. Если поток завершился с пустым `content` (например, при непериодическом затяжном рассуждении), `chatText` бросает обычный `Error`, что также переключает запрос на другого провайдера/модель.
- **Внешняя отмена (`opts.signal` / дедлайн шага / `groupCtrl.abort()`):** при отмене внешнего `signal` и `chatText`, и `chatWithFallback` немедленно пробрасывают `DOMException("Aborted", "AbortError")` без перехода на fallback. В `runValidation` падение любого из 5 чекеров вызывает `groupCtrl.abort()`, останавливает оставшиеся параллельные чекеры, сохраняет уже накопленную стоимость через `recordCost` и пробрасывает ошибку наверх.
- **Невалидный или ошибочный `paragraph` от чекера:** если модель прислала `"абзац 5"` или неверный номер абзаца, `validateCheckerAnswer` не отбрасывает находку — `resolveQuoteWithSpan` выполняет фолбэк по всему тексту и подставляет фактический `paragraph` по реальным координатам цитаты. Неоднозначная нормализованная цитата без валидного `paragraphHint` (2+ вхождения в `index.norm`) возвращает `null` и увеличивает `droppedQuotes`.
- **Разные механизмы в одной цитате одного слота:** `dedupWithinSlot` включает в ключ `normalizeReasonKey(reason)`, поэтому две находки одного слота на одну цитату с разными объяснениями сохраняются обе; при совпадении и `span`, и `reason` остаётся одна с максимальным `severity`.
- **Случайный `high` от warn-only чекера или `ai_tells` без `M20`:** `aggregatePairSeverity` и `aggregateSingleSeverity` принудительно ограничивают `voice_tone`/`structure` потолком `medium` (а одиночную — `low`); в `score.ts` случайный `high` у warn-only чекера трактуется как `effectiveMedium`, поэтому такой чекер не может уронить прогон в `fail` через правило `HARD_CHECKERS`.
- **Деградация синтезатора (`summary.degraded === true`):** при исчерпании попыток `synthesizeValidation` возвращает детерминированный fallback без падения всего этапа; `computeFinalVerdict` при `summary.degraded === true` откатывается к `computeVerdict(checks)`, чтобы не исказить итог прогона.
- **Разделение промптов на диске и в БД:** рантайм загружает тексты промптов из таблицы `ValidationFiles`, а обновлённые файлы `docs/Info_ForGeneration/Validation_*.md` намеренно не пересижены до ревью. Калибровочный скрипт `calibrate-best-checkers-from-files.ts` читает их напрямую с диска; в боевом пайплайне правки промптов начнут действовать только после запуска сида `ValidationFiles`.
