---

**Дата:** 18.12.2026
**Теги:** #features #validation #calibration #llm-transport #prompts #pipeline-run

---

# Калибровка системы валидации V4 (`CalibrationSystemV4Feature`)

## 1. Зачем

Пять точечных дефектов, выявленных после V3:

1. **Шум и прайминг от `passport.suspicious[]`:** `groundedness` получал список подозрительных мест без необходимости (его источник истины — бандл), а остальные чекеры видели заглушку `"(подозрительных мест нет)"` при пустом массиве; в базовом промпте не было явного правила, что паспорт — карта, а не закрытый список нарушений.
2. **Внутрислотовый дедуп и служебная метка `[Модель B]: `:** `dedupWithinSlot()` схлопывал только точные `(start, end, normalizedReason)`, а `mergeReasons()` склеивал обоснования через `[Модель B]: `, которая протекала в `ValidationRun.summary` на fast-path (`N === 1`) и fallback синтезатора.
3. **Три P1-дефекта привязки цитат и абзацев:** глобальный exact-фолбэк `resolveQuoteWithSpan()` не проверял уникальность; `validateAnalystAnswer()` не передавал `paragraphHint` и не корректировал сдвиги `paragraphIndex`; `validateSynthesizerAnswer()` сохранял сырой `paragraph` модели вместо фактического, а `locateQuote()` при промахе сваливал запись в `"P1"`.
4. **Дыры SSE-транспорта OpenRouter:** `loopDetector.disable()` срабатывал на первом пробельном `delta.content` (`" "`, `"\n"`), а посимвольное зацикливание в длинном JSON (`delta.content`) не перехватывалось; у `analyst` и `groundedness` висело отдельное исключение TTFT `60s`.
5. **Отсутствие сводного среднего `score` в UI:** в шапке `ValidationBlock` был только итоговый `verdict`, без справочного среднего по чекерам.

Серверная математика `score.ts`/`verdict.ts`, схема БД, API-контракты и `agreedByBoth` не менялись.

## 2. Где/что уже было

- **`src/shared/lib/llm/reasoning-loop.ts` (`ReasoningLoopDetector`, `ReasoningLoopError`)** — класс детектора уже параметризуется через `ReasoningLoopDetectorOptions`, поэтому для фазы `content` переиспользован второй инстанс без дублирования Z-функции.
- **`src/shared/lib/llm/llm.ts` (`chatWithFallback`)** — уже добавляет провайдера в `loopedProviders` по `err instanceof ReasoningLoopError`, поэтому ошибки `content`-детектора автоматически переключают провайдера без 3 ретраев.
- **`src/features/validation/Validation/steps/analyst/metrics.ts`** — готовые `buildParagraphSpans`, `formatParagraphTag`, `parseParagraphLabel` для перевода 0-based `paragraphIndex` ↔ 1-based `"P1".."Pn"`.
- **`src/features/validation/Validation/steps/checkers/validate.ts`** — уже передаёт `paragraphHint` в `resolveQuoteWithSpan()` и сохраняет фактический `resolved.paragraph`, изменений не потребовал.
- **`src/features/pipeline-run/ui/common/Badge.tsx`** и **`model/validation-steps.ts`** — готовый `Badge` (`tone="blue"`) и слой `model` для расчёта витринного среднего.

## 3. Архитектура

```text
CalibrationSystemV4
├── Prompt Layer & Builders
│   ├── docs/Info_ForGeneration/Validation_*.md    — примеры suspicious[], правило «карта, не список»,
│   │                                                чистка groundedness и [Модель B] в синтезаторе (засижено в БД)
│   ├── checkers/groundedness/prompt.ts            — suspicious[] полностью удалён
│   └── checkers/{compliance,voice-tone,ai-tells,structure}/prompt.ts
│                                                  — условная секция suspiciousSection (пусто → не выводится)
├── Ensemble Dedup (steps/checkers/dedup.ts)       — внутрислотовый Span-Overlap + нейтральный REASON_SEPARATOR
├── Quote & Paragraph Binding
│   ├── steps/analyst/validate.ts                  — уникальность exact-фолбэка + resolveAt() с автокоррекцией
│   ├── steps/synthesizer/validate.ts              — resolveQuoteWithSpan() + сохранение resolved.paragraph
│   └── steps/synthesizer/input.ts                 — фолбэк locateQuote() на валидный hintedNum вместо "P1"
├── SSE Transport (src/shared/lib/llm/)            — CONTENT_LOOP_* + contentStarted + phase в ReasoningLoopError
│   └── TTFT 45s везде                             — удалена LARGE_INPUT_STREAM_TTFT_MS
└── UI (src/features/pipeline-run/)
    ├── model/validation-steps.ts                  — computeAverageCheckerScore() (только витрина)
    └── ui/blocks/ValidationBlock.tsx              — бейдж «ср. score X.XX» рядом с «итог: verdict»
```

| Модуль / функция | Ответственность | Принимает → возвращает |
|---|---|---|
| `dedupWithinSlot` (`checkers/dedup.ts`) | Склейка пересекающихся/вложенных `span` внутри одного слота (вкл. цепочки 3+) | `(sourceText, LocatedCheckerIssue[])` → `LocatedCheckerIssue[]` |
| `mergeReasons` (`checkers/dedup.ts`) | Безусловное сложение непустых `reason` через `"\n\n---\n\n"` без `[Модель B]: ` | `(string, string)` → `string` |
| `resolveQuoteWithSpan` (`analyst/validate.ts`) | Поиск цитаты: в `paragraphHint` → уникальный exact → уникальный normalized | `(index, sourceText, rawQuote, hint?)` → `ResolvedQuoteSpan \| null` |
| `resolveAt` (`analyst/validate.ts`) | Вызов `resolveQuoteWithSpan` с `P${idx+1}` и возврат фактического 0-based `paragraphIndex` | `(q, zeroBasedIdx)` → `{ quote, paragraphIndex } \| null` |
| `chatText` (`shared/lib/llm/openrouter.ts`) | Два детектора (`reasoning` / `content`), отключение `reasoning`-детектора на непробельном контенте | `(messages, opts)` → `Promise<ChatResult>` |
| `computeAverageCheckerScore` (`pipeline-run/model/validation-steps.ts`) | Справочное арифметическое среднее `score` по чекерам (`checks` или живые `subSteps`) | `ValidationData` → `number \| null` |

## 4. Реализация

### 4.1. Промпты и условный `passport.suspicious[]`

- **`groundedness/prompt.ts`:** секция `suspicious[]` полностью вырезана — после `Числа (numbers):` сразу идёт `БАНДЛ (...)`. Из `Validation_Groundedness_Prompt.md` упоминание `suspicious[]` убрано.
- **`compliance`, `voice-tone`, `ai-tells`, `structure`:** везде используется `(passport.suspicious ?? [])`, а секция рендерится только если есть строки:

```ts
// src/features/validation/Validation/steps/checkers/ai-tells/prompt.ts
const suspicious = (passport.suspicious ?? [])
  .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
  .join("\n");
// При пустом suspicious[] секцию целиком не выводим, чтобы не создавать негативный прайминг.
const suspiciousSection = suspicious
  ? ["Подозрительные места (suspicious):", suspicious, ""]
  : [];
```

- **`Validation_Analyst_Prompt.md`:** к примеру обещания в `### suspicious[]` добавлены 3 нейтральных примера текстовых «швов» (висячее местоимение, расхождение фактов между абзацами, чужеродный пункт списка).
- **`Validation_SubAgents_Base_Prompt.md`:** добавлено правило «паспорт аналитика — карта, а не закрытый список» (проходить весь текст от `[P1]` до `[Pn]`).

### 4.2. Дедуп внутри слота и нейтральный разделитель обоснований

```ts
// src/features/validation/Validation/steps/checkers/dedup.ts
const REASON_SEPARATOR = "\n\n---\n\n";

function mergeReasons(reasonA: string, reasonB: string): string {
  const a = reasonA.trim();
  const b = reasonB.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a}${REASON_SEPARATOR}${b}`;
}
```

`measureSpanOverlap(a, b)` вынесен в общую функцию для внутрислотового и межслотового матчинга (точное совпадение `span`, либо `containment >= ENSEMBLE_OVERLAP_CONTAINMENT_MIN || iou >= ENSEMBLE_OVERLAP_IOU_MIN`).

```ts
// src/features/validation/Validation/steps/checkers/dedup.ts
function dedupWithinSlot(sourceText: string, issues: LocatedCheckerIssue[]): LocatedCheckerIssue[] {
  const sorted = [...issues].sort((a, b) => a.span.start - b.span.start || b.span.end - a.span.end);
  const clusters: LocatedCheckerIssue[] = [];

  for (const item of sorted) {
    let matchIdx = clusters.findIndex((c) => measureSpanOverlap(c.span, item.span) !== null);
    if (matchIdx === -1) {
      clusters.push(item);
      continue;
    }
    clusters[matchIdx] = mergeLocatedCluster(sourceText, clusters[matchIdx], item);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let k = clusters.length - 1; k >= 0; k -= 1) {
        if (k === matchIdx) continue;
        if (measureSpanOverlap(clusters[matchIdx].span, clusters[k].span) !== null) {
          const targetIdx = Math.min(matchIdx, k);
          const removeIdx = Math.max(matchIdx, k);
          clusters[targetIdx] = mergeLocatedCluster(sourceText, clusters[targetIdx], clusters[removeIdx]);
          clusters.splice(removeIdx, 1);
          matchIdx = targetIdx;
          expanded = true;
          break;
        }
      }
    }
  }
  return clusters;
}
```

- `mergeLocatedCluster()` берёт `[min(start), max(end)]`, срез `sourceText.slice(start, end)`, `paragraph` от элемента с меньшим `start`, `prev.claimId ?? item.claimId`, `maxSeverity`, `mergeReasons`.
- В `Validation_Synthesizer_Prompt.md` (§1.2, §3.2, самопроверка п. 5) удалены `[Модель B]:`, `[Модель B]`, «первая модель», «второй слот» — синтезатор переписывает объединённые через `---` обоснования в связный текст.
- Примечание: в `steps/synthesizer/fallback.ts` осталась прежняя склейка `uniqueReasons.join("\n")` с дедупом по `seenReasons` (вне скоупа V4).

### 4.3. Совместный фикс привязки цитат и фактических абзацев

```ts
// src/features/validation/Validation/steps/analyst/validate.ts
const exactIdx = sourceText.indexOf(rawQuote);
if (exactIdx !== -1) {
  if (sourceText.indexOf(rawQuote, exactIdx + 1) !== -1) return null;
  const end = exactIdx + rawQuote.length;
  return { quote: rawQuote, start: exactIdx, end, paragraph: paragraphLabelForOffset(spans, exactIdx) };
}
```

```ts
// src/features/validation/Validation/steps/analyst/validate.ts
const resolveAt = (q: string, zeroBasedIdx: number): { quote: string; paragraphIndex: number } | null => {
  const resolved = resolveQuoteWithSpan(qIndex, sourceText, q, `P${zeroBasedIdx + 1}`);
  if (!resolved) return null;
  const pNum = parseParagraphLabel(resolved.paragraph);
  const actualIdx = pNum !== null && pNum >= 1 && pNum <= paragraphCount ? pNum - 1 : zeroBasedIdx;
  return { quote: resolved.quote, paragraphIndex: actualIdx };
};
```

- Применено ко всем 6 блокам с индексами: `claims`, `numbers`, `timeline` (итоговый `paragraphIndex` берётся по первому элементу), `repetitions` (индивидуальный hint на каждую пару `(quotes[k], indexes[k])`), `voiceObservations`, `suspicious`. `transitions` и `title` вызывают `resolveQ` без hint.
- В `steps/synthesizer/validate.ts` вызов `resolveQuote()` заменён на `resolveQuoteWithSpan()` с сохранением `resolved.paragraph` и `resolved.quote`.
- В `steps/synthesizer/input.ts` (`locateQuote`) при `charStart === -1` возвращается валидный `spans[hintedNum - 1]`, а `"P1" / 0` — только при отсутствии валидного `paragraphHint`.

### 4.4. SSE-транспорт OpenRouter и единый TTFT `45s`

```ts
// src/shared/lib/llm/config.ts
export const CONTENT_LOOP_WINDOW_CHARS = 8_000;
export const CONTENT_LOOP_WARMUP_CHARS = 3_000;
export const CONTENT_LOOP_CHECK_INTERVAL_CHARS = 500;
export const CONTENT_LOOP_MIN_PERIOD = 40;
export const CONTENT_LOOP_MAX_PERIOD = 1_200;
export const CONTENT_LOOP_SHORT_PERIOD_THRESHOLD = 120;
export const CONTENT_LOOP_MIN_REPEATS_SHORT = 8;
export const CONTENT_LOOP_MIN_REPEATS_LONG = 6;
```

```ts
// src/shared/lib/llm/openrouter.ts
if (deltaContent.length > 0) {
  if (!contentStarted && deltaContent.trim().length > 0) {
    contentStarted = true;
    reasoningLoopDetector.disable();
  }
  content += deltaContent;
  const contentLoopMatch = contentLoopDetector.push(deltaContent);
  if (contentLoopMatch) {
    localCtrl.abort();
    const msg = `OpenRouter content loop detected (period=${contentLoopMatch.period}, repeats=${contentLoopMatch.repeats}, elapsed=${secs()}, contentChars=${contentLoopDetector.reasoningChars}, sample="${contentLoopMatch.sample}")`;
    console.log(`${tag} ← ${msg}`);
    throw new ReasoningLoopError(msg, {
      period: contentLoopMatch.period,
      repeats: contentLoopMatch.repeats,
      reasoningChars: contentLoopDetector.reasoningChars,
      sample: contentLoopMatch.sample,
      phase: "content",
    });
  }
}
```

- `ReasoningLoopError` получил опциональное `phase: "reasoning" | "content"` (дефолт `"reasoning"`). Имя поля `reasoningChars` оставлено для обратной совместимости (при `phase === "content"` хранит длину `content`).
- `LARGE_INPUT_STREAM_TTFT_MS` удалена из `validation.config.ts`, `Validation/index.ts` и `run-slop-benchmark.ts` — все шаги работают на `DEFAULT_STREAM_TTFT_MS = 45_000`.

### 4.5. Витринный средний `score` в UI

```ts
// src/features/pipeline-run/model/validation-steps.ts
export function computeAverageCheckerScore(data: ValidationData): number | null {
  const checks = data.checks ?? [];
  const scores: number[] = [];

  if (checks.length > 0) {
    for (const check of checks) {
      if (typeof check.score === "number" && Number.isFinite(check.score)) scores.push(check.score);
    }
  } else {
    for (const step of VALIDATION_STEP_ORDER) {
      if (step === "analyst" || step === "synthesizer") continue;
      const sub = data.subSteps[step];
      if (sub?.status === "done" && sub.error == null && typeof sub.check?.score === "number" && Number.isFinite(sub.check.score)) {
        scores.push(sub.check.score);
      }
    }
  }

  if (scores.length === 0) return null;
  return scores.reduce((sum, s) => sum + s, 0) / scores.length;
}
```

В `ValidationBlock.tsx` рядом с `итог: {data.verdict}` выводится `<Badge tone="blue">ср. score {avgScore.toFixed(2)}</Badge>` при `avgScore !== null`. Расхождение с планом: у `CheckerConclusionView` нет поля `error` (ошибочные чеки отсекаются в `normalizeChecks` по `score`), поэтому проверка `error == null` делается только на `ValidationSubStepView`.

### Актуальные версии в БД (`ValidationFiles`)

Пересид выполнен `npx tsx src/features/validation/scripts/seed-validation-files.ts` (8 строк):
`Base v6`, `Analyst v5`, `Groundedness v6`, `Compliance v7`, `Voice_Tone v6`, `AI_Tells v8`, `Structure v4`, `Synthesizer v5`.

## 5. Потоки данных

```text
SSE-стрим OpenRouter (chatText)
    ├── delta.content (пробелы)      → contentStarted остаётся false, reasoning-детектор активен
    ├── delta.content (непробельный) → contentStarted = true, reasoningLoopDetector.disable()
    ├── delta.content (поток)        → contentLoopDetector (8000 / 3000 / 8 / 6) → ReasoningLoopError(phase:"content")
    └── delta.reasoning (до content) → reasoningLoopDetector → ReasoningLoopError(phase:"reasoning")
    ↓ chatWithFallback → loopedProviders → следующий провайдер / fallback

runValidation(input) [единый TTFT = 45s]
    ↓ validateAnalystAnswer() → resolveAt(quote, P${idx+1}) → автокоррекция paragraphIndex
    ↓ build*Messages() → groundedness без suspicious; остальные 4 с suspicious только если непуст
    ↓ mergeEnsembleIssues() → dedupWithinSlot(sourceText, slot) → Span-Overlap A↔B → mergeReasons("\n\n---\n\n")
    ↓ prepareSynthesizerInput() / validateSynthesizerAnswer() → locateQuote(hintedNum) / resolved.paragraph
    ↓ UI: ValidationBlock → computeAverageCheckerScore(data) → бейдж «ср. score X.XX» рядом с verdict
```

## 6. Граничные случаи и обработка ошибок

- **Повторяющаяся точная цитата без `paragraphHint`:** `resolveQuoteWithSpan()` возвращает `null` и не переходит к нормализованному поиску — неоднозначные цитаты без валидного абзаца дропаются, а с верным `paragraphIndex` находятся внутри границ абзаца.
- **Ошибочный `paragraphIndex` (например, off-by-one):** `findQuoteInRange()` в указанном абзаце промахивается → глобальный уникальный поиск находит реальный абзац → `resolveAt()` / `validateSynthesizerAnswer()` перезаписывают `paragraphIndex` / `paragraph`.
- **Непересекающиеся дубли одной фразы в одном абзаце внутри слота:** `measureSpanOverlap()` возвращает `null`, поэтому оба вхождения остаются отдельными находками.
- **Пустой или отсутствующий `reason` при склейке:** `mergeReasons()` возвращает непустую сторону без висячего `---`.
- **Цепочки 3+ пересекающихся цитат в слоте:** после расширения `span` цикл внутри `dedupWithinSlot()` дотягивает задетые соседние кластеры.
- **Ограничение `maxReasoningOnlyMs` / смена `temperature`:** сознательно отсутствуют — не обрывают валидные долгие рассуждения.
- **Пустой `suspicious[]`:** у 4 чекеров секция и строка-заглушка не рендерятся, тройных переносов строк не образуется.
