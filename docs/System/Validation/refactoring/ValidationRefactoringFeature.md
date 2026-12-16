---

**Дата:** 16.12.2026
**Теги:** #features #validation #refactoring #ensemble

---

# Validation v1.5: детерминированный score, локальный вердикт, x2-ансамбль и параллельный запуск чекеров

## 1. Зачем

В первом варианте этапа валидации (Shadow) работали главный аналитик (`analyst`) и пять чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`). На первых прогонах проявились четыре системные проблемы:

- **Неверный вердикт на карточках чекеров в UI.** В `CheckerCard` и `CheckerDetails` передавался общий `verdict` всего `ValidationRun`. Из-за этого чистый чекер с `score: 1.00` и `issues: []` отображал бейдж `итог warn`, если любой другой чекер нашёл проблему `medium`.
- **Рассинхронизированный `score` от LLM.** Модели ставили `score < 1.0` при пустом `issues[]`, завышали оценку при множестве `medium`, а фильтрация битых цитат (`droppedQuotes`) в коде не пересчитывала число, выставленное моделью. Правила расчёта шкалы дублировались в пяти промптах.
- **Последовательный запуск чекеров.** В `runValidation` все пять независимых чекеров вызывались по очереди через `await`, хотя используют один и тот же текст поста и паспорт аналитика.
- **Плавающий recall одиночного прогона.** Один прогон на одной модели с `temperature: 0` пропускал часть замечаний, особенно на объёмном промпте `Validation_Structure_Prompt.md` (842 строки).

После рефакторинга оценку `score` и локальный вердикт чекера детерминированно считает код по валидированному списку `issues[]`, пять чекеров запускаются параллельно с общим `AbortController`, а каждый чекер внутри выполняет два параллельных прогона на разных семействах моделей (`Слот A` + `Слот B`) и объединяет их находки кодом.

## 2. Где/что уже было

Рефакторинг встроен в существующий контур Shadow-валидации без изменения схемы БД (`ValidationRun.checks` JSON, `ValidationFiles`):

- **Оркестратор пайплайна и валидации:** `runValidation` в `src/features/validation/Validation/index.ts` уже запускался после шага генерации `G7` внутри изолированного `try/catch` и сохранял прогресс подэтапов через `startValidationRunProgress` / `updateValidationRunProgress` и итоговый отчёт через `saveValidationRun`.
- **Раннер и валидатор чекеров:** общий раннер `runChecker` (`src/features/validation/Validation/steps/checkers/run-checker.ts`), валидатор ответа `validateCheckerAnswer` (`validate.ts`) и вычисление вердикта `computeVerdict` (`verdict.ts`) уже обслуживали все пять обёрток чекеров (`groundedness`, `compliance`, `voice-tone`, `ai-tells`, `structure`).
- **Реестр моделей и сид промптов:** `MODEL_REGISTRY` в `src/config/model-registry.ts` уже содержал отдельные кейсы для каждого чекера, а `seed-validation-files.ts` загружал промпты из `docs/Info_ForGeneration/` в таблицу `ValidationFiles`.
- **Фронтенд `pipeline-run`:** `ValidationSubSteps.tsx` и `ValidationChecksBlock.tsx` уже поддерживали одновременное отображение нескольких активных подэтапов и рендер карточек `CheckerCard`.

## 3. Архитектура

Логика разделена на три слоя: оркестрация группы чекеров, ансамблевый раннер с детерминированным расчётом оценки и локальная проекция вердикта в UI.

```
Validation
├── Validation/index.ts (runValidation)  — параллельный Promise.all по 5 чекерам + groupCtrl (AbortController)
├── steps/checkers/
│   ├── run-checker.ts (runChecker)      — x2-прогон (Слот A + Слот B) + сложение issuesA + issuesB
│   ├── validate.ts                      — проверка формы {issues[]} и привязка цитат/claimId (без score)
│   ├── score.ts                         — детерминированный расчёт score по issues[] и типу чекера
│   └── verdict.ts                       — computeVerdict (общий) и computeCheckerVerdict (локальный)
├── config/
│   ├── validation.config.ts             — флаг CHECKER_ENSEMBLE_ENABLED, пороги HARD_CHECKERS
│   └── model-registry.ts                — кейс validation_ensemble_b (Слот B)
└── pipeline-run/ui/blocks/
    ├── ValidationBlock.tsx              — общий verdict этапа только в шапке
    ├── ValidationChecksBlock.tsx        — computeSingleCheckerVerdict() в CheckerCard и CheckerDetails
    └── ValidationSubSteps.tsx           — локальный бейдж вердикта в строке подэтапа
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `runValidation` | Параллельный запуск 5 чекеров с fail-fast отменой | `RunValidationInput` → `RunValidationOutput` | `withStepDeadline`, `check*`, `computeVerdict`, `saveValidationRun` |
| `runChecker` | x2-ансамбль (или одиночный прогон), сложение находок, расчёт `score` | `RunCheckerInput` → `CheckerResult` | `runSingleAttemptCycle`, `validateCheckerAnswer`, `computeCheckerScore` |
| `validateCheckerAnswer` | Валидация структуры `{issues[]}`, дословности цитат и `claimId` | `(raw, sourceText, claimIds)` → `CheckerValidation` | `buildQuoteIndex`, `resolveQuote` |
| `computeCheckerScore` | Детерминированный расчёт `score` в `[0.00, 1.00]` | `(checkerId, issues)` → `number` | Читает `HARD_CHECKERS` |
| `computeCheckerVerdict` | Локальный вердикт одного чекера | `CheckerEntry` → `ValidationVerdict \| null` | Делегирует в `computeVerdict([check])` |
| `computeSingleCheckerVerdict` | Клиентский расчёт локального вердикта на карточке UI | `CheckerConclusionView` → `ValidationVerdict \| null` | Используется в `CheckerCard`, `CheckerDetails`, `SubStepRow` |

## 4. Реализация

### Детерминированный расчёт `score` и очистка контракта валидации

Модели-чекеры больше не выставляют `score` и возвращают только `{ checkerId, issues }`. Проверка `raw.score` удалена из `validateCheckerAnswer`: если модель по инерции возвращает поле `score`, оно игнорируется и не вызывает ошибку парсинга.

```ts
// src/features/validation/Validation/steps/checkers/validate.ts
export interface ValidatedCheckerPayload {
  issues: CheckerIssue[];
}

export function validateCheckerAnswer(
  raw: unknown,
  sourceText: string,
  claimIds: ReadonlySet<string>,
  quoteIndex?: QuoteIndex,
): CheckerValidation {
  const qIndex = quoteIndex ?? buildQuoteIndex(sourceText);
  let droppedQuotes = 0;
  const fail = (error: string): CheckerValidation => ({ ok: false, error, droppedQuotes });

  if (!isRecord(raw)) return fail("ответ чекера не является JSON-объектом");
  if (!Array.isArray(raw.issues)) return fail("issues должен быть массивом");
  /* построчная валидация quote, reason, severity, claimId и подсчёт droppedQuotes */
  return { ok: true, value: { issues }, droppedQuotes };
}
```

Итоговый `score` вычисляет `computeCheckerScore(checkerId, issues)` уже после фильтрации битых цитат и объединения находок:

```ts
// src/features/validation/Validation/steps/checkers/score.ts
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

  const isHard = HARD_SET.has(checkerId);

  if (isHard && highCount > 0) {
    const raw = 0.55 - 0.15 * (highCount - 1) - 0.05 * mediumCount - 0.01 * lowCount;
    return clamp(round2(raw), 0.0, 0.59);
  }

  const effectiveMedium = mediumCount + (isHard ? 0 : highCount);
  if (effectiveMedium > 0) {
    const raw = 0.74 - 0.08 * (effectiveMedium - 1) - 0.02 * lowCount;
    return clamp(round2(raw), 0.35, 0.74);
  }

  return Math.max(0.75, round2(1.0 - 0.05 * lowCount));
}
```

Правила расчёта по диапазонам:
- `0` находок — строго `1.0`.
- Только `low` — `[0.75, 0.95]` (`1.0 - 0.05 * lowCount`, пол `0.75`), всегда `pass` при пороге `VERDICT_WARN_BELOW = 0.7`.
- Есть `medium` без `high` — `[0.35, 0.74]` (старт `0.74`, `-0.08` за каждый дополнительный `medium`, `-0.02` за `low`), пол `0.35` не даёт warn-only чекерам провалиться в `fail < 0.3`. Для не-hard чекеров случайный `high` от модели суммируется с `mediumCount`, сохраняя пол `0.35`.
- Есть `high` у `HARD_CHECKERS` (`groundedness`, `compliance`) — `[0.00, 0.59]` (старт `0.55`, `-0.15` за дополнительный `high`, `-0.05` за `medium`, `-0.01` за `low`).

В промптах `Validation_SubAgents_Base_Prompt.md` (v4), пяти специфичных промптах чекеров и в пяти билдерах `prompt.ts` удалены секции `Score` и поле `score` из JSON-примеров. Дополнительно `Validation_Structure_Prompt.md` (v2) сокращён с 842 до 632 строк за счёт сжатия методологического раздела §2, удаления §10 `Score` и дублирующихся запретов на редактуру при полном сохранении маркеров С01–С08, 15 композиционных исключений и теста разумного прочтения.

### Локальный вердикт на бэкенде и в UI

В `verdict.ts` добавлена функция `computeCheckerVerdict(check)`:

```ts
// src/features/validation/Validation/steps/checkers/verdict.ts
export function computeCheckerVerdict(check: CheckerEntry): ValidationVerdict | null {
  return computeVerdict([check]);
}
```

Контракт `GET /api/validation` и формат `CheckerEntry` в БД не менялись. На клиенте в `ValidationChecksBlock.tsx` добавлен `computeSingleCheckerVerdict(check)` по тем же порогам (`0.3` / `0.7`) и `HARD_CHECKERS`:

```tsx
// src/features/pipeline-run/ui/blocks/ValidationChecksBlock.tsx
const HARD_CHECKERS = new Set(["groundedness", "compliance"]);
const VERDICT_FAIL_BELOW = 0.3;
const VERDICT_WARN_BELOW = 0.7;

export function computeSingleCheckerVerdict(check: CheckerConclusionView): ValidationVerdict | null {
  if (check.score == null) return null;
  if (check.score < VERDICT_FAIL_BELOW) return "fail";
  if (HARD_CHECKERS.has(check.checkerId) && check.issues?.some((i) => i.severity === "high")) return "fail";
  if (check.score < VERDICT_WARN_BELOW) return "warn";
  if (check.issues?.some((i) => i.severity === "medium")) return "warn";
  return "pass";
}
```

`CheckerCard` и `CheckerDetails` используют `computeSingleCheckerVerdict(check)` локально, `SubStepRow` в `ValidationSubSteps.tsx` также показывает локальный бейдж вердикта рядом со `score`, а общий `data.verdict` отображается только в шапке `ValidationBlock.tsx`.

### x2-ансамбль внутри `runChecker`

В `src/config/model-registry.ts` добавлен общий кейс `validation_ensemble_b`:
- `primary`: `GLM` (`z-ai/glm-5.3-flash`, провайдеры `wafer/us`, `relace/fp4`);
- `fallback`: `INKLING` (`thinkingmachines/inkling-2-small`, провайдеры `primeintellect/flex`, `primeintellect/fp4`);
- `fallback2`: `DEEPSEEK` (`deepseek/deepseek-v4.1-flash-1017`, провайдеры `sail-research`, `cohere`).

Режим управляется флагом `CHECKER_ENSEMBLE_ENABLED` в `validation.config.ts` (`process.env.CHECKER_ENSEMBLE_ENABLED !== "false"`, по умолчанию `true`) и опциональным полем `ensembleEnabled` в `CheckerDeps` / `ValidationDeps`.

```ts
// src/features/validation/Validation/steps/checkers/run-checker.ts
  const chatB = deps.chatB ?? chat;

  const [resA, resB] = await Promise.all([
    runSingleAttemptCycle({
      label: `${input.checkerId}/A`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat,
      extract,
    }),
    runSingleAttemptCycle({
      label: `${input.checkerId}/B`,
      system,
      buildMessages: input.buildMessages,
      text: input.text,
      claimIds: input.claimIds,
      quoteIndex,
      chat: chatB,
      extract,
    }),
  ]);

  const mergedIssues = [...resA.issues, ...resB.issues];

  return {
    conclusion: {
      score: computeCheckerScore(input.checkerId, mergedIssues),
      issues: mergedIssues,
    },
    model: `${resA.model || "—"} + ${resB.model || "—"}`,
    cost: resA.cost + resB.cost,
    promptVersion: specific.version,
    basePromptVersion: base.version,
    attempts: resA.attempts + resB.attempts,
    droppedQuotes: resA.droppedQuotes + resB.droppedQuotes,
  };
```

От первоначального варианта плана (с отдельным внутренним LLM-агентом `Summary` и промптом `Validation_Checker_Summary_Prompt`) отказались: оба прогона сводятся простым сложением массивов `[...resA.issues, ...resB.issues]` кодом, без лишних LLM-вызовов. Дедупликация и сведение оставлены для будущего синтезатора.

### Параллельный запуск 5 чекеров с `AbortController`

В `runValidation` (`src/features/validation/Validation/index.ts`) после завершения аналитика создаётся общий `groupCtrl = new AbortController()`. Все пять чекеров запускаются одновременно через `Promise.all`:

- Внутри `withStepDeadline` сигнал каждого чекера объединяется с групповым сигналом: `AbortSignal.any([ctrl.signal, groupSignal])`.
- Каждый вызов LLM оборачивается через `makeTrackedChat(modelCase, maxTokens, sig)`, сразу прибавляющий `r.cost` к `checkerCost`.
- При старте `Promise.all` все 5 подэтапов переводятся в `active` (`writeProgress` + SSE `validation_step` со статусом `started`), а по завершении каждого — независимо в `done` или `error`.
- Результаты собираются кортежем `[grounded, compliant, voiceTone, aiTells, structured]`, гарантируя фиксированный порядок записей в `ValidationRun.checks`.

## 5. Потоки данных

```
runValidation(input, deps)
    ↓
analyzeText(...) → TextPassport
    ↓
Promise.all по 5 чекерам (sig = AbortSignal.any([stepCtrl.signal, groupCtrl.signal]))
    ├── groundedness ─┐
    ├── compliance   ─┤  для каждого чекера:
    ├── voice_tone   ─┼→ runChecker(input, chatA, { chatB })
    ├── ai_tells     ─┤      ├── Promise.all([Слот A, Слот B]) → resA, resB
    └── structure    ─┘      ├── validateCheckerAnswer(rawA), validateCheckerAnswer(rawB)
                             ├── mergedIssues = [...resA.issues, ...resB.issues]
                             └── computeCheckerScore(checkerId, mergedIssues) → CheckerResult
    ↓
checks = [grounded, compliant, voiceTone, aiTells, structured]
    ↓
computeVerdict(checks) → общий verdict этапа
    ↓
persistValidationRun({ ..., checks, verdict, progress }) → БД ValidationRun
    ↓
recordCost("validation", cost) + SSE validated
```

На фронтенде `ValidationBlock` рендерит общий `data.verdict` в шапке блока, а `ValidationChecksBlock` / `ValidationSubSteps` для каждой карточки и подэтапа вычисляют локальный вердикт через `computeSingleCheckerVerdict(check)`.

## 6. Граничные случаи и обработка ошибок

- **Падение одного из двух прогонов ансамбля (`Слот A` или `Слот B`):** если `runSingleAttemptCycle` исчерпал `RETRY_DEFAULTS.validateAttempts` (3 попытки) или упал транспортно, исключение пробрасывается из `Promise.all` наружу из `runChecker`. Одиночный чекер не маскирует частичный отказ.
- **Падение любого из 5 чекеров в `runValidation`:** в `catch` обёртки `runChecker` немедленно вызывается `groupCtrl.abort()`. Остальные 4 чекера отменяются по `AbortSignal`, не расходуя время и токены; стоимость всех уже завершившихся LLM-вызовов сохраняется в `checkerCost` и записывается через `recordCost("validation", failedCost)`.
- **Превышение дедлайна конкретного чекера:** `withStepDeadline` проверяет `ctrl.signal.aborted` (собственный таймер шага) и бросает ошибку с названием чекера и длительностью дедлайна, отличая собственный таймаут от групповой отмены через `groupSignal`.
- **Отброс всех цитат (`droppedQuotes`):** если все находки в ответе модели оказались с невалидными цитатами или несуществующим `claimId`, `validateCheckerAnswer` возвращает `issues: []`, и `computeCheckerScore` выставляет `1.0`.
- **Выключение ансамбля (`CHECKER_ENSEMBLE_ENABLED=false`):** `runChecker` выполняет один прогон на `chat` (`Слот A`), затем также считает `score` через `computeCheckerScore`.
