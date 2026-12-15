---

**Дата:** 14.12.2026
**Теги:** #features #validation #analyst #shadow

---

## 1. Зачем

После сквозной генерации G1–G7 пост сохраняется как `GeneratedPost`, но этап валидации не имел никакого разбора этого текста: не было реестра утверждений и чисел, карты абзацев, повторов и детерминированных метрик. Без такого разбора будущим чекерам пришлось бы заново разбирать каждый текст и сверяться с бандлом вслепую.

Главный аналитик закрывает первый шаг валидации: он читает только итоговый текст поста и составляет его паспорт — `TextPassport`. Паспорт описывает текст для всех остальных агентов (чекеров, синтезатора, редактора), но не судит качество, не ставит `score` и ничего не переписывает. Числовой блок паспорта считает код, а не модель: длины, предложения и маркеры должны быть одинаковыми при повторном разборе одного текста. Шаг работает в режиме Shadow: паспорт сохраняется, но пост и результат пайплайна не меняются.

## 2. Где/что уже было

Новая логика опирается на существующие механизмы и не реализует их повторно.

- Встройка — в существующий оркестратор `runPipeline` (`src/features/pipeline/index.ts`). Он уже умел подменять шаги через DI (`retrieve`, `eval`, `runGeneration`), писать `PipelineRun.costs` и эмитить события SSE после каждого шага. Аналитик добавлен тем же паттерном: необязательный слот `runValidation`, вызов после статуса `generated` и до события `done`, цена шагом `"validation"`, событие `validated` без поля `cost`.
- LLM-транспорт — существующий `chatWithFallback` (`src/features/generation/BodyGeneration/lib/llm.ts`) с реестром моделей `src/config/model-registry.ts`. Для аналитика заведён отдельный кейс `"analyst"`: primary — `thinkingmachines/inkling-2-small` (PrimeIntellect `primeintellect/flex`, запасной маршрут `primeintellect/fp4`), fallback — DeepSeek V4.1 Flash, `fallback2` — Qwen4 35B A3B; у каждой модели прибит провайдер и `allow_fallbacks: false`. Flash-стек `generation`/`title` на полном паспорте давал пустые ответы (GLM) и прозу без JSON (DeepSeek), поэтому primary аналитика заменён точечно в его кейсе.
- Validate-retry цикл повторяет шаг судьи G5 (`steps/judge`): сбалансированный JSON-экстрактор, ошибка валидации в следующий user-message, цена попыток в tracked-обёртке. Экстрактор вынесен из судьи в общий `src/shared/lib/extract-json.ts`; судья импортирует его оттуда, а аналитик зовёт тот же модуль.
- Маркеры считаются существующим детектором чанкинга: `buildMarkerRules`/`detectMarkers` из `src/scripts/chunking/lib/markers/regex-markers.ts` по четырём словарям `MARKER_REFERENCES` (fear/bio/emotional/anti) из `src/scripts/chunking/best/llm-validating/config.ts`.
- Промпты валидации живут в отдельной таблице `ValidationFiles` — точном зеркале `PromptGenerationsFiles`. Рантайм читает только её; `PromptGenerationsFiles` не используется и локальный `.md` в рантайме не читается. Сид строки аналитика — существующий `seed-validation-files.ts`.
- Таблицы `ValidationRun` и `BestPassport` уже созданы миграциями `20261212230000_add_validation_run` и `20261214012055_add_validation_files`; схема фичи их не меняет. `pillarToPostType` переиспользуется из `persist-generation.ts` для записи `ValidationRun.type`.

## 3. Архитектура

```text
Validation (Shadow)
├── Orchestrator      runValidation — метрики, дедлайн, цена, событие, error-отчёт
├── Analyst step      analyzeText — LLM-вызов + validate-retry, привязка цитат, добор чисел, сборка паспорта
│   ├── prompt        buildAnalystMessages — system из ValidationFiles, [P1]-префиксы
│   ├── validate      validateAnalystAnswer — форма, enum, гигиена цитат
│   └── metrics       computePassportMetrics — кодовые числа без LLM
├── Loader            loadValidationFile — ValidationFiles.text/fileVersion
└── Persistence       saveValidationRun / upsertBestPassport
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `runPipeline` (pipeline) | Последовательность retrieve → eval → generation → Shadow-валидация → `done`; изоляция ошибок валидации | `pillar, deps` → `PipelineOutput` (+ `validation?`) | `deps.runValidation ?? runValidation`, `recordCost`, `emit` |
| `runValidation` (валидация) | Метрики, дедлайн шага, tracked-чат, persist, цена `"validation"`, событие `validated` | `RunValidationInput, ValidationDeps` → `RunValidationOutput` | `analyzeText`, `computePassportMetrics`, `saveValidationRun` |
| `analyzeText` | Один LLM-вызов на попытку, validate-retry, подмена `metrics` кодом | `AnalystInput, ChatFn, AnalystDeps, markerRules` → `AnalystResult` | `loadAnalystPrompt`, `buildAnalystMessages`, `validateAnalystAnswer` |
| `validateAnalystAnswer` | Чистая проверка формы сырого JSON: обязательные блоки, закрытые словари, дословные цитаты, границы абзацев | `raw, sourceText, paragraphCount, hasTitle` → `AnalystValidation` | — (без БД и сети) |
| `computePassportMetrics` | Детерминированные метрики из сырого текста | `text, MarkerRule[]` → `PassportMetrics` | `detectMarkers`, `splitParagraphs` |
| `loadValidationFile` | Чтение промпта агента из `ValidationFiles` | `name` → `{ text, version }` | `prisma.validationFiles.findUnique` |
| `saveValidationRun` | Один upsert строки прогона (идемпотентно по `inputHash`) | `SaveValidationRunInput` → `string \| null` | `prisma.validationRun` |
| `upsertBestPassport` | Паспорт чанка BEST с историей по версии промпта | `UpsertBestPassportInput` → `void` | `prisma.bestPassport` |

Жизненный цикл одного прогона в Shadow статичен: `generated → (analyst | error-отчёт) → done`. Отдельного статуса валидации в `RunStatus` нет; факт валидации виден только в событии `validated`, цене `costs.validation` и строке `ValidationRun`.

## 4. Реализация

### 4.1. Оркестратор `runValidation`

```text
// src/features/validation/Validation/index.ts
export async function runValidation(input: RunValidationInput, deps: ValidationDeps = {}): Promise<RunValidationOutput>
```

- Назначение: единственный публичный вход шага валидации. Собирает метрики, запускает аналитика с дедлайном, пишет отчёт и цену, эмитит событие.
- Принимает: `text`, опциональный `title?`, `pillar`, `topic`, `format`, `generatedPostId`, `pipelineRunId` (`RunValidationInput`). Бандла в контракте нет сознательно: сверка с бандлом — работа будущего чекера `groundedness`, аналитику бандл дал бы возможность судить вместо описания. Системных контекстов `PILLARS`/`VOICE` аналитик также не получает.
- Возвращает: `RunValidationOutput` — `{ validationRunId, passport, metrics, model, cost, error }`. В Shadow пайплайн игнорирует паспорт; значимы `cost` (уже записан) и `error` (лог/видимость деградации).
- Взаимодействия: `defaultLoadMarkerRules` читает четыре словаря по `MARKER_REFERENCES` и `buildMarkerRules`; `computePassportMetrics`; LLM-чат `chatWithFallback` с кейсом `"analyst"`, `temperature: 0`, `maxTokens: ANALYST_MAX_TOKENS`, `responseFormat: { type: "json_object" }`, сигнал дедлайна.

Ключевая последовательность:

1. Загружаются правила маркеров, считаются кодовые `metrics`. Ошибка чтения словарей пробрасывается раньше try/catch аналитика — это единственный основной путь, где `runValidation` бросает.
2. `analyzeText` запускается внутри `withAnalystDeadline(ANALYST_STEP_TIMEOUT_MS)` (дефолт 20 мин, env `ANALYST_STEP_TIMEOUT_MS`). Чат оборачивается tracked-функцией: каждая попытка добавляет `cost` в `trackedCost`.
3. При падении аналитика оркестратор всё равно пишет цену попыток `recordCost("validation", trackedCost)` через `.catch(() => {})` (цена ошибки записи не должна маскировать исходную ошибку), эмитит `validated` с `error` и возвращает error-отчёт с посчитанными `metrics`, но `passport: null`.
4. При успехе цена шага — `max(trackedCost, analyst.cost)`, затем один вызов persist. Если persist упал, цена всё равно пишется, а в отчёте остаются паспорт и модель с `validationRunId: null` и `error`.
5. При полном успехе: `recordCost("validation", cost)`, событие `validated` (`hasPassport: true, error: null`), возврат отчёта.

Событие `validated` эмитит именно оркестратор на всех трёх исходах; pipeline при `validation.error` только логирует warn, чтобы не было дубля события.

Особенность DI: если внешний вызывающий передал `deps.chat`, используется он; иначе собирается реальный `chatWithFallback`. Pipeline при этом пробрасывает свой `deps.chat`, поэтому мок-чат пайплайна протекает и в аналитика, а в проде без `deps.chat` работает плановый кейс `analyst`.

### 4.2. Шаг аналитика `analyzeText`

```text
// src/features/validation/Validation/steps/analyst/index.ts
export async function analyzeText(
  input: AnalystInput,
  chat: AnalystDeps["chat"],
  deps: AnalystDeps = {},
  markerRules: MarkerRule[] = [],
): Promise<AnalystResult>
```

- Назначение: описывает текст моделью и собирает итоговый `TextPassport` (семантика LLM + кодовый блок `metrics`).
- Принимает: `AnalystInput` (`text`, `title?`, `pillar`, `topic`, `format`), `ChatFn`, DI (`loadAnalystPrompt`, `extractJsonObject`) и готовые `markerRules` четвёртым аргументом.
- Возвращает: `AnalystResult` — `{ passport, model, cost, promptVersion, attempts, droppedQuotes }`.
- Взаимодействия: `loadAnalystPrompt` (дефолт — loader из БД), `buildAnalystMessages`, `validateAnalystAnswer`, общий `extractJsonObject`, `computePassportMetrics`/`splitParagraphs`.

Логика по попыткам (до `RETRY_DEFAULTS.validateAttempts` = 3):

1. Промпт загружается один раз до цикла: `ValidationFiles.text` становится system целиком, `fileVersion` уходит в `promptVersion`. Отсутствующая строка — ошибка шага, фолбэка в коде нет.
2. На попытку: `buildAnalystMessages(input, systemText, lastError)` → `chat(messages)` → накопление `cost` и `model`.
3. Из ответа извлекается один сбалансированный JSON-объект (`extractJsonObject`), парсится. Нет объекта или не парсится — `lastError` фиксируется, следующая попытка получает префикс «Предыдущая попытка невалидна: ...».
4. `validateAnalystAnswer` проверяет форму. При `ok` кодовая пересборка: `chars` каждого абзаца перезаписывается из метрик по `index`, модельный блок `metrics` выбрасывается целиком, в паспорт встраивается кодовый `metrics`.
5. После всех попыток — throw с последней ошибкой, `droppedQuotes` последней попытки и накопленной ценой в тексте сообщения. Транспортные ошибки чата (невалидный JSON от модели сюда не относится) пробрасываются сразу, без validate-retry.

`markerRules` передаются готовым массивом: при дефолтных `[]` вызов `analyzeText` без правил даст метрики с нулевыми счётчиками маркеров (разбивка абзацев/предложений и тире при этом считаются). Слот `AnalystDeps.loadMarkerRules` объявлен в типах шага, но самим шагом не используется — правила грузит оркестратор батча.

### 4.3. Промпт и вход `buildAnalystMessages` / `loadAnalystPrompt`

```text
// src/features/validation/Validation/steps/analyst/prompt.ts
export function buildAnalystMessages(input: AnalystInput, systemText: string, lastError: string | null): ChatMessage[]
```

- System — колонка `ValidationFiles.text` строки `name = "Validation_Analyst_Prompt"` как есть, без склейки с кодовыми константами. Версия этой строки (`fileVersion`) пишется в каждый паспорт.
- User — маленькая шапка (`Пиллар/Тема/Формат`, опционально `Предварительный заголовок`), затем тело с префиксами `[P1]`, `[P2]`, … по той же разбивке, что у метрик (`splitParagraphs`), и финальная инструкция. На ретрае в хвост добавляется текст ошибки предыдущей попытки.
- Нумерация абзацев нужна, чтобы ссылки `paragraphIndex` не зависели от счёта модели: `[P1]` — это `paragraphIndex: 0`, а `paragraphs[].index` в ответе модели — 1-based.
- `loadAnalystPrompt()` в `input.ts` — тонкая обёртка над `loadValidationFile(ANALYST_PROMPT_FILE)`; общий loader делает `findUnique` по `name` и бросает, если строки нет.

### 4.4. Валидация ответа `validateAnalystAnswer`

Чистая функция без БД и сети. Возвращает `{ ok: true, value, droppedQuotes } | { ok: false, error, droppedQuotes }`, где `value` — паспорт без `metrics` (кодовый блок добавляет шаг после валидации).

Проверяет форму, не смысл:

1. Ответ — один JSON-объект; обязательные блоки присутствуют и имеют правильные контейнеры: `summary` (строка), `paragraphs`, `claims`, `numbers`, `timeline`, `repetitions`, `voiceObservations`, `suspicious` — массивы. Отсутствие любого из них — ошибка валидации и ретрай, а не нормализация в пустой массив. `transitions` — исключение: отсутствует или не объект → `{ openings: [], finale: [] }`.
2. Закрытые словари только у четырёх полей: `claims[].type` (`fact|episode|conclusion|evaluation|promise`), `numbers[].kind` (`number|date|name|event|deadline`), `timeline[].kind` (`marker|sequence|cause`), `repetitions[].kind` (`fact|thought|formulation|time_marker|circularity`). Значения — `as const` массивы из `validation.config.ts`; они же whitelist валидатора и подсказка в промпте. Свободные поля (`paragraphs[].function`, `voiceObservations[].tag`) валидатор не ограничивает до калибровки на Shadow.
3. Гигиена цитат: каждая `quote`/`quotes` сначала привязывается к тексту (`resolveQuote`: нормализация пробелов/переносов, `ё→е`, кавычек и тире с обеих сторон; совпадение ищется в нормализованном тексте регистронезависимо, неоднозначное совпадение не привязывается). Привязанная цитата заменяется точным фрагментом исходного текста. Блок, не привязавшийся ни дословно, ни после нормализации, отбрасывается целиком и увеличивает `droppedQuotes`; `openings`/`finale` с непривязавшимися цитатами просто фильтруются и в счётчик не попадают. Если после отброса `claims` пуст — ошибка валидации и ретрай. Цитата `title.quote` на дословность как блок не отбрасывает паспорт целиком.
4. Границы: `paragraphIndex`/`paragraphIndexes` — целые в `[0, paragraphCount)`; `paragraphs[].index` — целое в `[1, paragraphCount]`, записи сортируются по `index`. Карта абзацев обязана быть полной: ровно `paragraphCount` записей, `index` = 1..N без пропусков и дублей, иначе ошибка валидации и ретрай (строгий режим v2).
5. Частные правила: у `numbers` значение `value` обязано буквально встречаться внутри `quote`, иначе запись отбрасывается в `droppedQuotes`; `timeline` требует у `marker` минимум 1 цитату, у `sequence`/`cause` — минимум 2, лишние молча обрезаются `slice(0, need)`, а `cause` без явного причинного оборота («поэтому», «из-за того», «в результате» и т.п. из списка в `validate.ts`) в объединённых цитатах отбрасывается; у `repetitions` длины `quotes` и `paragraphIndexes` обязаны совпадать. Блок `title` принимается только когда заголовок передан на вход (`hasTitle`) и является объектом с `quote`.

Id claims от модели валидатор не использует: финальную нумерацию `C1..Cn` подряд по порядку записей ставит шаг `analyzeText` после успешной валидации. Чекеры ссылаются на утверждение по этому якорю (`claimId` в `issues[]`, см. ValidationPlan §3.1 — там это правило контракта чекеров); между раундами сопоставление — по позиции + дословной цитате.

Валидатор сознательно не проверяет истинность утверждений, уместность подписей `function` и «подозрительность» мест — это территория будущих чекеров.

### 4.5. Кодовые метрики `computePassportMetrics`

```text
// src/features/validation/Validation/steps/analyst/metrics.ts
export function splitParagraphs(text: string): string[]
export function computePassportMetrics(text: string, rules: MarkerRule[]): PassportMetrics
```

Считаются детерминированно из сырого текста, от LLM не зависят:

- Абзацы — `split(/\n\s*\n/)` с trim и отбросом пустых. Та же разбивка используется префиксами `[Pn]` в промпте и границами `paragraphIndex` в валидаторе. Внутренние переносы внутри абзаца схлопываются trim-ом только по краям; `chars` — длина уже обрезанного абзаца.
- Предложения — плоский текст (`\s+` → пробел), затем `[^.!?…]+[.!?…]+`. Фрагмент в конце без финальной пунктуации в предложения не попадает. `avgSentenceWords` — среднее слов на предложение; `longSentenceShare` — доля предложений длиннее `LONG_SENTENCE_WORDS` (25) слов. Порог живёт в JSON паспорта, поэтому сдвигается по калибровке без миграции.
- Маркеры — `detectMarkers(text, rules)` по четырём словарям. Счётчики `antiCount`/`bioCount`/`emotionalCount`/`fearClosedCount` — число различных найденных меток (distinct labels), детектор капает по 20 на ключ (`MAX_MARKERS_PER_KEY`). Список `fearClosed[]` (метки) идёт в тот же JSON-блок.
- `dashDensity` — число длинных тире `—` на 1000 символов (`textLen` — длина в символах; дефис `-` не считается).
- `unconfirmedNumbers` здесь не считается: это метрика будущего чекера `groundedness` (нужен бандл) и живёт внутри его заключения.

Модельный ключ `metrics` в JSON ответа игнорируется: шаг всегда заменяет блок кодовым, а `paragraphs[].chars` перезаписывает из метрик.

Кодовый добор чисел (`numbers-augment.ts`, v3): после валидации шаг дополняет `numbers` высокодостоверными паттернами, которые модель стабильно теряет, — длительности словами («пять лет», «восемь месяцев») и цифрами с единицами («70 000 в месяц», «200 000 ₽»), диапазоны («5–7 тыс.»). Цитата добора — предложение из плоского абзаца, дубли по `(value, paragraphIndex)` с модельными записями не добавляются. Имена и события добор не трогает. Дополнительно: если утверждений меньше 90% от числа абзацев (`MIN_CLAIMS_PER_PARAGRAPH = 0.9`, смягчено 15.12.2026 решением владельца), попытка считается тонкой и повторяется с подсказкой о полноте; на последней попытке тонкий паспорт принимается как есть.

### 4.6. Персист и хранение

Новая схема под фичу не вводилась: `ValidationRun`, `BestPassport` и `ValidationFiles` уже существуют в `prisma/schema.prisma` (миграции `20261212230000_add_validation_run`, `20261214012055_add_validation_files`). Метрики отдельными колонками не заводятся (schema.md §2.1): кодовый блок живёт внутри `analysis[].passport.metrics`.

Одна запись прогона пишется одним объектом (`saveValidationRun`):

- `analysis` JSON = `[{ round: 1, model, cost, promptVersion, passport }]` (`promptVersion` — версия строки `ValidationFiles`, приходит из `AnalystResult.promptVersion`); второй раунд позже допишется в ту же строку.
- `checks: []`, `summary`/`editorText`/`editorDiff`/`decision`/`verdict` остаются `null` — схема это уже позволяет.
- `inputText`/`inputHash` (hex sha256 текста), `type` из `pillarToPostType`, `targetKind: "generated"`. Привязки `generatedPostId`/`pipelineRunId` копируются из прогона.
- Идемпотентность по `@unique` на `generatedPostId`: существующая строка с тем же `inputHash` возвращается без перезаписи (повторный прогон того же текста); с другим хешем — `update` той же строки (перезапись анализа, `checks` сбрасывается в `[]`). При `generatedPostId = null` всегда создаётся новая строка.

`upsertBestPassport` для эталонов: `passports` — массив записей `{ round, promptVersion, passport }`; если `promptVersion` последней записи совпадает с текущей — последняя запись перезаписывается, иначе дописывается новая. `inputHash` считается от тела чанка; `llmModel`/`llmPromptVersion`/`llmProcessedAt` обновляются при каждом upsert.

Цена шага пишется в `PipelineRun.costs` под ключом `"validation"`: pipeline пробрасывает `recordCost(step, cost)`, а `normalizeStepCosts` теперь сохраняет этот шаг. Внутри `ValidationRun` цена вызова также лежит в `analysis[].cost`.

### 4.7. Встройка в pipeline и события

`runPipeline` после `updateRun(generated)` и до сборки результата и события `done` вызывает `deps.runValidation ?? runValidation` в собственном try/catch. Вход собирается из `gen` (`generatedPostId`, `gen.body`, `gen.title`), `pillar`, `topic`, `format`, `runId`. Ошибка DI-шага ловится локально: лог, событие `validated` с `error`, error-отчёт в `PipelineOutput.validation`, пост и `done` не затрагиваются, статус `failed` не выставляется. Сам реальный `runValidation` в норме не бросает (см. 4.1), поэтому pipeline catch — страховка для DI-реализаций и исключений записи цены.

Контекст чата pipeline пробрасывает в валидацию (`chat: deps.chat`), поэтому подменённый чат пайплайна используется и аналитиком; без него оркестратор собирает кейс `analyst`.

Событие `validated` эмитит оркестратор валидации на всех исходах и несёт только `runId`, `model`, `hasPassport`, `error` — без `cost`/`totalCost` по контракту SSE (цены читаются через `GET /api/pipeline/run?id=`). `RunStep`/`CostStep` дополнены значением `"validation"`. В UI-фронте шаг есть: `validated` ставит его в `done` (ошибка Shadow — плашкой внутри блока), цена шага идёт в итог прогона, а сам паспорт фронт тянет из `ValidationRun` отдельным `GET /api/validation?pipelineRunId=` (последний элемент `analysis`) — см. `docs/System/frontend/feature/FrontendPipelineFeature.md` §4.5–4.6.

### 4.8. Батч BEST `describe-best`

```text
// src/features/validation/scripts/describe-best.ts
// Без аргументов — все отсутствующие/протухшие; BEST-0002 | BEST-0001..BEST-0010 | --ids=... — явный выбор;
// --force переописывает при совпадающем хеше, --print печатает JSON паспорта, --limit=N ограничивает батч.
```

Тот же `analyzeText` прогоняется по чанкам `Chunk` с `type = best` и пишет `BestPassport`:

- Выборка: без аргументов — все best-чанки, обрабатываются только отсутствующие/протухшие (нет строки `BestPassport` или `inputHash` отличается); с явными ID/диапазоном `--ids=` — только перечисленные, пропущенные с актуальным хешем логируются `SKIP` (поверх — `--force`). Повторный запуск идемпотентен. Источник — только БД (`Chunk`); файлы `data/chunks` в рантайме не читаются.
- Вход по чанку: только тело после маркера `Текст поста:` (`BODY_MARKER_RE` чанкера best; сплит — та же логика, что у чанкера, шапка метаданных аналитику не скармливается). Если маркера нет, тело = весь текст чанка.
- Пиллар: первый валидный из `Chunk.pillar` (Json-массив); нет валидного — `PROOF`. Паспорт один на чанк, профили по пилларам из него строятся позже.
- Каждому чанку — свой `AbortController` с `ANALYST_STEP_TIMEOUT_MS`; чат — `case: "analyst"`, температура 0, JSON-режим, `ANALYST_MAX_TOKENS`.
- Падение одного чанка (LLM после ретраев, upsert) логируется `FAIL` и пропускается; батч продолжается. Проход последовательный (без параллелизма). `--limit=N` ограничивает число обработанных (успех + падение), пропущенные уже описанные в лимит не входят. `--print` дополнительно печатает meta + JSON паспорта по каждому успешному чанку.

Профили по пилларам в этой фиче не строятся (производные калибровочные данные). Полный проход по 64 чанкам — отдельная ручная операция владельца.

## 5. Потоки данных

Основной прогон (Shadow после G7):

```text
runPipeline(pillar)
    ↓ pick → createRun → retrieve → saveBundle → eval → runGeneration (G1–G7, пост сохранён)
    ↓ updateRun(generated)
runValidation({ text: gen.body, title: gen.title, pillar, topic, format, generatedPostId, pipelineRunId })
    ↓ loadMarkerRules (4 словаря) → computePassportMetrics (кодовые метрики)
    ↓ withAnalystDeadline(20 мин)
analyzeText
    ├── loadAnalystPrompt → ValidationFiles.text (system) + fileVersion
    ├── buildAnalystMessages → [P1]...[Pn] + шапка pillar/topic/format/title?
    └── chatWithFallback(case "analyst", t=0, json_object) — до 3 validate-попыток
          ↓ validateAnalystAnswer (enum/цитаты/границы)
          ↓ метрики кода заменяют модельные, chars перезаписываются, числа дополняет кодовый добор
    ↓ AnalystResult { passport, model, cost, promptVersion, attempts, droppedQuotes }
    ↓ saveValidationRun (один объект) → ValidationRun.analysis[0]
    ↓ recordCost("validation", cost) → PipelineRun.costs.validation
    ↓ emit validated { model, hasPassport, error }
    ↓ возврат RunValidationOutput (pipeline результат G7 не меняет)
emit done → PipelineOutput { result, validation? }
```

Батч эталонов (отдельная точка входа):

```text
npm run describe:best
    ↓ prisma.chunk.findMany(type=best) + bestPassport.inputHash
    ↓ фильтр отсутствующих/протухших → bestBody (после "Текст поста:")
analyzeText (тот же шаг, markerRules из 4 словарей)
    ↓ upsertBestPassport(chunkId, inputHash, passports, llmModel, llmPromptVersion)
    ↓ итог done/skipped/failed в консоль
```

## 6. Граничные случаи и обработка ошибок

- Аналитик упал после ретраев или дедлайна: оркестратор пишет цену накопленных попыток, эмитит `validated` с `error`, возвращает `passport: null` с посчитанными кодовыми `metrics`. Pipeline продолжает до `done` с неизменным постом G7 и не помечает прогон `failed`. Падение DI-реализации шага ловится отдельным catch pipeline с тем же эффектом.
- Persist упал после успешного паспорта: цена шага всё равно пишется в `costs.validation`, событие `validated` несёт `hasPassport: true` и текст ошибки, отчёт содержит паспорт с `validationRunId: null`.
- Невалидный JSON/форма от модели: validate-retry до 3 попыток, текст ошибки — в следующий user-message. Битые цитаты отдельных блоков не отклоняют паспорт: блок отбрасывается в `droppedQuotes` (кроме `transitions`, где битые зачины/финалы фильтруются без счётчика); цитата, не дословная, но однозначно находящаяся после нормализации (пробелы/`ё`/кавычки/тире), привязывается кодом к точному фрагменту и сохраняется. Пустые `claims` после отброса — ошибка и ретрай. Сюда же отбрасываются записи `numbers` с `value` вне `quote` и пары `cause` без явного причинного оборота в цитатах. Тонкий паспорт (утверждений меньше 90% от числа абзацев) до последней попытки повторяется с подсказкой о полноте, на последней принимается.
- Нет строки промпта в `ValidationFiles` или нет словарей маркеров на диске: loader/чтение словарей бросают ошибку шага; фолбэка нет. Для словарей это происходит до try/catch аналитика и пробрасывается вызывающему (pipeline ловит своим catch и всё равно сохраняет пост).
- Повторный прогон того же поста: тот же `inputHash` — старая строка `ValidationRun` возвращается без перезаписи; другой хеш под тем же `generatedPostId` — строка перезаписывается одним update. Повторный батч BEST пропускает чанки с актуальным `inputHash`.
- Пустой или однострочный текст: абзацев может не быть; валидатор отклонит паспорта с `paragraphIndex` вне диапазона и пустой `claims` — отдельного fail-fast на пустой вход в оркестраторе нет, отказ виден как error-отчёт Shadow.
- Неполная карта абзацев от модели — ошибка валидации и ретрай (строгий режим): пропущенный или продублированный `paragraphs[].index` отклоняет попытку целиком, а не принимается как частичное evidence.
- Обрезка выхода по `ANALYST_MAX_TOKENS` (32000 с 14.12.2026; было 16000 — на живых постах модель не закрывала JSON-объект и ответы обрывались) проявляется как непарсящийся JSON → validate-retry → error-отчёт; порог правится по реальным выходам Shadow. Промт аналитика в БД — v4 (явный контракт «один JSON-объект целиком»).
