---

**Дата:** 17.12.2026
**Теги:** #features #validation #calibration #llm-transport #prompts

---

# Калибровка системы валидации V3 (`CalibrationSystemV3Feature`)

## 1. Зачем

Контрольный двусторонний аудит этапа валидации (`BEST` и `SLOP` прогоны после калибровки V2) выявил пять системных ограничений в транспорте, расчёте оценок, передаче данных паспорта и правилах субагентов:

1. **Повторный заход на упавшего провайдера:** при двух провайдерах на модель (`A`, `B`) и лимите `MODEL_PROVIDER_MAX_ATTEMPTS = 3` оркестратор `chatWithFallback` прогонял очередь `A → B → A`, возвращаясь на уже отказавший или зависший первый провайдер перед переходом на `fallback`.
2. **Недостижимость `warn` от накопления `low` и разный шаг штрафа:** при пороге `VERDICT_WARN_BELOW = 0.70`, шаге `−0.05` и поле `0.75` в ветке `low-only` обычные чекеры (`groundedness`, `compliance`, `voice_tone`, `structure`) физически не могли получить `warn` при любом числе одиночных замечаний, а `ai_tells` использовал отдельный шаг `−0.06`.
3. **Разрыв по `passport.suspicious[]` и искажение пересказа аналитиком:** `suspicious[]` передавался только в `ai_tells` и `structure`, тогда как `compliance`, `groundedness` и `voice_tone` его не получали. Одновременно промпт аналитика провоцировал заполнение `suspicious[]` обычными числами и фактами (дублируя `numbers[]`/`claims[]`), а в `summary` и `claims[].text` модель могла самостоятельно подставлять конкретный объект вместо двусмысленного местоимения, скрывая дефект от `structure`.
4. **Перекос в сторону молчания на реальных дефектах:** в `structure` правило §1.2 («если существует хотя бы одно естественное прочтение — не объявляй дефектом») напрямую конфликтовало с маркером `С02` (конкурирующие референты), а в `compliance` правило 4 оснований требовало буквальной рублёвой суммы, срока или слова «100%» и пропускало неявные безусловные обещания практического результата читателю. Кроме того, общие определения `low`/`medium` дублировались по всем специфичным промптам.
5. **Незакрытые паттерны ИИ-текста в `ai_tells`:** реестр `М01–М20` не покрывал искусственную ИИ-эмфазу и перебор разговорных переходников, рекламно-витринный язык описаний, а также буквальные оговорки модели об ограничениях знаний и «письмо о документе/источниках».

Калибровка V3 переводит транспорт на однократный проход по паре провайдеров (`A → B`), вводит единые пороги `warn < 0.75` / `fail < 0.35` и единый шаг `low = −0.08` (пол `0.50` / `0.40`), пробрасывает `passport.suspicious[]` во все пять чекеров, балансирует базовый и доменные промпты против молчания при сохранении требования текстовой опоры и расширяет реестр `ai_tells` до `М01–М22`.

## 2. Где/что уже было

Реализация встроена в существующий контур валидации `runValidation()` (`src/features/validation/Validation/index.ts`) и общий SSE-транспорт OpenRouter (`src/shared/lib/llm/`). Повторная реализация ключевых механизмов не потребовалась — переиспользованы:

- **`src/shared/lib/llm/llm.ts` (`chatWithFallback`)** — логика построения `attemptQueue` через `Array.from({ length: MODEL_PROVIDER_MAX_ATTEMPTS }, (_, i) => queue[i % queue.length])` уже параметризована константой из `config.ts`; изменение лимита на `2` не потребовало правок в самом оркестраторе транспорта.
- **`src/shared/lib/validation/verdict.ts`** — изоморфный модуль расчёта вердиктов без серверных зависимостей. Его напрямую импортируют и серверный слой (`src/features/validation/Validation/steps/checkers/verdict.ts`), и UI (`src/features/pipeline-run/ui/blocks/ValidationChecksBlock.tsx`), а `validation.config.ts` реэкспортирует `VERDICT_FAIL_BELOW` и `VERDICT_WARN_BELOW`.
- **`src/features/validation/Validation/steps/analyst/types.ts` и `validate.ts`** — структура `SuspiciousRecord` (`{ quote, paragraphIndex, reason }`) уже типизирована в `TextPassport` и валидируется кодом аналитика, а `formatParagraphTag` в `steps/analyst/metrics.ts` переводит 0-based `paragraphIndex` в 1-based тег `[Pn]`.
- **`src/features/validation/Validation/steps/checkers/run-checker.ts` и `dedup.ts`** — боевой x2-раннер, Span-Overlap дедупликация, матрица агрегации (`FULL_SAFETY_SINGLE_CHECKERS`, `HIGH_ONLY_SAFETY_SINGLE_CHECKERS`, `WARN_ONLY_CHECKERS`, `AI_TELLS_M20_PATTERN`) и вызов `computeCheckerScore()` работают без изменений; новые маркеры `М21`/`М22` автоматически попадают в общую ветку `ai_tells` (`low`/`medium` с консенсусной эскалацией `medium + medium → high`).
- **`src/features/validation/lib/load-validation-files.ts`** — загрузка промптов валидации в рантайме по-прежнему идёт из таблицы БД `ValidationFiles`; обновлённые `.md`-файлы в `docs/Info_ForGeneration/` активируются в боевом пайплайне после запуска сида.

## 3. Архитектура

Калибровка V3 охватывает четыре слоя, каждый из которых отвечает за свою границу и не смешивает конфигурацию с бизнес-логикой:

```
CalibrationSystemV3
├── Transport Config (src/shared/lib/llm/config.ts)
│   └── MODEL_PROVIDER_MAX_ATTEMPTS = 2 → потребляется chatWithFallback (llm.ts)
├── Verdict & Scoring (единая математика без дублирования порогов)
│   ├── src/shared/lib/validation/verdict.ts          — изоморфные пороги 0.75 / 0.35 + computeSingleCheckerVerdict / computeChecksVerdict
│   ├── steps/checkers/score.ts                       — именованные константы low-only (-0.08, полы 0.50 / 0.40) и computeCheckerScore
│   └── steps/checkers/verdict.ts + UI ChecksBlock    — пересчёт после синтезатора и отображение локального вердикта
├── Prompt Builders (steps/checkers/*/prompt.ts)
│   ├── compliance / groundedness / voice-tone        — проброс (passport.suspicious ?? []) в каноническом формате [Pn] «quote» — reason
│   └── ai-tells/prompt.ts                            — обновление user-инструкции диапазона М01–М22
└── Prompt Layer on Disk (docs/Info_ForGeneration/Validation_*.md)
    ├── Validation_Analyst_Prompt.md                  — нейтральность пересказа местоимений + фильтр спама в suspicious[]
    ├── Validation_SubAgents_Base_Prompt.md           — блок «цена придирки vs цена молчания» + единая базовая шкала Severity
    ├── Validation_Structure_Prompt.md                — развод §1.2 и С02, баланс §1.3, доменные критерии §7
    ├── Validation_Compliance_Prompt.md               — неявные обещания без суммы/«100%» + описание suspicious[]
    ├── Validation_Voice_Tone / Groundedness          — описание suspicious[] + снятие общих дублей Severity
    └── Validation_AI_Tells_Prompt.md                 — расширение М20, новые М21/М22, диапазон М01–М22
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `MODEL_PROVIDER_MAX_ATTEMPTS` (`shared/lib/llm/config.ts`) | Лимит попыток перебора провайдеров на одну модель (`2`) | константа `number` | Читается `runModel()` в `shared/lib/llm/llm.ts` |
| `VERDICT_FAIL_BELOW`, `VERDICT_WARN_BELOW`, `computeSingleCheckerVerdict`, `computeChecksVerdict` (`shared/lib/validation/verdict.ts`) | Изоморфный расчёт локального и общего вердикта по порогам `0.35` / `0.75` | `CheckerVerdictInput` / `CheckerVerdictInput[]` → `ValidationVerdict \| null` | Используется `checkers/verdict.ts`, `validation.config.ts`, `ValidationChecksBlock.tsx` |
| `computeCheckerScore` (`checkers/score.ts`) | Детерминированный расчёт `score` по `checkerId` и `issues[]` с единым шагом `low = −0.08` | `(checkerId: string, issues: CheckerIssue[])` → `number` (`0..1`) | Вызывается из `runChecker()` (`run-checker.ts`) и `computeFinalVerdict()` (`checkers/verdict.ts`) |
| `buildComplianceMessages` (`checkers/compliance/prompt.ts`) | Сборка `user`-сообщения `compliance` с блоком `suspicious[]` | `(ComplianceInput, lastError: string \| null)` → `ChatMessage[]` | Использует `numberParagraphs`, `formatParagraphTag` |
| `buildGroundednessMessages` (`checkers/groundedness/prompt.ts`) | Сборка `user`-сообщения `groundedness` с блоком `suspicious[]` до блока `БАНДЛ` | `(GroundednessInput, lastError: string \| null)` → `ChatMessage[]` | Использует `numberParagraphs`, `formatParagraphTag` |
| `buildVoiceToneMessages` (`checkers/voice-tone/prompt.ts`) | Сборка `user`-сообщения `voice_tone` с блоком `suspicious[]` после `transitions` | `(VoiceToneInput, lastError: string \| null)` → `ChatMessage[]` | Использует `numberParagraphs`, `formatParagraphTag` |
| `buildAiTellsMessages` (`checkers/ai-tells/prompt.ts`) | Сборка `user`-сообщения `ai_tells` с подсказкой реестра `М01–М22` | `(AiTellsInput, lastError: string \| null)` → `ChatMessage[]` | Использует `numberParagraphs`, `formatParagraphTag`, `formatParagraphTags` |

### Итоговая матрица порогов `score` → `verdict` (V3)

| Профиль чекера | `0` находок | `1 / 2 / 3 low` | `4 low` | Пол `low-only` | `1 medium` | Пол `medium` | `1+ high` |
|---|---|---|---|---|---|---|---|
| `groundedness`, `compliance` (hard) | `1.00` (`pass`) | `0.92 / 0.84 / 0.76` (`pass`) | `0.68` (`warn`) | `0.50` (`7+ low`, `warn`) | `0.68` (`warn`) | `0.35` (`warn`) | `[0.00, 0.59]` (`fail`) |
| `voice_tone`, `structure` (warn-only) | `1.00` (`pass`) | `0.92 / 0.84 / 0.76` (`pass`) | `0.68` (`warn`) | `0.50` (`7+ low`, `warn`) | `0.68` (`warn`) | `0.35` (`7+ med`, `warn`) | трактуется как `medium` → `[0.35, 0.68]` (`warn`) |
| `ai_tells` (hard) | `1.00` (`pass`) | `0.92 / 0.84 / 0.76` (`pass`) | `0.68` (`warn`) | `0.40` (`8+ low`, `warn`) | `0.65` (`warn`) | `0.20` (`fail` при `< 0.35`) | `[0.00, 0.59]` (`fail`) |

## 4. Реализация

### 4.1. Ограничение перебора провайдеров в SSE-транспорте

```ts
// src/shared/lib/llm/config.ts
// Максимум попыток на одну модель при переборе провайдеров:
// один проход по паре провайдеров (A → B) без повторного захода на упавший.
export const MODEL_PROVIDER_MAX_ATTEMPTS = 2;
```

**Связь с `chatWithFallback` (`src/shared/lib/llm/llm.ts`):**

```ts
// src/shared/lib/llm/llm.ts
const providers = route?.order.filter(Boolean) ?? [];
const queue = providers.length > 0 ? providers : [""];
const attemptQueue =
  queue.length > 1
    ? Array.from({ length: MODEL_PROVIDER_MAX_ATTEMPTS }, (_, i) => queue[i % queue.length])
    : queue;
const loopedProviders = new Set<string>();

for (const provider of attemptQueue) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if (provider && loopedProviders.has(provider)) continue;
  /* withRetry(chatText(...)) -> при не-retryable ошибке или исчерпании попыток переход к следующему провайдеру */
}
```

- **Назначение:** исключить холостую третью попытку на уже отказавшем первом провайдере модели.
- **Логика:** при двух провайдерах (`queue.length >= 2`, например `["relace/fp4", "deepinfra/fp8"]`) формируется `attemptQueue = [queue[0], queue[1]]`. Каждый провайдер пробуется не более одного раза: при ошибке TTFT/Idle, `ReasoningLoopError`, пустом ответе или невалидном JSON управление переходит на второй провайдер, а после его отказа — сразу на `fallback` (и далее `fallback2` при наличии).
- **Состав и порядок провайдеров** в `src/config/model-registry.ts` и тайминги в `src/shared/lib/llm/openrouter.ts` не изменялись.

### 4.2. Изоморфные пороги вердикта и единая формула `score`

```ts
// src/shared/lib/validation/verdict.ts
// Пороги вердикта кодом: fail < 0.35 <= warn < 0.75 <= pass.
// Порог fail = 0.35 безопасен для warn-only чекеров (voice_tone, structure):
// их минимальный пол в score.ts ровно 0.35, а проверка ниже строгая (< VERDICT_FAIL_BELOW).
export const VERDICT_FAIL_BELOW = 0.35;
export const VERDICT_WARN_BELOW = 0.75;

export const HARD_CHECKERS = ["groundedness", "compliance", "ai_tells"] as const;

export function computeSingleCheckerVerdict(check: CheckerVerdictInput): ValidationVerdict | null {
  if (check.error != null || check.score == null) return null;
  if (check.score < VERDICT_FAIL_BELOW) return "fail";
  if (HARD_SET.has(check.checkerId) && check.issues?.some((i) => i.severity === "high")) return "fail";
  if (check.score < VERDICT_WARN_BELOW) return "warn";
  return "pass";
}
```

**`computeSingleCheckerVerdict(check)` и `computeChecksVerdict(checks)`**

- **Назначение:** задают единые пороги вердикта для бэкенда и UI.
- **Взаимодействия:**
  - `src/features/validation/Validation/steps/checkers/verdict.ts` вызывает `computeChecksVerdict()` в `computeVerdict()` и `computeFinalVerdict()`, а также `computeSingleCheckerVerdict()` в `computeCheckerVerdict()`.
  - `src/features/pipeline-run/ui/blocks/ValidationChecksBlock.tsx` импортирует `computeSingleCheckerVerdict` напрямую для рендера бейджа локального вердикта в `CheckerDetails` и `CheckerCard`.
  - `src/features/validation/Validation/config/validation.config.ts` реэкспортирует `HARD_CHECKERS`, `VERDICT_FAIL_BELOW`, `VERDICT_WARN_BELOW` без локальных копий чисел.
- **Логика:** `error != null || score == null` → `null`; `score < 0.35` → `"fail"`; наличие `severity === "high"` у `HARD_CHECKERS` → `"fail"`; `score < 0.75` → `"warn"`; иначе `"pass"`.

```ts
// src/features/validation/Validation/steps/checkers/score.ts
const HARD_SET = new Set<string>(HARD_CHECKERS);

// Единый шаг штрафа в ветке low-only для всех 5 чекеров и полы по профилям:
// при VERDICT_WARN_BELOW = 0.75 1–3 low остаются в pass (0.92/0.84/0.76),
// а 4 low дают 0.68 < 0.75 -> warn (пол обычных чекеров снижен с 0.75 до 0.50).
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

export function computeCheckerScore(checkerId: string, issues: CheckerIssue[]): number {
  if (issues.length === 0) return 1.0;

  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  for (const issue of issues) {
    if (issue.severity === "high") highCount += 1;
    else if (issue.severity === "medium") mediumCount += 1;
    else lowCount += 1;
  }

  if (checkerId === "ai_tells") return computeAiTellsScore(highCount, mediumCount, lowCount);

  const isHard = HARD_SET.has(checkerId);

  if (isHard && highCount > 0) {
    const raw = 0.55 - 0.15 * (highCount - 1) - 0.05 * mediumCount - 0.01 * lowCount;
    return clamp(round2(raw), 0.0, 0.59);
  }

  const effectiveMedium = mediumCount + (isHard ? 0 : highCount);
  if (effectiveMedium > 0) {
    const raw = 0.68 - 0.08 * (effectiveMedium - 1) - 0.02 * lowCount;
    return clamp(round2(raw), DEFAULT_MEDIUM_FLOOR, 0.68);
  }

  return Math.max(DEFAULT_LOW_ONLY_FLOOR, round2(1.0 - LOW_ONLY_STEP * lowCount));
}
```

**`computeCheckerScore(checkerId, issues)`**

- **Назначение:** рассчитывает итоговую оценку чекера на основе агрегированных замечаний (как сразу после x2-ансамбля в `runChecker()`, так и повторно после синтезатора в `computeFinalVerdict()`).
- **Логика ветки `low-only`:** шаг штрафа выровнен до `LOW_ONLY_STEP = 0.08` для всех 5 чекеров (включая `ai_tells`). Для обычных чекеров пол снижен с `0.75` до `DEFAULT_LOW_ONLY_FLOOR = 0.5`, для `ai_tells` сохранён `AI_TELLS_LOW_ONLY_FLOOR = 0.4`. В результате `1..3 low` дают `0.92 / 0.84 / 0.76` (`pass`), а начиная с `4 low` оценка падает до `0.68 < 0.75` (`warn`), фиксируя накопление локальных дефектов для будущего редактора.
- **Логика веток `medium` и `high`:** формулы и полы (`0.35` для обычных чекеров, `0.20` для `ai_tells`, `[0.00, 0.59]` для `high`) сохранены без изменений.

### 4.3. Проброс `passport.suspicious[]` в чекеры и синхронизация диапазона `ai_tells`

Все пять промпт-билдеров теперь формируют блок `Подозрительные места (suspicious):` в едином формате `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}` с защитным фолбэком `(passport.suspicious ?? [])`:

```ts
// src/features/validation/Validation/steps/checkers/compliance/prompt.ts
const suspicious = (input.passport.suspicious ?? [])
  .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
  .join("\n");

const user = [
  /* ... ТЕКСТ ПОСТА, ПАСПОРТ (Сводка, claims, numbers) ... */
  "Числа (numbers):",
  numbers || "(реестр пуст)",
  "",
  "Подозрительные места (suspicious):",
  suspicious || "(подозрительных мест нет)",
  "",
  /* ... инструкция формата JSON ... */
].join("\n");
```

```ts
// src/features/validation/Validation/steps/checkers/groundedness/prompt.ts
const suspicious = (input.passport.suspicious ?? [])
  .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
  .join("\n");

const user = [
  /* ... ТЕКСТ ПОСТА, ПАСПОРТ (Сводка, claims, numbers) ... */
  "Числа (numbers):",
  numbers || "(реестр пуст)",
  "",
  "Подозрительные места (suspicious):",
  suspicious || "(подозрительных мест нет)",
  "",
  "БАНДЛ (единственный источник подтверждения сведений поста):",
  input.bundleContext,
  /* ... */
].join("\n");
```

```ts
// src/features/validation/Validation/steps/checkers/voice-tone/prompt.ts
const suspicious = (passport.suspicious ?? [])
  .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
  .join("\n");

const user = [
  /* ... Сводка, claims, numbers, voiceObservations, transitions ... */
  "Финалы:",
  finale || "(финалов нет)",
  "",
  "Подозрительные места (suspicious):",
  suspicious || "(подозрительных мест нет)",
  "",
  /* ... */
].join("\n");
```

- **Размещение блока:** в `compliance` — после `Числа (numbers):`; в `groundedness` — после `Числа (numbers):` и строго до крупного блока `БАНДЛ (...)`, чтобы не теряться в конце контекста; в `voice_tone` — после `Переходы (transitions):`.
- **Обновление диапазона в `ai_tells`:** в `src/features/validation/Validation/steps/checkers/ai-tells/prompt.ts` финальная строка `user`-сообщения синхронизирована с расширенным реестром промпта:

```ts
// src/features/validation/Validation/steps/checkers/ai-tells/prompt.ts
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, issues[]} по контракту чекера.`
      : 'Проверь пост по реестру маркеров машинного письма (М01–М22) и верни один строгий JSON-объект {checkerId: "ai_tells", issues[]} по контракту.',
```

### 4.4. Калибровка промпт-слоя валидации на диске

Промпты в `docs/Info_ForGeneration/` образуют двухслойную систему (базовый промпт + специфичный промпт чекера; для `compliance` дополнительно третьей частью `system` подмешивается `GUARDRAILS`). В рантайме эти тексты загружаются из таблицы БД `ValidationFiles` через `loadValidationFile()` — правки на диске вступают в силу в боевом контуре после пересида БД.

| Промпт (`docs/Info_ForGeneration/`) | Ключевое поведение после V3 |
|---|---|
| `Validation_Analyst_Prompt.md` | Добавлено правило нейтральной точности пересказа (§ «Общие правила» п. 4, `summary`, `claims[].text`, самопроверка): запрещено подставлять от себя конкретный субъект/объект вместо двусмысленного местоимения при двух подходящих участниках. Из `suspicious[]` убран дублирующий сбор обычных чисел/фактов без источника в тексте; оставлены только обещания/давление и наблюдаемые текстовые «швы» (расхождения между абзацами, нераскрытые обещания разбора, чужеродный пункт списка, двусмысленное местоимение, служебные вставки/скачок регистра) в строго нейтральной форме без оценок. |
| `Validation_SubAgents_Base_Prompt.md` | Сохранён абстрактный блок `SAFE HARBORS` (4 класса живой речи без узких списков). После него добавлен блок **«Баланс проверки: цена придирки и цена молчания»** (запрет находок без дословной цитаты и механизма рубрики vs требование оформлять реальные, в том числе локальные `low`, дефекты без натянутых оправданий; без ссылок на «отсев синтезатором»). Введён единый раздел **«Базовая шкала Severity»** (`low`, `medium`, `high` запрещён по умолчанию и разрешён только там, где явно указан специфичным промптом). |
| `Validation_Structure_Prompt.md` | В §1.2 разведены допустимая недосказанность и конкурирующие референты: правило «не объявляй дефектом» действует только для однозначно восстанавливаемого прочтения, а висячее местоимение между двумя подходящими объектами — прямой дефект `С02`. §1.3 и §7 сбалансированы в духе базового промпта (сохранено требование опоры в тексте и `С01–С08`, все 15 законных приёмов §5, запрет `high` и доменные критерии, включая `С04` и `С07`). |
| `Validation_Compliance_Prompt.md` | В «Что входит в запрос» добавлен `suspicious[]` как навигация. В «Антипаттерне обещания», основании №3 блока «Что нужно для находки», «Severity» и «Контракте выхода» закреплено оформление **неявного безусловного обещания практического результата читателю** в будущем времени без рублёвой суммы, срока и слова «100%» (`medium` или `low` при смягчении, но строго не `high`). Сохранены границы `SAFE HARBORS` (дружеское воодушевление без бизнес-результата, честное описание процесса с вероятностью, прошлый кейс). |
| `Validation_Voice_Tone_Prompt.md`, `Validation_Groundedness_Prompt.md` | В «Что входит в запрос» добавлен `suspicious[]` с пометкой «только навигация, не основание». В `## Severity` убраны общие пересказы определений `low`/`medium` со ссылкой на базовый промпт; полностью сохранены доменные карты (9 групп, тест реальной казёнщины и запрет `high` в `voice_tone`; фактическая градация и запрет выдуманных цитат бандла в `groundedness`). |
| `Validation_AI_Tells_Prompt.md` | Реестр расширен до **`М01–М22`**: `М20` дополнен оговорками об ограничениях знаний модели и «письмом о документе/источниках» (с сохранением `high`); добавлен `М21` («Искусственная ИИ-эмфаза и перебор разговорных костылей» — клятвы *«Я серьёзно»*/*«Я не шучу»*/*«Скажу как есть»* и перебор связок `≥2` *«Понимаете…»* / `≥3` *«На самом деле / А по факту»*); добавлен `М22` («Рекламно-витринный язык описаний» — буклетные штампы без проверяемой характеристики). В `§6 Severity` сохранены V2-границы `М04`/`М17`, потолок `medium` для `М01–М19`, `М21–М22` и `high` исключительно для буквального `М20`. |

### Изменения данных и контрактов

Миграций БД и изменений Prisma-схемы нет:

- `TextPassport.suspicious` (`SuspiciousRecord[]`) уже существовал в контракте шага аналитика и сохранялся в `ValidationRun.analysis`.
- Сигнатуры `computeCheckerScore(checkerId, issues)`, `computeSingleCheckerVerdict(check)`, `computeChecksVerdict(checks)` и `computeFinalVerdict(checks, summary)` не изменились.
- Изменение числовых порогов `VERDICT_FAIL_BELOW` (`0.35`) и `VERDICT_WARN_BELOW` (`0.75`) в `src/shared/lib/validation/verdict.ts` синхронно применяется и при записи `ValidationRun.verdict` на сервере, и при вычислении локального вердикта карточек чекеров в `ValidationChecksBlock.tsx` на фронтенде.

## 5. Потоки данных

### Основной поток валидации с калибровкой V3

```
runValidation(input, deps)
    ↓ loadValidationFile("Validation_Analyst_Prompt")
analyzeText(...) [temperature: 0, ttft: 60s]
    ↓ нейтральный паспорт (без додумывания местоимений, очищенный suspicious[])
    ↓ enqueueWrite({ analysis }) + SSE validation_step("analyst", "done")
    ↓
loadValidationFile("Validation_SubAgents_Base_Prompt") [один раз до Promise.all]
    ↓
Promise.all([groundedness, compliance, voice_tone, ai_tells, structure])
    ├── build*Messages() → все 5 чекеров получают (passport.suspicious ?? []) в формате [Pn] «quote» — reason
    │     ├── groundedness: suspicious[] до блока БАНДЛ
    │     ├── compliance / voice_tone / structure / ai_tells: suspicious[] в блоке паспорта
    │     └── ai_tells: инструкция реестра М01–М22
    ├── runChecker() [Слот A || Слот B]
    │     ├── system = Base_Prompt (баланс + шкала Severity) + [GUARDRAILS] + Specific_Prompt
    │     ├── validateCheckerAnswer() → resolveQuoteWithSpan() → LocatedCheckerIssue[]
    │     ├── mergeEnsembleIssues() → Span-Overlap 1-к-1 + матрица severity (dedup.ts)
    │     └── computeCheckerScore() → единый шаг low (-0.08), пол 0.50 / 0.40
    └── enqueueWrite({ checks }) + SSE validation_step(step, "done")
          └── UI (ValidationChecksBlock.tsx) → computeSingleCheckerVerdict() [0.35 / 0.75]
    ↓
synthesizeValidation({ text, checks, round: 1 })
    ↓ enqueueWrite({ summary }) + SSE validation_step("synthesizer", "done")
    ↓
computeFinalVerdict(checks, summary)
    ├── !summary.degraded → пересчёт computeCheckerScore() по summary.issues → computeChecksVerdict() [0.35 / 0.75]
    └── summary.degraded  → откат к computeVerdict(checks) [0.35 / 0.75]
    ↓
persist({ ..., checks, verdict, summary }) + recordCost("validation", cost) + SSE "validated"
```

### Поток перебора провайдеров OpenRouter (`MODEL_PROVIDER_MAX_ATTEMPTS = 2`)

```
chatWithFallback(messages, deps)
    ↓ getCase(modelCase) → primary, fallback, fallback2?
runModel(primary.model, primary.provider)
    ↓ providers.length > 1 → attemptQueue = [queue[0], queue[1]] (ровно 2 попытки)
    ├── Попытка 1: queue[0] → withRetry(chatText(..., stream: true))
    │     └── TTFT/Idle / ReasoningLoopError / пустой ответ / невалидный JSON → переход к queue[1]
    └── Попытка 2: queue[1] → withRetry(chatText(..., stream: true))
          └── отказ → немедленный выход из runModel (без возврата на queue[0])
    ↓
runModel(fallback.model, fallback.provider) [с добавлением причины отказа в messages]
    ↓ при отказе и наличии fallback2
runModel(fallback2.model, fallback2.provider) → результат или throw
```

## 6. Граничные случаи и обработка ошибок

- **Пол warn-only чекеров на границе `VERDICT_FAIL_BELOW = 0.35`:** при 7 и более `medium`-находках (либо при гипотетическом `high` от модели, который суммируется в `effectiveMedium`) `computeCheckerScore` для `voice_tone` и `structure` ограничивает оценку снизу значением `DEFAULT_MEDIUM_FLOOR = 0.35`. Так как `computeSingleCheckerVerdict` использует строгое неравенство `check.score < VERDICT_FAIL_BELOW` (`0.35 < 0.35 === false`), warn-only чекеры гарантированно остаются в `"warn"` и не способны перевести прогон в `"fail"`.
- **Порог перехода `low-only` в `warn`:** для всех пяти чекеров `3 low` дают `0.76 >= 0.75` (`"pass"`), а `4 low` — `0.68 < 0.75` (`"warn"`). При дальнейшем росте числа `low` оценка упирается в пол `0.50` (`7+ low`) у обычных чекеров и `0.40` (`8+ low`) у `ai_tells` — оба значения строго выше `0.35`, поэтому одни `low`-находки никогда не приводят к `"fail"`.
- **Одиночный `medium` у `compliance` при новом пороге `0.75`:** в `dedup.ts` `compliance` относится к `HIGH_ONLY_SAFETY_SINGLE_CHECKERS`, поэтому несогласованный одиночный `medium` понижается до `low` (оценка `0.92 >= 0.75 → "pass"`), а подтверждённый `medium` или одиночный `high` срабатывают штатно (`0.68 → "warn"` / `"fail"`).
- **Частичный или устаревший паспорт без поля `suspicious`:** билдеры `compliance/prompt.ts`, `groundedness/prompt.ts` и `voice-tone/prompt.ts` читают массив через `(passport.suspicious ?? [])`. При пустом или отсутствующем массиве в запрос подставляется маркер `"(подозрительных мест нет)"` без выброса исключения.
- **Один провайдер у модели при `MODEL_PROVIDER_MAX_ATTEMPTS = 2`:** в `llm.ts` генерация `attemptQueue` с `MODEL_PROVIDER_MAX_ATTEMPTS` выполняется только при `queue.length > 1`. Для моделей с одним провайдером (или без явного маршрута) `attemptQueue` равен `queue` длиной `1`, после чего управление сразу переходит на `fallback`.
- **Деградация синтезатора (`summary.degraded === true`) или `summary === null`:** `computeFinalVerdict` не пересчитывает `score` по `summary.issues`, а откатывается к `computeVerdict(checks)` с теми же порогами `0.35` / `0.75`.
- **Разделение промптов на диске и в БД:** рантайм читает `ValidationFiles` из Postgres. До выполнения пересида БД в боевом пайплайне действуют кодовые изменения (транспорт `MODEL_PROVIDER_MAX_ATTEMPTS = 2`, пороги `0.75` / `0.35`, формула `score.ts`, проброс `suspicious[]` и подсказка `М01–М22` в `user`-сообщении `ai_tells`), а обновлённые тексты промптов из `docs/Info_ForGeneration/Validation_*.md` начинают действовать после запуска сида.
