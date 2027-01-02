---

**Дата:** 02.01.2027
**Теги:** #features #calibration #draft-judge #statistics #model-profiles

---

### 1. Зачем

В контуре генерации и статистики одновременно существовали четыре ограничения:

- **Смешение моделей, температур и углов в G3:** `generateDrafts()` жёстко привязывал слот `1/2/3` к фиксированной температуре `[0.75, 0.9, 1.05]` и фиксированному модельному слоту. В профиле `claudehub` два слота из трёх шли на `claude-opus-5`, а `cleaner`, `title`, `synthesizer` и `punctuation` опирались на `qwen3-8-flash`. При сравнении побед нельзя было отделить вклад модели от температуры и угла подачи.
- **Последовательный турнир `DraftJudge` из 2 шагов:** `1v2 → winner vs 3` зависел от случайного первого спарринга, не давал равного числа участий каждому черновику и не выявлял нетранзитивные предпочтения (цикл Кондорсе `1 : 1 : 1`).
- **Неполная агрегация статистики `DraftJudge`:** роллапы учитывали только итогового победителя (`draftAngles`, `draftTemperatures`), без попарных матчей, head-to-head по углам, пересечений с моделями, position/length bias и доли циклов `1 : 1 : 1`.
- **Ложные `0%` на графике согласия чекеров:** `CheckersPairedChart` сводил `agreedByBothPct === null` к `0`, из-за чего чекеры без единой находки (единогласно чистый результат) визуально выглядели как полное расхождение x2-ансамбля.

После реализации G3 детерминированно ротирует треугольник `modelSlot × temperature × angle` по температурам `[0.7, 0.85, 1.0]`, `claudehub` использует три разные модели в `drafts` и `deepseek-v4.1-flash-1017` вместо `qwen3-8-flash`, `DraftJudge` работает как параллельный Round-Robin `×3` с условным тай-брейком `step = 4` и новым промптом `Judge_Tiebreaker_Prompt`, роллапы (`ROLLUP_SCHEMA_VERSION = 5`) и Studio UI отражают попарную статистику и циклы, а график чекеров корректно различает `null` и `0%`.

### 2. Где/что уже было

Реализация встроена в существующую инфраструктуру без новых таблиц, новых абстракций транспорта и отдельного стора промптов:

- **Единый реестр моделей (`src/config/model-profiles.ts`):** `CLAUDEHUB_MODEL_IDS`, `CLAUDEHUB_MODELS_DEF`, `CLAUDEHUB_CASES` и `resolveProfileRoute()`. Новая раскладка профилей потребляется существующим `chatWithFallback()` в `src/shared/lib/llm/llm.ts` и автоматически отражается в UI-манифесте `src/config/model-profiles-manifest.ts`.
- **Хранилище промптов (`src/features/prompts/config/prompt-files.config.ts`, `src/shared/lib/prompt-cache.ts`):** `GENERATION_ENTRIES` регистрирует промпты для `PromptRevision`, `seed-prompt-files.ts`, `promptSnapshot`, `promptConfigHash` и run-scoped кэша (`getGenerationFile()`). `Judge_Tiebreaker_Prompt` подключён через основной реестр — `prompt-cache.ts` и `collectUsedPromptFiles()` не менялись.
- **Оркестратор генерации (`src/features/generation/Generation/index.ts`):** `runGeneration()` вызывает `doDrafts(..., pillar, generatedPostId, draftAnglesPool)`, ведёт учёт стоимости по слотам `slotStats[slotLabel]`, вызывает `doJudge()` на дефолтном `case: "generation"` (в `base` — `mistralai/mistral-5-nano`, в `claudehub` — `kimi-k3.1-pro`) и публикует `JudgeEvent` с плоским массивом `steps: JudgeStepRecord[]`.
- **Схема БД (`prisma/schema.prisma`):** используются существующие `DraftJudge` и `DraftJudgeStep`; в `DraftJudgeStep` добавлена единственная nullable-колонка `thirdLabel String?` для записи фактического порядка показа 3-го драфта на шаге 4 (на шагах `1..3` остаётся `null`, признаком тай-брейка в статистике служит `step === 4`).
- **Контур статистики (`src/features/statistics/`):** `updateStatistics()` в `server/sync.ts` автоматически делает полный rebuild `StatsDailyRollup` при изменении `ROLLUP_SCHEMA_VERSION`, `rollup-builder.ts` и `rollup-merger.ts` остаются чистыми функциями без Prisma. На бэкенде расчёт `agreedByBothPct` (`issuesTotal > 0 ? safePct(...) : null`) уже существовал и не менялся.

### 3. Архитектура

```
CalibrationStatistic
├── Model & Prompt Config
│   ├── src/config/model-profiles.ts             — профили claudehub/base, лимиты, тарифы
│   ├── src/shared/lib/llm/llm.ts                — расчёт стоимости resolveProfileCost
│   ├── generation.config.ts                     — DRAFT_SLOTS [0.7, 0.85, 1.0], CLEANER_MAX_TOKENS 82k, имена промптов
│   └── prompt-files.config.ts                   — регистрация Judge_Tiebreaker_Prompt
├── G3 Multi-Gen Rotation
│   └── steps/multi/index.ts                     — детерминированная ротация 3×3 по seed
├── G4/G5 Round-Robin Judge & Tiebreaker
│   ├── steps/judge/index.ts                     — сетка 3 пар, инварианты, ветвление [2,1,0]/[1,1,1]
│   ├── steps/judge/step.ts                      — runJudgeStep (×2) и runJudgeTiebreakerStep (×3)
│   └── steps/judge/draft-judge.ts               — запись DraftJudge и DraftJudgeStep в БД
├── Pipeline Run Projection
│   ├── server/run-from-db.ts                    — чтение шагов и текстовый дамп для /compare
│   ├── model/from-db.ts                         — сортировка и маппинг JudgeStepView[]
│   └── ui/blocks/JudgeBlock.tsx                 — сводка счёта, шаги 1–3 и карточка step = 4
└── Statistics & Studio UI
    ├── server/sync.ts                           — выборка steps (включая thirdLabel), model и textLen без текстов
    ├── lib/rollup-builder.ts                    — строгий Round-Robin ×3, баллы 2/1/0 (Кондорсе 2/1/1), связки и Validation Pass%
    ├── lib/rollup-merger.ts                     — слияние all + byProfile, байесовское ранжирование, winRate/cycleRate/bias
    ├── ui/stats/sections/DraftJudgeStatsCard.tsx — свитчер профилей, таблицы баллов/мест, теплокарта Угол × t и вкладки связок
    ├── ui/stats/sections/QualitySection.tsx     — подключение DraftJudgeStatsCard и компактного блока EvalRun
    └── ui/stats/charts/CheckersPairedChart.tsx  — корректная отрисовка agreedByBothPct === null
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
| --- | --- | --- | --- |
| `resolveProfileCost` | Считает резервную цену вызова профиля без `usage.cost` | `(spec, rawCost, usage)` → `number \| undefined` | Вызывается из `chatWithFallback()` |
| `generateDrafts` | Параллельная генерация 3 драфтов с ротацией треугольника | `(cleanPrompt, chatTemp, pillar, seed, anglesPool?)` → `Promise<Draft[]>` | `loadDraftAngles`, `pickAngles`, `chatTemp` |
| `buildRoundRobinPairs` | Формирует 3 уникальные неупорядоченные пары с assert-проверками | `Draft[]` → `Array<{ step, left, right }>` | Внутренний хелпер `judgeDrafts` |
| `judgeDrafts` | Параллельные шаги `1..3`, подсчёт побед и условный `step = 4` | `(generatedPostId, drafts, chat, deps?)` → `Promise<JudgeResult>` | `runJudgeStep`, `runJudgeTiebreakerStep`, `saveStep`, `setWinner` |
| `runJudgeTiebreakerStep` | Финальный выбор 1 из 3 без прошлых `justification` | `(JudgeTiebreakerInput, chat)` → `Promise<JudgeStepRecord>` | `parseVerdict`, `resolveWinner3`, `chat` |
| `accumulateDraftJudgeSteps` | Агрегирует попарные матчи, H2H, bias и тай-брейки в бакет | `(q, dj)` → `void` (мутация бакета) | Вызывается из `buildDailyRollups` |
| `mergeDetailedRollups` | Сливает `draftJudge` бакеты и вычисляет проценты | `(rows, period, recentErrors?)` → `MergedDetailedStats` | Читается API дашборда статистики |
| `CheckersPairedChart` | Парная диаграмма чекеров без подмены `null` на `0%` | `{ checkers }` → JSX | Рендерится в `QualitySection` |

### 4. Реализация

#### 4.1. Профили моделей `claudehub` и расчёт стоимости

В `CLAUDEHUB_MODEL_IDS` и `CLAUDEHUB_MODELS_DEF` добавлены `claude-sonnet-5-5` и `deepseek-v4.1-flash-1017`. `qwen-3.8-max` остался в цепочках, `qwen3-8-flash` сохранён в словаре определений, но выведен из `CLAUDEHUB_CASES`. `BASE_CASES` и кейс `generation` в обоих профилях не менялись.

```ts
// src/config/model-profiles.ts
const CLAUDEHUB_MODELS_DEF: Record<string, ModelDefinition> = {
  [OPUS]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [ASTRA]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [SONNET_55]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 } },
  [KIMI]: { maxOutputTokens: 128_000, pricing: { inputPricePerMTok: 0.3, outputPricePerMTok: 0.3 } },
  [QWEN_MAX]: { maxOutputTokens: 64_000, pricing: { inputPricePerMTok: 0.06, outputPricePerMTok: 0.09 } },
  ["qwen3-8-flash"]: { maxOutputTokens: 131_072, pricing: { inputPricePerMTok: 0.04, outputPricePerMTok: 0.1 } },
  [DS_FLASH_1017]: { maxOutputTokens: 393_216, pricing: { inputPricePerMTok: 0.03, outputPricePerMTok: 0.06 } },
};

const CLAUDEHUB_CASES: Partial<Record<ModelCase, ProfileCaseChain>> = {
  chunking: { models: [OPUS, ASTRA, KIMI] },
  cleaner: { models: [DS_FLASH_1017, QWEN_MAX, ASTRA] },
  drafts: {
    models: [OPUS, ASTRA, SONNET_55],
    slots: {
      "1": [OPUS, ASTRA, SONNET_55],
      "2": [ASTRA, SONNET_55, OPUS],
      "3": [SONNET_55, OPUS, ASTRA],
    },
  },
  generation: { models: [KIMI, ASTRA, OPUS] },
  title: { models: [ASTRA, DS_FLASH_1017, OPUS] },
  /* ... */
  synthesizer: { models: [QWEN_MAX, DS_FLASH_1017, ASTRA] },
  regenerator: { models: [OPUS, ASTRA, KIMI] },
  punctuation: { models: [DS_FLASH_1017, QWEN_MAX, ASTRA] },
  depletion_facts: { models: [OPUS, ASTRA, KIMI] },
};
```

> Первоначальный план предполагал замену `qwen3-8-flash` на `deepseek-v4.1-flash-1214`, но по проверке ClaudeHub модель `1214` возвращала `502` на streaming и non-streaming запросах и тарифицировалась как `per_request`, поэтому в итоговом коде используется живая token-биллируемая `deepseek-v4.1-flash-1017` (`$0.03 / $0.06` за 1M, `maxOutputTokens: 393_216`).

В `src/shared/lib/llm/llm.ts` уточнён резервный расчёт стоимости профилей: если endpoint не вернул положительный `usage.cost`, а у модели нет `pricing` или в ответе отсутствует `usage`, функция возвращает `undefined` вместо `0`:

```ts
// src/shared/lib/llm/llm.ts
function resolveProfileCost(
  spec: ModelDefinition | undefined,
  rawCost: number | undefined,
  usage: ChatResult["usage"],
): number | undefined {
  if (typeof rawCost === "number" && rawCost > 0) return rawCost;
  if (!spec?.pricing || !usage) return undefined;
  const total = usage.promptTokens + usage.completionTokens;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const cost =
    (usage.promptTokens / 1_000_000) * spec.pricing.inputPricePerMTok +
    (usage.completionTokens / 1_000_000) * spec.pricing.outputPricePerMTok;
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}
```

#### 4.2. Конфигурация генерации и промпт `Judge_Tiebreaker_Prompt`

В `src/features/generation/Generation/config/generation.config.ts` сетка температур `DRAFT_SLOTS` переведена на `[0.7, 0.85, 1.0]`, лимит вывода чистильщика `CLEANER_MAX_TOKENS` поднят с `64_000` до `82_000` (для `qwen-3.8-max` в `claudehub` транспорт клампит до `64_000`, у провайдеров `base.cleaner` потолок `131_072`), добавлена константа `JUDGE_TIEBREAKER_PROMPT_FILE = "Judge_Tiebreaker_Prompt"`.

Файл `docs/Info_ForGeneration/generation/judge/Judge_Tiebreaker_Prompt.md` зарегистрирован в `GENERATION_ENTRIES` (`src/features/prompts/config/prompt-files.config.ts`) и засижен в `PromptGenerationsFiles` как `v1`. Промпт сфокусирован только на одновременном сравнении трёх черновиков при цикле `1 : 1 : 1` (без упоминаний бандла, заголовка или валидации), явно раскрывает критерии качества (читаемость и ритм, связность и ход мысли, подача и интерес, живой голос без шаблонов, смысл и финал), содержит анти-bias блок (случайный порядок `<draft label="...">`, цифра `label` и длина/плотность фактов не дают бонуса) и требует JSON строго в порядке `{"justification": "...", "winner": "<1|2|3>"}`. Правила `Generation_Judge_Rules` в него не дублируются — они передаются в `user`-сообщении наравне с шагами `1..3`.

#### 4.3. Ротация треугольника `modelSlot × temperature × angle` (G3)

**`generateDrafts(cleanPrompt, chatTemp, pillar, seed, anglesPool?)`**

- Принимает: очищенный промпт, функцию `chatTemp(messages, temperature, slotLabel?)`, `pillar`, строковый `seed` (в оркестраторе передаётся `generatedPostId`) и опциональный предзагруженный пул углов.
- Возвращает: `Promise<Draft[]>` длины 3 с фиксированными метками `label: "1" | "2" | "3"`.
- Логика: один детерминированный поток `seededRandom(seed)` (`mulberry32`) сначала выбирает 3 угла с приоритетом текущего пиллара (`pickAngles`), затем независимо перемешивает углы, массив температур `[0.7, 0.85, 1.0]` и массив модельных слотов `["1", "2", "3"]`. Все три запроса запускаются параллельно через `Promise.all`.

```ts
// src/features/generation/Generation/steps/multi/index.ts
export async function generateDrafts(
  cleanPrompt: string,
  chatTemp: ChatTempFn,
  pillar: Pillar,
  seed: string = "default",
  anglesPool?: readonly DraftAngle[],
): Promise<Draft[]> {
  const allAngles = anglesPool ?? (await loadDraftAngles());
  const rand = seededRandom(seed);
  const angles = shuffleWith(pickAngles(allAngles, pillar, rand, DRAFT_SLOTS.length), rand);
  const temperatures = shuffleWith(DRAFT_SLOTS.map((s) => s.temperature), rand);
  const modelSlots = shuffleWith(DRAFT_SLOTS.map((s) => s.label), rand);

  return Promise.all(
    DRAFT_SLOTS.map(async (slot, i) => {
      const angle = angles[i];
      const temperature = temperatures[i];
      const modelSlotLabel = modelSlots[i];
      const llm = await chatTemp(messages(cleanPrompt, angle.instruction), temperature, modelSlotLabel);
      return {
        label: slot.label,
        text: llm.text.trim(),
        temperature,
        instruction: angle.instruction,
        angleId: angle.id,
        pillars: [...angle.pillars],
        model: llm.model,
        fallback: llm.fallback,
      } satisfies Draft;
    }),
  );
}
```

Разделение идентификаторов гарантирует два инварианта: `Draft.label` остаётся `1/2/3` для судьи и `DraftJudge`, а `modelSlotLabel` передаётся только в `chatWithFallback` (`slotLabel`) и индексирует `slotStats` в `runGeneration()`. Поскольку `modelSlots` — перестановка `["1", "2", "3"]`, каждый слот в `claudehub` (`Opus`, `Astra`, `Sonnet 5.5`) и каждый ключ `slotStats` используются ровно один раз. Фактически ответившая модель (включая fallback) пишется в `Draft.model`.

#### 4.4. Параллельный Round-Robin `DraftJudge` и тай-брейк `step = 4`

**Построение сетки — `buildRoundRobinPairs(drafts)`**

- Проверяет, что передано ровно 3 драфта с уникальными метками.
- Формирует пары через канонический ключ `seenPairs` (`[a.label, b.label].sort().join("|")`), исключая дубли и зеркальные матчи (`2 vs 1` после `1 vs 2`), и ведёт счётчик участий `appearances`.
- Перед любым LLM-вызовом выполняет fail-fast проверки: отсутствие самоматчей, `pairs.length === 3 && seenPairs.size === 3`, ровно 2 участия у каждого драфта (`2, 2, 2`).
- Внутри каждой пары стороны `left`/`right` случайно меняются местами (50/50), затем случайно перемешивается порядок самих пар и им назначаются номера `step = 1, 2, 3`.

**Оркестрация — `judgeDrafts(generatedPostId, drafts, chat, deps?)`**

- Параллельно загружает `Generation_Judge_Rules` (+ `version`) и `Judge_Base_Prompt`. `Judge_Tiebreaker_Prompt` на этом этапе не читается.
- Создаёт строку `DraftJudge` и запускает все 3 `runJudgeStep(p.step, ...)` параллельно через `Promise.all`.
- Сортирует результаты по `step` (`1, 2, 3`) и сохраняет все 3 шага через `saveStep`.
- Считает победы по меткам в `Map<string, number>`, проверяет `totalWins === 3` и ветвится по отсортированному распределению `pattern`:
  - **`"2,1,0"`:** победитель определяется сразу (метка с 2 победами), `step = 4` и `loadTiebreaker()` не вызываются.
  - **`"1,1,1"`:** цикл Кондорсе — лениво загружается `Judge_Tiebreaker_Prompt` из кэша, вызывается `runJudgeTiebreakerStep()`, результат пишется 4-й строкой `DraftJudgeStep` (`step = 4`), победитель берётся из `step4.winnerLabel`.
  - Любое иное распределение завершается исключением инварианта.
- Вызывает `setWinner()` с финальным `winner.label`, `winnerAngleId`, `winnerInstruction`. Поля `cost`, `goodCost` и `attempts` суммируются по всем фактически выполненным шагам (3 или 4), `fallback` вычисляется через `some()`, `model` берётся с последнего выполненного шага с непустым `model`.

**Шаг 4 — `runJudgeTiebreakerStep(input, chat)`**

```ts
// src/features/generation/Generation/steps/judge/step.ts
export async function runJudgeTiebreakerStep(
  input: JudgeTiebreakerInput,
  chat: ChatFn,
): Promise<JudgeStepRecord> {
  const shown = shuffleArray(input.drafts) as [
    JudgeTiebreakerInput["drafts"][number],
    JudgeTiebreakerInput["drafts"][number],
    JudgeTiebreakerInput["drafts"][number],
  ];
  const validLabels = shown.map((d) => d.label);

  let lastError: string | null = null;
  let totalCost = 0;
  let usedFallback = false;
  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildTiebreakerMessages(input, shown, lastError);
    const llm = await chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.fallback) usedFallback = true;
    const verdict = parseVerdict(llm.text);
    const winner = verdict ? resolveWinner3(verdict.winner, validLabels) : null;
    if (verdict && winner) {
      return {
        step: 4,
        leftLabel: shown[0].label,
        rightLabel: shown[1].label,
        thirdLabel: shown[2].label,
        winnerLabel: winner,
        justification: verdict.justification,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        model: llm.model,
        fallback: usedFallback,
        attempts: attempt,
      };
    }
    /* ... формирование lastError и console.warn ... */
  }
  throw new Error("judge: не удалось получить валидный вердикт тай-брейка");
}
```

- `buildTiebreakerMessages()` передаёт в `system` текст `Judge_Tiebreaker_Prompt`, а в `user` — `rules`, три блока `<draft label="...">` в перемешанном порядке `shown` и инструкцию строгого JSON. Обоснования (`justification`) шагов `1..3` не передаются, чтобы исключить привязку к предыдущим выводам.
- `resolveWinner3(value, validLabels)` принимает только точную строку, совпадающую с одной из трёх меток после `.trim()`.

- В `DraftJudgeStep` на шаге 4 сохраняется фактический порядок показа трёх драфтов в `leftLabel`, `rightLabel`, `thirdLabel` (для отладки и отображения в UI/дампе); в статистике роллапов `thirdLabel` не используется — тай-брейк определяется по `step === 4`.

#### 4.5. Проекция прогона (`pipeline-run`)

- `src/features/pipeline-run/server/run-from-db.ts`: в `serializeRunForCompare()` шаги `1..3` форматируются как `Шаг N: A vs B → победил W`, шаг `4` — как `Шаг 4 (тай-брейк ×3): A vs B vs C → победил W`.
- `src/features/pipeline-run/model/from-db.ts`: `steps` сортируются по возрастанию `step` и пробрасывают `thirdLabel` как для `/compare`, так и для загрузки карточки в `/dev`.
- `src/features/pipeline-run/ui/blocks/JudgeBlock.tsx`:
  - `formatPairwiseTally()` считает победы только по шагам `step <= 3` и выводит бейдж вида `draft 1: 2 · draft 2: 1 · draft 3: 0`.
  - `deriveAllLabels()` собирает уникальные метки драфтов из шагов прогона (fallback `["1", "2", "3"]`).
  - Карточка `step === 4` получает бейдж `тай-брейк ×3` и отрисовывает все 3 стороны в фактическом порядке `[leftLabel, rightLabel, thirdLabel]` (fallback — `allLabels`), подсвечивая `winnerLabel`.

#### 4.6. Статистика 3-го этапа `DraftJudge` и `CheckersPairedChart`

В `src/features/statistics/config/statistics.config.ts` версия схемы роллапов поднята до `ROLLUP_SCHEMA_VERSION = 6`, что заставляет `sync.ts` автоматически пересобрать существующие дневные бакеты `StatsDailyRollup` при следующем вызове `updateStatistics()`. Новых таблиц и миграций БД для аналитики не требуется — все метрики хранятся в JSON-поле `StatsDailyRollup.qualityJson.draftJudge`.

**Сбор данных (`src/features/statistics/server/sync.ts`):**
- В `select` по `draftJudge` выбираются `steps` (`orderBy: { step: "asc" }`, поля `step`, `leftLabel`, `rightLabel`, `thirdLabel`, `winnerLabel` — без тяжёлого `justification`).
- Из элементов `drafts` сохраняются метаданные `label`, `temperature`, `angleId`, `instruction`, `model` и вычисляемая до отбрасывания тела длина `textLen`.

**Балльная модель и строгий фильтр Round-Robin (`rollup-builder.ts`):**
- `accumulateDraftJudgeSteps()` обрабатывает **строго Round-Robin прогоны** (ровно 3 драфта и 3 попарных шага `step ∈ 1..3` с суммой побед `3`). Старые 2-шаговые прогоны и неполные записи полностью пропускаются, чтобы не искажать `cycleRatePct`, баллы и статистику мест.
- Начисление баллов и мест:
  - **`[2, 1, 0]`:** 1-е место (`2` победы) → **2 балла** (`first`), 2-е (`1` победа) → **1 балл** (`second`), 3-е (`0` побед) → **0 баллов** (`third`).
  - **`[1, 1, 1]` (цикл Кондорсе + шаг 4):** всем трём драфтам по **1 баллу**, а финальному победителю `winnerLabel` шага 4 дополнительно **+1 балл** → итого **2 / 1 / 1** (`first` для победителя, `second` для двоих остальных, `third = 0`).
- По единому аддитивному бакету `DraftDimensionRollupBucket` (`wins`, `matches`, `points`, `appearances`, `first`, `second`, `third`, `valPass`, `valWarn`, `valFail`) считаются 6 измерений: `angles`, `temperatures`, `models`, `angleByTemperature`, `modelByTemperature`, `modelByAngle`. Вердикт валидации (`pass`/`warn`/`fail`) привязывается к финальному победителю раунда.
- Дополнительно фиксируются `headToHeadAngles`, `leftWins`/`rightWins`, `longerWins`/`shorterWins`, `tiebreakerPos1Wins`/`tiebreakerPos2Wins`/`tiebreakerPos3Wins` (по фактическому порядку показа `[leftLabel, rightLabel, thirdLabel]` на шаге 4) и счётчики побед в тай-брейке.

**Слияние по профилям и ранжирование (`rollup-merger.ts`):**
- `mergeDetailedRollups()` собирает `draftJudgeStats` в формате `{ all, byProfile, availableProfiles }` (как `modelRadar`) для мгновенного переключения профилей (`Все | Base | Gemini | ClaudeHub`) на клиенте.
- Для каждого элемента считаются `avgPoints` (`0..2`), `scorePct`, `winRatePct`, `zeroPct` (доля `0`-балльных 3-х мест), `validation.passPct` и флаг малой выборки `lowSample` (`appearances < 3`).
- Сортировка рейтингов использует байесовское сглаживание `(points + 2) / (appearances + 2)` (приор `1.0`, вес `2`), чтобы случайный `1/1 (2.00 б.)` не обгонял стабильного лидера; в UI при этом отображаются точные фактические значения.

**Визуализация (`DraftJudgeStatsCard.tsx`, `QualitySection.tsx`, `CheckersPairedChart.tsx`):**
- Устаревшие дублирующие блоки «только финальные победы» (`draftAngles` / `draftTemperatures`) заменены единой полноширинной карточкой `DraftJudgeStatsCard.tsx`:
  - свитчер профилей `Все профили | Base | Gemini | ClaudeHub`;
  - 4 KPI-карточки (турниры, циклы Кондорсе, position bias `L/R` + шаг 4 `#1/#2/#3`, length bias);
  - таблицы баллов, мест (`1 / 2 / 3`, `0 б.%`), попарного `Win%` и `Validation Pass%` по температурам, моделям и углам;
  - блок пересечений с вкладками: теплокарта **`Угол × t`** (с топом лучших и проигрывающих связок), **`Модель × t`**, **`Модель × Угол`**, **`Head-to-Head углов`** и **`Тай-брейк (шаг 4)`**.
- В `CheckersPairedChart.tsx` вместо `agreedVal: c.agreedByBothPct ?? 0` передаётся исходное `c.agreedByBothPct`:

```tsx
// src/features/studio/ui/stats/charts/CheckersPairedChart.tsx
const data = checkers.map((c) => ({
  ...c,
  scorePct: c.avgScore !== null ? Math.round(c.avgScore * 100) : 0,
  agreedVal: c.agreedByBothPct,
}));

const unanimouslyClean = checkers.filter((c) => c.scoreCount > 0 && c.agreedByBothPct === null);
```

При `null` Recharts не рисует синий бар согласия; для чекеров из `unanimouslyClean` выводится явная подпись в легенде, бейджи под графиком (`нет находок · единогласно чисто`) и соответствующий текст в тултипе. Реальное расхождение при `issuesTotal > 0` и `agreedByBothPct === 0` по-прежнему отображается нулевым значением.

### 5. Потоки данных

**Генерация и выбор победителя (G3 → G4/G5)**

```
runGeneration(input, deps)
    ↓ seed = flow.generatedPostId
generateDrafts(cleanPrompt, trackedChatTemp, pillar, seed, draftAnglesPool)
    ├── pickAngles(allAngles, pillar, rand, 3) → 3 уникальных угла
    ├── shuffleWith(angles / [0.7, 0.85, 1.0] / ["1", "2", "3"], rand)
    └── Promise.all ×3 → chatWithFallback(case: "drafts", temperature, slotLabel)
            ├── base: deepseek/deepseek-v4.1-flash-1214
            └── claudehub: slot "1" Opus · slot "2" Astra · slot "3" Sonnet 5.5
        ↓ slotStats[modelSlotLabel] (1-к-1) + Draft[] с label "1"|"2"|"3"
judgeDrafts(generatedPostId, drafts, trackedJudgeChat)
    ├── Promise.all([loadRules(), loadBasePrompt()])
    ├── buildRoundRobinPairs(drafts) → 3 пары (seenPairs, appearances = 2,2,2)
    ├── createDraftJudge(...) → draftJudgeId
    ├── Promise.all ×3 → runJudgeStep(step 1..3, ...) [case: "generation"]
    ├── sort by step → saveStep(draftJudgeId, step) ×3
    ├── подсчёт wins (assert sum === 3)
    │   ├── [2, 1, 0] → winnerLabel = метка с 2 победами (step 4 не вызывается)
    │   └── [1, 1, 1] → loadTiebreakerPrompt() [Judge_Tiebreaker_Prompt]
    │                     ↓
    │                   runJudgeTiebreakerStep(shuffled 3 drafts, без прошлых justification)
    │                     ↓
    │                   saveStep(draftJudgeId, step 4)
    └── setDraftJudgeWinner(draftJudgeId, winner.label, { winnerAngleId, winnerInstruction })
    ↓
recordCostOnce("judge", sum по 3 или 4 шагам) + emit({ type: "judge", steps, ... })
```

**Агрегация статистики и отображение в Studio**

```
updateStatistics()
    ↓ rollupSchemaVersion (4) !== ROLLUP_SCHEMA_VERSION (5) → full rebuild
fetchTerminalRunsForRollup(null)
    └── draftJudge: { winner*, drafts(label, temperature, angleId, model, textLen), steps(step, left, right, winner) }
    ↓
buildDailyRollups(runs)
    ├── прежняя логика draftAngles / draftTemperatures (по финальному победителю)
    └── accumulateDraftJudgeSteps(q, dj)
            ├── step === 4 → tiebreakerCount, tiebreaker{Angles,Temperatures,Models}
            └── step 1..3  → pairwiseMatches, left/right, longer/shorter, wins/matches, headToHeadAngles
    ↓
StatsDailyRollup (запись в транзакции под advisory lock)
    ↓ запрос дашборда
mergeDetailedRollups(rows, period)
    ├── draftJudgeStats (cycleRatePct, bias, winRatePct, headToHeadAngles)
    └── checkers[].agreedByBothPct (null при issuesTotal === 0)
    ↓
QualitySection
    ├── CheckersPairedChart (null → без бара, бейдж «нет находок · единогласно чисто»)
    └── карточка DraftJudge (финальные победы + сводка 3-го этапа Round-Robin)
```

### 6. Граничные случаи и обработка ошибок

- **Нарушение инвариантов сетки `Round-Robin`:** если в `buildRoundRobinPairs()` передано не 3 драфта, есть дубли меток, самоматч, число уникальных пар `!== 3` или участия не равны `2, 2, 2` — выбрасывается ошибка до первого LLM-вызова и создания `DraftJudge`.
- **Нарушение инвариантов подсчёта побед:** неизвестный `winnerLabel`, сумма побед `!== 3` или распределение, отличное от `[2, 1, 0]` и `[1, 1, 1]`, завершают `judgeDrafts()` ошибкой инварианта до вызова `setWinner()`.
- **Сбой одного из параллельных шагов `1..3`:** если любой из 3 попарных вызовов не получил валидный JSON после `RETRY_DEFAULTS.validateAttempts` попыток, `Promise.all` отклоняется и весь шаг `judge` завершается ошибкой (накопленная стоимость попавших в `trackCost` попыток фиксируется в `catch` `runGeneration()`).
- **Невалидный ответ тай-брейка (`step = 4`):** метка вне набора трёх драфтов, лишние слова (`"Драфт 2"`, `"2 > 1"`) или битый JSON отклоняются `resolveWinner3()` с передачей `lastError` в следующее `user`-сообщение до `RETRY_DEFAULTS.validateAttempts` попыток, затем пробрасывается ошибка `"judge: не удалось получить валидный вердикт тай-брейка"`.
- **Отсутствие `usage.cost` и `usage` в ответах прокси:** `resolveProfileCost()` считает цену по `pricing` из `CLAUDEHUB_MODELS_DEF`, если пришли токены `usage`, и возвращает `undefined`, если нет ни `usage.cost > 0`, ни пары `pricing + usage`.
- **Фильтрация устаревших данных в статистике `DraftJudge`:**
  - исторические 2-шаговые прогоны `DraftJudge` (менее 3 попарных шагов или неполный набор из 3 драфтов) полностью пропускаются в `accumulateDraftJudgeSteps()`, чтобы не искажать `cycleRatePct`, баллы и статистику мест;
  - роллапы без поля `draftJudge` безопасно читаются мерджером через `isRecord(qRaw.draftJudge)`, возвращая нулевые счётчики и `null` для `leftWinPct`/`longerWinPct` без `NaN`;
  - драфты без `textLen` (например, если `text` не строка) или пары с равной длиной исключаются из расчёта `longerWins`/`shorterWins`.
- **Различие `agreedByBothPct === null` и `0`:** `null` (0 находок) в `CheckersPairedChart` не рисует бар и помечается как «единогласно чисто», тогда как `0` при `issuesTotal > 0` остаётся нулевым значением расхождения моделей.
- **Смена `ROLLUP_SCHEMA_VERSION = 6`:** пересборка существующих `StatsDailyRollup` происходит лениво при первом вызове `updateStatistics()` (или ручном `npm run stats:rebuild`).
