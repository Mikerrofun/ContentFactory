# План реализации: калибровка этапа валидации V4 (`ValidationCalibrationPlanV4`)

> **Статус:** 📋 План не реализован (финализирован 18.12.2026)  
> **Основание:** аудит документации `CalibrationSystemV3Feature.md` и `ValidationCalibrationFeature.md`, сверка с кодом `src/features/validation/`, `src/shared/lib/llm/` и `src/features/pipeline-run/`, а также решения владельца продукта.

---

## 0. Цель и жёсткие границы (что НЕ входит в задачу)

Задача охватывает пять точечных улучшений этапа валидации и общего SSE-транспорта без перестройки существующей архитектуры и без миграций БД:
1. Уточнение промптов и условного проброса `passport.suspicious[]` (убрать шум и негативный прайминг, обозначить паспорт как карту, а не закрытый список).
2. Переход внутрислотового дедупа (`dedupWithinSlot`) на склейку по пересечению `span` без потери обоснований и удаление служебной метки `[Модель B]: ` из `mergeReasons` и промпта синтезатора.
3. Совместное закрытие трёх P1-дефектов привязки цитат и фактических абзацев (`analyst`, `resolveQuoteWithSpan`, `synthesizer`).
4. Усиление общего SSE-транспорта OpenRouter: фикс раннего отключения `ReasoningLoopDetector`, мягкий детектор точных циклов на `delta.content` и единый TTFT `45s` без исключений.
5. Вывод витринного среднего `score` по чекерам **строго на фронтенде** в шапке `ValidationBlock`.

### Строго ВНЕ скоупа (НЕ реализовывать)
- **Таймер `maxReasoningOnlyMs` / лимит токенов `reasoning`** — не добавлять (чтобы не обрывать долгие, но валидные рассуждения моделей).
- **Изменение `temperature`** (ни на ретрае после `ReasoningLoopError`, ни в x2-слотах) — не трогать.
- **Проброс `agreedByBoth` через синтезатор** — уже вынесено в `PeregenerationPlan.md`, здесь не трогать.
- **Логика `score.ts` и `verdict.ts`** (серверная математика оценок и вердиктов) — не менять; средний `score` считается и отображается исключительно в UI.
- **Схема БД, Prisma-миграции, API-контракты, пересид `ValidationFiles` и живые LLM-прогоны** — вне этой задачи.
- **Создание/обновление документации и техзаметок** — не выполнять в рамках реализации (готовится отдельно после реализации).

---

## 1. Контекст проекта: файлы для изучения перед началом работы

Изучи строго перечисленные модули — остальной репозиторий сканировать не требуется.

### 1.1. Общий SSE-транспорт (`src/shared/lib/llm/`)
1. `src/shared/lib/llm/config.ts`
   - **Что искать:** `DEFAULT_STREAM_TTFT_MS` (`45_000`), `DEFAULT_STREAM_IDLE_MS` (`30_000`), константы `REASONING_LOOP_*` (`WINDOW_CHARS = 6_000`, `WARMUP_CHARS = 1_500`, `CHECK_INTERVAL_CHARS = 250`, `MIN_PERIOD = 30`, `MAX_PERIOD = 1_200`, `SHORT_PERIOD_THRESHOLD = 120`, `MIN_REPEATS_SHORT = 5`, `MIN_REPEATS_LONG = 4`).
   - **Зачем:** единая точка хранения дефолтов транспорта и порогов детекторов циклов (сюда же выносятся консервативные пороги для `content`-детектора).
2. `src/shared/lib/llm/reasoning-loop.ts`
   - **Что искать:** класс `ReasoningLoopDetector` (конструктор принимает `ReasoningLoopDetectorOptions`), чистую функцию `detectExactSuffixLoop()`, класс ошибки `ReasoningLoopError`.
   - **Зачем:** класс уже параметризуется через опции и полностью переиспользуется вторым инстансом для мягкого контроля `delta.content` без написания нового алгоритма.
3. `src/shared/lib/llm/openrouter.ts`
   - **Что искать:** функцию `chatText()`, обработку чанков в `processLine()` (строки ~141–178): логику `receivedFirstToken`, `ttftTimer`, `idleTimer`, `loopDetector.disable()` при `deltaContent.length > 0`, `loopDetector.push(deltaReasoning)` при `content.length === 0`.
   - **Зачем:** точка фикса преждевременного отключения `loopDetector` на пробельных символах и точка подключения второго мягкого детектора на `delta.content`.
4. `src/shared/lib/llm/llm.ts`
   - **Что искать:** обработку `ReasoningLoopError` в `runModel()` (добавление провайдера в `loopedProviders` и переход на следующего провайдера без 3 ретраев).
   - **Зачем:** убедиться, что `ReasoningLoopError` (или общий класс ошибки зацикливания потока, наследуемый/используемый тем же механизмом) от `content`-детектора автоматически даёт то же поведение `chatWithFallback`.

### 1.2. Конфигурация и оркестратор валидации (`src/features/validation/Validation/`)
5. `src/features/validation/Validation/config/validation.config.ts`
   - **Что искать:** константу `LARGE_INPUT_STREAM_TTFT_MS = 60_000`, константы `ENSEMBLE_OVERLAP_CONTAINMENT_MIN = 0.5` и `ENSEMBLE_OVERLAP_IOU_MIN = 0.35`.
   - **Зачем:** место удаления `LARGE_INPUT_STREAM_TTFT_MS` и (при необходимости) размещения порога внутрислотового перекрытия/вложенности `span`, если он будет отличаться от констант x2-матчинга.
6. `src/features/validation/Validation/index.ts`
   - **Что искать:** передачу `ttftTimeoutMs: LARGE_INPUT_STREAM_TTFT_MS` в `makeChatAnalyst()` и в оба вызова `makeTrackedChat("groundedness", ...)` / `makeTrackedChat("groundedness_ensemble_b", ...)`.
   - **Зачем:** убрать переопределения TTFT, чтобы все шаги валидации работали на общем `DEFAULT_STREAM_TTFT_MS = 45_000`.
7. `src/features/validation/scripts/run-slop-benchmark.ts`
   - **Что искать:** импорт и передачу `LARGE_INPUT_STREAM_TTFT_MS`.
   - **Зачем:** не оставить битый импорт после удаления константы из `validation.config.ts`.

### 1.3. Привязка цитат, валидатор аналитика и синтезатора
8. `src/features/validation/Validation/steps/analyst/metrics.ts`
   - **Что искать:** `ParagraphSpan`, `buildParagraphSpans()`, `formatParagraphTag()`, `parseParagraphLabel()`.
   - **Зачем:** готовые хелперы преобразования 0-based `paragraphIndex` ↔ 1-based метки `"P1".."Pn"`.
9. `src/features/validation/Validation/steps/analyst/validate.ts`
   - **Что искать:** `resolveQuoteWithSpan()` (строки ~161–202, особенно ветку глобального exact-поиска `sourceText.indexOf(rawQuote)` без проверки второго вхождения) и `validateAnalystAnswer()` (строки ~217–390, где `resolveQ` вызывает `resolveQuote` без `paragraphHint`, а `paragraphIndex` проверяется только через `inRange()`).
   - **Зачем:** точка совместного исправления P1-дефектов аналитика и `resolveQuoteWithSpan`.
10. `src/features/validation/Validation/steps/synthesizer/validate.ts` и `src/features/validation/Validation/steps/synthesizer/input.ts`
    - **Что искать:** вызов `resolveQuote()` и запись `paragraph` в `validateSynthesizerAnswer()`; функцию `locateQuote()` в `input.ts` (фолбэк на `"P1"` при промахе поиска).
    - **Зачем:** переход на `resolveQuoteWithSpan` с сохранением фактического `resolved.paragraph` и корректный фолбэк локации в `locateQuote()`.

### 1.4. Дедупликация x2-ансамбля и промпт-билдеры чекеров
11. `src/features/validation/Validation/steps/checkers/dedup.ts`
    - **Что искать:** `dedupWithinSlot()` (ключ по `normalizeReasonKey(reason)`), `mergeReasons()` (проверка равенства и `\n\n[Модель B]: `), `mergeEnsembleIssues()` (построение широкого `span` и среза `sourceText.slice(start, end)`).
    - **Зачем:** переработка внутрислотового дедупа на склейку по `span` и перевод склейки `reason` на нейтральный разделитель.
12. Промпт-билдеры чекеров:
    - `src/features/validation/Validation/steps/checkers/groundedness/prompt.ts`
    - `src/features/validation/Validation/steps/checkers/compliance/prompt.ts`
    - `src/features/validation/Validation/steps/checkers/voice-tone/prompt.ts`
    - `src/features/validation/Validation/steps/checkers/ai-tells/prompt.ts`
    - `src/features/validation/Validation/steps/checkers/structure/prompt.ts`
    - **Что искать:** формирование и подстановку секции `"Подозрительные места (suspicious):"` и заглушки `"(подозрительных мест нет)"`.
    - **Зачем:** полностью удалить блок из `groundedness` и сделать рендер блока условным у остальных четырёх чекеров.

### 1.5. Промпты валидации на диске (`docs/Info_ForGeneration/`)
13. `docs/Info_ForGeneration/Validation_Analyst_Prompt.md` — раздел `### suspicious[]` и `## Пример формы`.
14. `docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md` — вводная часть / баланс проверки (добавление правила «паспорт как карта, а не закрытый список»).
15. `docs/Info_ForGeneration/Validation_Groundedness_Prompt.md` — раздел `## Что входит в запрос` (удаление упоминания `suspicious[]`).
16. `docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md` — строки с упоминанием `[Модель B]:` и меток слотов (разделы 1, 3, финальная самопроверка).

### 1.6. Фронтенд валидации (`src/features/pipeline-run/`)
17. `src/features/pipeline-run/ui/blocks/ValidationBlock.tsx`
    - **Что искать:** верхнюю шапку блока (рядом с бейджем `итог: {data.verdict}`), доступность `data.checks` и `data.subSteps`.
    - **Зачем:** единственная точка рендера общей шапки валидации (работает и в живом прогоне, и в истории из БД, и в `/compare`).
18. `src/features/pipeline-run/model/validation-steps.ts` и `src/features/pipeline-run/model/types.ts`
    - **Что искать:** `ValidationData`, `CheckerConclusionView`, `VALIDATION_STEP_ORDER` (какие шаги являются чекерами, а какие — `analyst` / `synthesizer`).
    - **Зачем:** разместить чистый фронтовый хелпер расчёта среднего `score` в слое `model` фичи `pipeline-run` без дублирования в UI-компоненте.

### 1.7. Существующие тесты для обновления
19. `src/features/validation/Validation/__tests__/analyst/analyst.test.ts`
20. `src/features/validation/Validation/__tests__/groundedness/groundedness.test.ts`
21. `src/features/validation/Validation/__tests__/compliance/compliance.test.ts`
22. `src/features/validation/Validation/__tests__/voice-tone/voice-tone.test.ts`
23. `src/features/validation/Validation/__tests__/ai-tells/ai-tells.test.ts`
24. `src/features/validation/Validation/__tests__/structure/structure.test.ts`
25. `src/features/validation/Validation/__tests__/checkers/ensemble-parallel.test.ts`
26. `src/features/validation/Validation/__tests__/synthesizer/synthesizer.test.ts`
27. `src/features/validation/Validation/__tests__/transport/openrouter-stream.test.ts`
28. `src/features/validation/Validation/__tests__/transport/reasoning-loop.test.ts`

---

## 2. Пошаговое описание требуемого поведения (Flow)

### Этап 1. Промпты валидации и проброс `passport.suspicious[]`

#### 1.1. Примеры `suspicious[]` в промпте аналитика
- В `docs/Info_ForGeneration/Validation_Analyst_Prompt.md` в разделе `### suspicious[]` (или в `## Пример формы`) минимально дополнить иллюстрации: к существующему примеру с обещанием результата добавить 2–3 компактных строго нейтральных примера текстовых «швов» (висячее местоимение между двумя объектами, расхождение фактов/цифр между абзацами, чужеродный пункт списка).
- В `steps/analyst/validate.ts` политика валидации остаётся прежней: пустой массив `suspicious: []` валиден, принудительно требовать непустой массив нельзя.

#### 1.2. Удаление `suspicious[]` из `groundedness`
- В `steps/checkers/groundedness/prompt.ts` (`buildGroundednessMessages`) полностью убрать сборку и вывод блока `"Подозрительные места (suspicious):"`. В `user`-сообщении после `"Числа (numbers):"` сразу идёт блок `"БАНДЛ (единственный источник подтверждения сведений поста):"`.
- В `docs/Info_ForGeneration/Validation_Groundedness_Prompt.md` (раздел `## Что входит в запрос`) убрать упоминание `suspicious[]` из описания паспорта.

#### 1.3. Условный вывод `suspicious[]` у четырёх остальных чекеров
- В `compliance/prompt.ts`, `voice-tone/prompt.ts`, `ai-tells/prompt.ts` и `structure/prompt.ts`:
  - Читаем `(passport.suspicious ?? [])`.
  - Если массив **непуст**, включаем блок `"Подозрительные места (suspicious):"` со строками в прежнем каноническом формате `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`.
  - Если массив **пуст**, всю секцию (`"Подозрительные места (suspicious):"` и строку-заглушку `"(подозрительных мест нет)"`) **полностью не включаем** в `user`-сообщение (без лишних пустых строк на стыке соседних блоков).
- Убедиться, что в `ai-tells/prompt.ts` и `structure/prompt.ts` также используется защитный `(passport.suspicious ?? [])`, как в `compliance` и `voice-tone`.

#### 1.4. Правило «паспорт — карта и стартовые точки, а не закрытый список»
- В `docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md` (единая точка для всех 5 чекеров, чтобы не дублировать по доменным промптам) добавить лаконичный подпункт (в блок баланса проверки или сразу перед ним):
  - Паспорт аналитика (включая `suspicious[]`, `voiceObservations[]`, `repetitions[]` и др.) — это **карта и стартовые точки внимания**, а **не закрытый список нарушений**.
  - Чекер обязан проверить ориентиры из карты, но не ограничиваться ими: необходимо самостоятельно пройти весь текст поста от `[P1]` до `[Pn]` по своей рубрике и фиксировать реальные дефекты даже в тех абзацах, которые аналитик не отметил.
  - При этом сохраняется прежний баланс: никакие находки «из воздуха» без дословной цитаты и механизма рубрики не допускаются.

---

### Этап 2. Дедупликация внутри слота и чистка `mergeReasons` (`dedup.ts` + синтезатор)

#### 2.1. Внутрислотовый дедуп (`dedupWithinSlot`) строго по `span`
- **Вход:** `sourceText: string` и массив `LocatedCheckerIssue[]` одного слота (сигнатуру внутренней функции `dedupWithinSlot(sourceText, issues)` расширить параметром `sourceText`, который уже доступен в `mergeEnsembleIssues`).
- **Удаляемое поведение:** убрать `normalizeReasonKey(reason)` из логики группировки внутри слота.
- **Требуемый flow внутри `dedupWithinSlot`:**
  1. Отсортировать или последовательно обойти находки слота в порядке `(span.start ASC, span.end DESC)` (чтобы более широкие цитаты обрабатывались стабильно и детерминированно).
  2. Сравнивать очередную находку с уже накопленными кластерами этого же слота **строго по координатам `span`** (используя те же критерии перекрытия/вложенности, что и между слотами — `overlapLen > 0` и `containment >= ENSEMBLE_OVERLAP_CONTAINMENT_MIN || iou >= ENSEMBLE_OVERLAP_IOU_MIN`, либо точное совпадение `span`).
     - *Важно:* если в одном абзаце два **непересекающихся** вхождения одной фразы в разных местах абзаца, их `span` не пересекаются — они остаются двумя отдельными находками (не теряем вторую локацию).
  3. При попадании в существующий кластер объединить в одну запись:
     - `span`: объединяющий интервал `{ start: Math.min(prev.span.start, item.span.start), end: Math.max(prev.span.end, item.span.end) }`;
     - `quote`: дословный срез `sourceText.slice(start, end)` (поскольку интервалы пересекаются, это гарантированно непрерывная подстрока исходного текста);
     - `paragraph`: метка абзаца от элемента с меньшим `span.start` (с фолбэком на второй);
     - `claimId`: сохранить `prev.claimId ?? item.claimId`;
     - `severity`: `maxSeverity(prev.severity, item.severity)`;
     - `reason`: **просто сложить** оба обоснования через единый нейтральный разделитель (см. §2.2), без попыток вычитать или искать словесные дубли.
  4. Если после расширения `span` объединённый кластер начинает перекрывать следующий элемент (цепочка из 3+ пересекающихся цитат одного слота), повторная проверка против текущего `span` кластера естественным образом подхватит его в тот же кластер.
  5. Убедиться, что существующая проверка `isM20Issue(checkerId, reason)` продолжает корректно находить маркер `М20`/`M20` в объединённой строке `reason`.

#### 2.2. Удаление `[Модель B]: ` и проверки равенства в `mergeReasons`
- В `steps/checkers/dedup.ts`:
  - Вынести нейтральный разделитель обоснований в локальную именованную константу (например, `REASON_SEPARATOR = "\n\n---\n\n"`).
  - В `mergeReasons(reasonA, reasonB)`: убрать проверку `normalizeReasonKey(a) === normalizeReasonKey(b)` и убрать префикс `[Модель B]: `; возвращать `${reasonA.trim()}${REASON_SEPARATOR}${reasonB.trim()}` (с безопасной обработкой случая, если одна из строк после `trim()` пуста — тогда вернуть непустую без разделителя).
  - Использовать ту же `mergeReasons()` и в `dedupWithinSlot()`, и в `mergeEnsembleIssues()`.
  - Удалить ставшие неиспользуемыми хелперы (например, `normalizeReasonKey`, если он больше нигде в `dedup.ts` не вызывается).
- В `docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md`:
  - Убрать все упоминания `[Модель B]:`, `[Модель B]`, «первая модель», «второй слот» (раздел 1 п. 2, раздел 3 п. 2, финальная самопроверка п. 5).
  - Сформулировать нейтрально: если во входном замечании несколько объединённых обоснований (разделённых `---` или абзацами), синтезатор сводит их в одно связное самодостаточное описание без повторов и без потери аргументов.
- **Эффект на fast-path и fallback синтезатора:** при `items.length === 1` (`steps/synthesizer/index.ts`) и при `degraded: true` (`steps/synthesizer/fallback.ts`) в `ValidationRun.summary` больше никогда не утечёт служебная строка `[Модель B]: `.

---

### Этап 3. Исправление P1-дефектов привязки цитат и фактических абзацев

> **Порядок и связность:** пункты §3.1 и §3.2 **взаимозависимы** и обязаны внедряться вместе. Включение проверки уникальности в глобальном exact-фолбэке (§3.2) без передачи `paragraphHint` в валидаторе аналитика (§3.1) сломает повторяющиеся цитаты в `repetitions[]`, `claims[]` и `numbers[]`. Валидатор 5 чекеров (`steps/checkers/validate.ts`) уже передаёт `paragraphHint` в `resolveQuoteWithSpan` и сохраняет `resolved.paragraph` — его менять не нужно.

#### 3.1. Проверка и автокоррекция `paragraphIndex` в валидаторе аналитика
- В `steps/analyst/validate.ts` (`validateAnalystAnswer`):
  - Сохранить существующую структурную проверку `inRange(paragraphIndex, paragraphCount)` (отсев нецелых, отрицательных и выходящих за пределы индексов).
  - Вместо `resolveQ(q)` (без `paragraphHint`) использовать хелпер поверх `resolveQuoteWithSpan(qIndex, sourceText, q, hint)`, где `hint` строится из 0-based индекса модели как `P${paragraphIndex + 1}` (переиспользуя `parseParagraphLabel` для обратного перевода `resolved.paragraph` → 0-based `actualIndex = parsed - 1`).
  - Применить этот flow ко всем блокам паспорта, несущим `paragraphIndex` / `paragraphIndexes`:
    1. `claims[]`: передать hint `P${item.paragraphIndex + 1}` → если `resolved === null`, увеличить `droppedQuotes` и пропустить; иначе сохранить `quote: resolved.quote` и **фактический** `paragraphIndex: actualIndex`.
    2. `numbers[]`: аналогично (плюс сохранить проверку `resolved.quote.includes(value)`).
    3. `timeline[]`: для `quotes` передавать hint `P${item.paragraphIndex + 1}`; если все цитаты привязались, `paragraphIndex` брать по первой цитате (`actualIndex` первого элемента, т.к. у `sequence`/`cause` вторая цитата может находиться в другом абзаце — для второй цитаты поиск по hint первого абзаца промахнётся и безопасно перейдёт в глобальный фолбэк).
    4. `repetitions[]`: для каждой пары `(quotes[k], indexes[k])` передавать индивидуальный hint `P${indexes[k] + 1}` и записывать фактический `actualIndexes[k]`.
    5. `voiceObservations[]`: передать hint `P${item.paragraphIndex + 1}` и сохранить фактический `actualIndex`.
    6. `suspicious[]`: передать hint `P${item.paragraphIndex + 1}` и сохранить фактический `actualIndex`.
  - Блоки без `paragraphIndex` (`transitions.openings`, `transitions.finale`, `title.quote`): по-прежнему вызывать `resolveQuoteWithSpan` без hint.
    - *Нюанс для `transitions`*: если `openings`/`finale` содержат короткую фразу, встречающуюся в тексте дважды, глобальная проверка уникальности (§3.2) отсеет её; проверить в тестах, что валидные зачины/финалы проходят штатно (обычно они длиной 3–8 слов и уникальны, а при неоднозначности `transitions` всё равно мягко фильтрует через `flatMap` без падения паспорта).
  - **Побочный плюс:** если аналитик перепутал 0-based и 1-based индексацию (ошибся на +1 в пределах `0..paragraphCount-1`), поиск в указанном абзаце не найдёт цитату, глобальный фолбэк найдёт её в реальном абзаце и **автоматически исправит `paragraphIndex`** до попадания паспорта в 5 чекеров.

#### 3.2. Симметричная проверка уникальности в exact-фолбэке `resolveQuoteWithSpan`
- В `steps/analyst/validate.ts` (`resolveQuoteWithSpan`):
  - Шаг 1 (поиск внутри границ `paragraphHint` через `findQuoteInRange`) не меняется — если цитата найдена внутри указанного абзаца, неоднозначность по всему тексту уже снята.
  - Шаг 2 (глобальный exact-фолбэк, когда `paragraphHint` отсутствует, невалиден или цитата не найдена внутри указанного абзаца):
    - После `const exactIdx = sourceText.indexOf(rawQuote);` при `exactIdx !== -1` проверить `sourceText.indexOf(rawQuote, exactIdx + 1)`.
    - Если найдено второе вхождение (`!== -1`), считать привязку неоднозначной и вернуть `null` (не переходить в нормализованную ветку, так как точные повторы там также дадут 2+ вхождения).
    - Если вхождение единственное — вернуть `{ quote: rawQuote, start: exactIdx, end, paragraph: paragraphLabelForOffset(spans, exactIdx) }` как раньше.
  - Шаг 3 (глобальный нормализованный поиск по `index.norm` с проверкой `second !== -1`) остаётся без изменений.

#### 3.3. Фактический `paragraph` в валидаторе и подготовке синтезатора
- В `steps/synthesizer/validate.ts` (`validateSynthesizerAnswer`):
  - Заменить вызов `resolveQuote(qIndex, sourceText, rawQuote, paragraph)` на `resolveQuoteWithSpan(qIndex, sourceText, rawQuote, paragraph)`.
  - Если `resolved === null` — вернуть прежнюю ошибку валидации для retry.
  - При успехе сохранять в `issues.push(...)` **фактический** `paragraph: resolved.paragraph` и `quote: resolved.quote`, а не сырой `paragraph` из ответа модели.
- В `steps/synthesizer/input.ts` (`locateQuote`):
  - Если ни поиск внутри `paragraphHint`, ни глобальный поиск по тексту не нашли `quote` (`charStart === -1`):
    - При наличии валидного `hintedNum` в диапазоне `1..spans.length` возвращать `{ paragraphIndex: hintedNum, paragraph: spans[hintedNum - 1].label, charStart: spans[hintedNum - 1].start }` вместо безусловного `"P1" / 0`.
    - Только если валидного `paragraphHint` нет — сохранять прежний дефолт `"P1" / 0`.

---

### Этап 4. SSE-транспорт OpenRouter (`src/shared/lib/llm/` и валидация)

#### 4.1. Фикс раннего отключения `ReasoningLoopDetector` на пробелах в `delta.content`
- В `src/shared/lib/llm/openrouter.ts` (`processLine`):
  - Ввести флаг или проверку содержательного контента: `const hasNonWhitespaceContent = content.trim().length > 0;` (либо булев флаг `contentStarted`, который переходит в `true` только когда приходит `deltaContent` с `deltaContent.trim().length > 0`).
  - Вызывать `reasoningLoopDetector.disable()` и прекращать подачу `deltaReasoning` в `reasoningLoopDetector.push(...)` **только** когда `contentStarted` стал `true` (а не на первом пробеле, табе или `\n`).
  - При срабатывании `reasoningLoopDetector` сохраняется прежний flow: `localCtrl.abort()`, лог с диагностикой и выброс `ReasoningLoopError`.

#### 4.2. Мягкий (консервативный) детектор точных циклов на `delta.content`
- **Цель:** перехватывать буквальное посимвольное зацикливание внутри длинного JSON-вывода (`ANALYST_MAX_TOKENS = 96000`, `SYNTHESIZER_MAX_TOKENS = 128000`, `STRUCTURE_MAX_TOKENS = 64000`), не давая потоку выжигать лимит токенов, и при этом **гарантированно не давать ложных срабатываний** на валидных JSON-массивах со схожими полями/объектами.
- **Конфигурация (`src/shared/lib/llm/config.ts`):** вынести отдельные консервативные константы `CONTENT_LOOP_*` рядом с `REASONING_LOOP_*`:
  - `CONTENT_LOOP_WINDOW_CHARS`: `8_000` (достаточно для 6+ повторов длинных блоков);
  - `CONTENT_LOOP_WARMUP_CHARS`: `3_000` (не дёргать на коротких ответах);
  - `CONTENT_LOOP_CHECK_INTERVAL_CHARS`: `500`;
  - `CONTENT_LOOP_MIN_PERIOD`: `40` (отсекает короткие повторяющиеся JSON-ключи/скобки);
  - `CONTENT_LOOP_MAX_PERIOD`: `1_200`;
  - `CONTENT_LOOP_SHORT_PERIOD_THRESHOLD`: `120`;
  - `CONTENT_LOOP_MIN_REPEATS_SHORT`: `8` (мягкий порог: короткий кусок должен повториться строго подряд 8+ раз, буква в букву);
  - `CONTENT_LOOP_MIN_REPEATS_LONG`: `6` (длинный кусок `120..1200` симв. — 6+ раз строго подряд, буква в букву; реальные разные JSON-записи с разными `id`/`quote`/`paragraphIndex` никогда не совпадают посимвольно 6 раз подряд).
- **Интеграция в `src/shared/lib/llm/openrouter.ts`:**
  - Создать второй инстанс существующего `new ReasoningLoopDetector({ ...CONTENT_LOOP_* })` (не дублировать алгоритм Z-функции).
  - В `processLine()` при `deltaContent.length > 0` после накопления `content += deltaContent` передавать `deltaContent` в `contentLoopDetector.push(deltaContent)`.
  - При детекте: `localCtrl.abort()`, диагностический лог с явным указанием фазы `content` (`OpenRouter content loop detected ...`) и выброс `ReasoningLoopError` (тогда `chatWithFallback` в `llm.ts` автоматически добавит провайдера в `loopedProviders` и сразу переключится на следующего провайдера/модель без 3 ретраев на зависшем).
  - *Уточнение по `reasoning-loop.ts`:* при желании можно добавить опциональное поле `phase?: "reasoning" | "content"` в `ReasoningLoopError` (с дефолтом `"reasoning"` для обратной совместимости), чтобы различать источник в логах и тестах.

#### 4.3. Единый TTFT `45s` без исключений
- `src/shared/lib/llm/config.ts`: `DEFAULT_STREAM_TTFT_MS = 45_000` и `DEFAULT_STREAM_IDLE_MS = 30_000` остаются едиными базовыми значениями для всего проекта (`Generation`, `BodyGeneration`, `retrieval/eval`, `chunking`, `compare`, `Validation`).
- `src/features/validation/Validation/config/validation.config.ts`: удалить константу `LARGE_INPUT_STREAM_TTFT_MS`.
- `src/features/validation/Validation/index.ts`: убрать импорт `LARGE_INPUT_STREAM_TTFT_MS` и убрать передачу `ttftTimeoutMs` в `makeChatAnalyst()` и в оба слота `groundedness` (`groundedness` и `groundedness_ensemble_b`); при отсутствии других использований упростить параметр `ttftTimeoutMs` в `makeTrackedChat()`.
- `src/features/validation/scripts/run-slop-benchmark.ts`: убрать импорт и передачу `LARGE_INPUT_STREAM_TTFT_MS` (вызовы будут автоматически брать `DEFAULT_STREAM_TTFT_MS = 45_000`).

---

### Этап 5. Витринный средний `score` по чекерам (строго фронтенд)

- **Граница ответственности:** изменение затрагивает **исключительно UI-слой `src/features/pipeline-run/`**. Бэкенд, `ValidationRun`, API `/api/validation`, `src/shared/lib/validation/verdict.ts` и `steps/checkers/score.ts` **не изменяются**.
- **Хелпер в `src/features/pipeline-run/model/validation-steps.ts`:**
  - Добавить чистую функцию `computeAverageCheckerScore(data: ValidationData): number | null`.
  - **Flow расчёта:**
    1. Собрать числовые оценки `score` всех чекеров:
       - Если `data.checks` непуст — взять `score` из `data.checks`, где `typeof check.score === "number" && check.error == null`.
       - Иначе (живой стрим, когда `data.checks` ещё не заполнен целиком, но часть подэтапов уже `done`) — обойти шаги-чекеры из `data.subSteps` (исключая `"analyst"` и `"synthesizer"`), собрать `sub.check.score`, где `sub.status === "done" && typeof sub.check?.score === "number" && sub.check.error == null`.
    2. Если валидных оценок нет (`scores.length === 0`) — вернуть `null`.
    3. Посчитать простое арифметическое среднее `sum / scores.length`, округлить до 2 знаков (`toFixed(2)` при рендере).
- **Отображение в `src/features/pipeline-run/ui/blocks/ValidationBlock.tsx`:**
  - В верхней шапке блока рядом с бейджем `итог: {data.verdict}` (внутри того же flex-контейнера) при `avgScore !== null` вывести компактный бейдж `Badge` (например, `tone="blue"`): `ср. score {avgScore.toFixed(2)}` (или `средний score: {avgScore.toFixed(2)}`).
  - Не подменять и не скрывать `data.verdict` — вердикт по-прежнему остаётся главным сигналом, средний `score` идёт рядом как справочная статистика.

---

## 3. Требования к архитектуре, организации кода и комментариям

1. **Опора на существующую архитектуру (FSD):**
   - Транспортные константы и детекторы — строго в `src/shared/lib/llm/` (`config.ts`, `reasoning-loop.ts`, `openrouter.ts`), без дублирования Z-функции и без переноса логики в `features/validation`.
   - Конфигурация отдельно от бизнес-логики: константы `CONTENT_LOOP_*` — в `src/shared/lib/llm/config.ts`; пороги дедупа — в `src/features/validation/Validation/config/validation.config.ts`.
   - Типы и интерфейсы — строго в существующих файлах типов (`src/shared/lib/llm/types.ts`, `steps/analyst/types.ts`, `steps/checkers/types.ts`, `features/pipeline-run/model/types.ts`); новые файлы `types.ts` не плодить.
   - Фронтовый расчёт среднего `score` — строго внутри `src/features/pipeline-run/` (хелпер в `model/validation-steps.ts`, рендер в `ui/blocks/ValidationBlock.tsx`), без протекания в `shared/lib/validation/verdict.ts` или серверные модули.
2. **Комментарии в коде:**
   - Писать комментарии только для важных неочевидных решений и инвариантов (например: почему exact-фолбэк `resolveQuoteWithSpan` требует уникальности и опирается на `paragraphHint` аналитика; почему `loopDetector` отключается только на `content.trim().length > 0`; почему пороги `CONTENT_LOOP_*` мягче `REASONING_LOOP_*`; почему средний `score` в UI — только справочная статистика и не влияет на вердикт).
   - Не комментировать тривиальные строки и не дублировать комментариями сам код.
   - Актуализировать устаревшие комментарии в затронутых функциях (например, в `dedup.ts` над `dedupWithinSlot` и `mergeReasons`, в `validation.config.ts` и `groundedness/prompt.ts`).

---

## 4. Минимальный набор проверок и тестов

Дополнить существующие юнит-тесты без создания новой тестовой инфраструктуры:

1. **Транспорт (`__tests__/transport/openrouter-stream.test.ts`, `reasoning-loop.test.ts`):**
   - `delta.content` из одних пробелов/переносов (`" "`, `"\n"`) **не отключает** `ReasoningLoopDetector`, и последующее зацикливание в `delta.reasoning` по-прежнему бросает `ReasoningLoopError`.
   - Консервативный `content`-детектор: буквальный повтор длинного блока `6+` раз подряд в `delta.content` прерывает стрим с `ReasoningLoopError`, а нормальный JSON-массив из похожих объектов с разными `id`/`quote` **не** даёт ложного срабатывания.
2. **Аналитик и `resolveQuoteWithSpan` (`__tests__/analyst/analyst.test.ts`):**
   - `validateAnalystAnswer` с ошибочным `paragraphIndex` (например, off-by-one) автоматически корректирует его на фактический абзац найденной цитаты.
   - Повторяющаяся цитата в `repetitions[]` / `claims[]` с корректным `paragraphIndex` успешно привязывается к нужному абзацу (не дропается новым exact-фолбэком).
   - `resolveQuoteWithSpan` без валидного `paragraphHint` на точной цитате, встречающейся в тексте 2+ раза, возвращает `null`.
3. **Синтезатор (`__tests__/synthesizer/synthesizer.test.ts`):**
   - `validateSynthesizerAnswer` при неверном `paragraph` от модели (цитата реально в другом абзаце) сохраняет фактический `resolved.paragraph`.
   - `prepareSynthesizerInput` / `locateQuote` при промахе поиска сохраняет валидный `issue.paragraph` вместо принудительного `"P1"`.
4. **Дедупликация (`__tests__/checkers/ensemble-parallel.test.ts`):**
   - Внутри одного слота два пересекающихся/вложенных `span` с разными `reason` склеиваются в один с самым широким срезом `sourceText`, `max(severity)`, сохранённым `claimId` и обоими сложенными `reason`.
   - Два непересекающихся вхождения одной фразы в разных местах абзаца внутри слота **не** склеиваются.
   - `mergeReasons` не содержит `[Модель B]: ` и использует нейтральный разделитель; оба обоснования сохраняются без отбрасывания.
5. **Промпт-билдеры чекеров (`__tests__/{groundedness,compliance,voice-tone,ai-tells,structure}/*.test.ts`):**
   - `groundedness` не включает блок `suspicious`, даже если `passport.suspicious` непуст.
   - Остальные 4 чекера включают блок `Подозрительные места (suspicious):` при непустом массиве и **полностью опускают** его (и строку `(подозрительных мест нет)`) при пустом `suspicious: []`.
6. **Финальная проверка сборки:**
   - `npm run test:validation` — все тесты зелёные.
   - `npx tsc --noEmit` — 0 ошибок типов (включая фронтенд `ValidationBlock.tsx` и скрипты калибровки).
