---

**Дата:** 09.12.2026
**Теги:** #refactoring #shared #retry #pipeline

---

# Единый дефолт ретрая и ускорение пайплайна

## 1. Контекст и цель

Retry-параметры (`attempts`, `backoffMs`, число validate-попыток) были размазаны по фичам: у каждого шага свои локальные константы, у rerank — литерал прямо в коде, у embed — 5 попыток, у judge генерации — 2. Общий дефолт в `shared/lib/net/with-retry.ts` существовал, но был мёртвым экспортом: его никто не импортировал, все задавали значения вручную.

Таймауты запросов задавались существующими дедлайнами прогонов и шагов через `AbortController`: общий дедлайн генерации, отдельные дедлайны cleaner/drafts/judge/title и корневой дедлайн eval. Эти сигналы пробрасываются в клиенты без дополнительных per-request таймаутов.

Цель: один конфиг ретрая на весь репозиторий (пайплайн + chunking-скрипты) и убрать два лишних ожидания с критического пути пайплайна.

## 2. Обзор изменений

- **Единый дефолт ретрая:** все локальные `*_BACKOFF/*_ATTEMPTS` и литералы удалены; вызовы `withRetry` падают на `RETRY_DEFAULTS` из shared.
- **Validate-циклы на общем дефолте:** cleaner/judge/title/eval/chunking читают `RETRY_DEFAULTS.validateAttempts`.
- **Отмена по дедлайнам:** генерация и eval создают корневые `AbortController`; каждый шаг генерации получает дочерний сигнал со своим дедлайном. HTTP-клиенты используют этот сигнал напрямую, без отдельного таймаута на запрос.
- **Retrieval:** `recallCore` и `collectSpices` идут параллельно (`Promise.all`).
- **Eval параллельно со сборкой промпта:** pipeline стартует eval сразу после bundle; результат приходит в генерацию промисом, cleaner ждёт его перед первым запросом.

## 3. Архитектура

### До

```
shared/lib/net/with-retry.ts
└── withRetry + RETRY_DEFAULTS {attempts:3, backoffMs:1000}   // дефолт никто не импортирует

каждый клиент/шаг — своё:
├── BodyGeneration/lib/llm.ts        RETRY_BACKOFF_MS=1000, DEFAULT_RETRY_ATTEMPTS=3
├── retrieval/steps/rerank/rerank.ts {attempts:3, backoffMs:800}  // литерал в коде шага
├── retrieval/eval/config.ts         JUDGE_ATTEMPTS=3, JUDGE_BACKOFF_MS=1000, JUDGE_VALIDATE_ATTEMPTS=3
├── Generation/config                JUDGE_RETRY_ATTEMPTS=2, JUDGE_MAX_ATTEMPTS=3, CLEANER_MAX_ATTEMPTS=3
├── title/config                     TITLE_MAX_ATTEMPTS=3
├── chunking/lib/llm/config.ts       LLM_ATTEMPTS=3, LLM_BACKOFF_MS=1000, VALIDATE_ATTEMPTS=3
├── chunking/*/load.ts ×6            {attempts:3}
└── chunking/embed.ts                {attempts:5, backoffMs:1000}
```

### После

```
shared/lib/net/with-retry.ts
└── RETRY_DEFAULTS {attempts:3, backoffMs:1000, validateAttempts:3}
    withRetry(fn, options?)          // без options — дефолт выше

AbortController генерации/eval
├── корневой сигнал → HTTP-клиенты напрямую
└── дочерний сигнал шага → HTTP-клиенты напрямую

все клиенты/шаги
└── withRetry(...) без attempts/backoffMs; validate-циклы → RETRY_DEFAULTS.validateAttempts
```

|Компонент|Ответственность|Вход → выход|
|---|---|---|
|`RETRY_DEFAULTS`|Единые попытки/пауза/валидация|— → константы|
|`withRetry`|Повтор при retryable-ошибках на дефолте|fn + options? → T|
|`AbortController` прогона/шага|Отмена по дедлайну генерации или eval|таймер → AbortSignal в fetch|

## 4. Разбор изменений

### Часть 1. Единый дефолт ретрая

#### Было

Общий `RETRY_DEFAULTS` в shared существовал, но не использовался снаружи: каждый вызывающий задавал свои значения — константами в конфигах фич, литералом в rerank (`{attempts:3, backoffMs:800}` — единственное место с 800 мс), `{attempts:5}` в embed, `{attempts:3}` в шести `load.ts` chunking. Значения расходились: backoff 800/1000, попыток 2/3/5. Плюс validate-циклы (повтор при невалидном ответе) жили своими константами в четырёх файлах.

#### Стало

`RETRY_DEFAULTS` расширен (`validateAttempts`) и стал единственным источником. Все локальные константы и литералы удалены; вызывающие места вызывают `withRetry(fn)` без опций (или только с `signal`), validate-циклы читают `RETRY_DEFAULTS.validateAttempts`. DI-поле `ChatDeps.retryAttempts` сохранено как override для тестов — без него берётся дефолт.

```ts
// src/shared/lib/net/with-retry.ts
// Единый дефолт ретрая: attempts/backoffMs — попытки, validateAttempts — повторы
// при невалидном ответе.
export const RETRY_DEFAULTS = {
  attempts: 3,
  backoffMs: 1000,
  validateAttempts: 3,
} as const;
```

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
// Ключевой фрагмент: validate-цикл читает общий дефолт, своей константы нет.
for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) { /* ... */ }
```

**Ключевые функции:**

- `withRetry(fn, options?)` — повтор на дефолте shared; `attempts/backoffMs` можно переопределить опциями (тесты).
- `chatWithFallback(messages, deps)` — primary → fallback → fallback2, каждая модель через `withRetry({attempts, signal})`; `attempts` — из `deps.retryAttempts ?? RETRY_DEFAULTS.attempts`.

**Граничные сценарии:**

- Judge генерации раньше имел `JUDGE_RETRY_ATTEMPTS=2` («не выедают дедлайн»). Исключение убрано — теперь общий дефолт 3; самый тяжёлый шаг ограничен дедлайном шага, а не числом ретраев.
- Комментарий в eval/chunking-конфигах утверждал «fallback — без ретраев», а по коду fallback ретраился так же. Комментарии приведены к коду (константы удалены).

**Поведение:** значения попыток/backoff на счастливом пути не изменились (было 3/1000 почти везде); изменились исключения — rerank 800→1000, embed 5→3, judge 2→3.


### Часть 2. Отмена по дедлайнам без отдельного таймаута запроса

#### Было и стало

Отмена уже была устроена через `AbortController`: `runGeneration` создаёт корневой контроллер на весь прогон, `withStepDeadline` — дочерний на шаг, а `judgeBundle` — корневой на eval с дедлайном 5 минут. Эти сигналы пробрасываются в `chatWithFallback`/`evalChatJSONWithFallback` и далее в `fetch`.

Отдельного per-request таймаута нет: HTTP-клиенты получают исходный сигнал без обёрток. Поэтому один запрос может идти всё существенное время шага (cleaner/drafts/judge — до 10 минут, title — до 5 минут), а прерывается только при срабатывании дедлайна шага или всего прогона.

```ts
// src/features/generation/Generation/index.ts
// Ключевой фрагмент: дочерний AbortController шага поверх корневого сигнала прогона.
const ctrl = new AbortController();
rootSignal.addEventListener("abort", onRootAbort, { once: true });
const timer = setTimeout(() => ctrl.abort(), ms);
return await fn(ctrl.signal);
```

```ts
// src/features/generation/BodyGeneration/lib/openrouter.ts
// Ключевой фрагмент: сигнал пролегает в fetch напрямую.
signal: opts.signal,
```

**Ключевые функции:**

- `withStepDeadline(name, ms, rootSignal, fn)` — дочерний сигнал шага; при срабатывании таймера шага, но не корневого сигнала, подменяет AbortError на понятную ошибку дедлайна.
- `runGeneration` — корневой `AbortController` на `GEN_RUN_TIMEOUT_MS`; на каждый шаг передаёт в чат-фабрики сигнал шага.

**Граничные сценарии:**

- Превышен дедлайн шага: текущий HTTP-запрос прерывается, `withRetry` не повторяет AbortError (`isRetryableError` → false), шаг падает с ошибкой дедлайна.
- Превышен корневой дедлайн: прерываются все дочерние сигналы.
- Клиенты без внешнего сигнала (CLI-генерация тела, chunking-скрипты, rerank, embeddings) не имеют локального таймаута и полагаются на завершение самого запроса/процесса.

**Поведение:** длительность легитимных долгих запросов больше не ограничивается отдельной константой на запрос; ограничение задают дедлайны шага и всего прогона.


### Часть 3. Ускорение пайплайна: retrieval и eval

#### Было

1. `recallCore` и `collectSpices` в retrieval шли последовательно, хотя оба зависят только от профиля якоря.
2. Eval выполнялся строго между bundle и генерацией: сборка промпта (G1) ждала завершения eval, хотя результат eval нужен только cleaner-подсказке (G2).

#### Стало

1. CORE и SPICES recall — `Promise.all` (латентность = max, а не сумма).
2. Pipeline стартует eval сразу после bundle и не ждёт: результат уходит в генерацию промисом `evalResultPromise`; cleaner резолвит его перед первым запросом (`formatEvalContext` — без изменений). Событие eval, цена и статус `evaluated` пишутся по завершении eval внутри того же промиса; после генерации pipeline дожидается eval (`await evalPromise`).

```ts
// src/features/pipeline/index.ts
// Ключевой фрагмент: eval параллельно со сборкой; событие/цена — по завершении.
const evalPromise = (async () => {
  const evaluation = await runEval(bundle, bundle.trace ?? null, runId);
  if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
  emit({ type: "eval", runId, /* ... */ });
  await updateRun(runId, { status: "evaluated" });
  return evaluation;
})();
const evalResultPromise = evalPromise.then((evaluation) =>
  evaluation ? { metrics: evaluation.metrics ?? null, reasoning: evaluation.reasoning ?? null } : null,
);
evalResultPromise.catch(() => undefined); // не висит unhandled, если генерация упадёт раньше
// ... makeGeneration({ ..., evalResultPromise })
await evalPromise;
```

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
const evalResult = await deps.evalResult; // eval может ещё идти (параллельно со сборкой)
const evalContext = formatEvalContext(evalResult);
```

**Ключевые функции:**

- `runPipeline` — оркестратор: eval стартует после bundle, генерация получает `evalResultPromise`, в конце — `await evalPromise`.
- `cleanPrompt` — ждёт `deps.evalResult` (значение или промис) перед первым запросом.

**Граничные сценарии:**

- Генерация падает раньше, чем cleaner дошёл до eval: `evalResultPromise.catch(() => undefined)` глушит unhandled-rejection; ошибку eval увидит финальный `await evalPromise` в catch пайплайна.
- Eval упал: `evalRetrieve` не бросает (отчёт с error), поэтому промис резолвится в null/частичный контекст — cleaner работает без подсказки, как и раньше при `ok=false`.


## 5. Потоки данных и управления

### До рефакторинга

```text
pick → retrieve(profile → recallCore → collectSpices → dedup → ... → rerank) → eval (ждёт) → G1 assemble → G2 cleaner → G3 → judge → title
                                                                                                   ↑
                                                              каждый запрос прерывается только дедлайном шага (10 мин) или всего прогона
```

### После рефакторинга

```text
pick → retrieve(profile → Promise.all(recallCore, collectSpices) → dedup → ... → rerank) → bundle
                                                                                              ├─→ eval (параллельно) → событие/цена/status по завершении
                                                                                              └─→ G1 assemble → G2 cleaner (ждёт evalResultPromise) → G3 → judge → title
каждый HTTP-запрос: сигнал шага/прогона напрямую в fetch → AbortError только по дедлайну
```

**Ключевые стыки:** `RETRY_DEFAULTS` (shared) — настройка ретрая; `AbortSignal` корневого и шагового контроллеров — отмена по дедлайнам; `evalResultPromise` — контракт pipeline→generation; `deps.evalResult` (значение|промис) — контракт generation→cleaner.

## 6. Технические результаты

- Одна точка настройки ретрая: менять попытки/backoff — только в `shared/lib/net/with-retry.ts`; локальных retry-значений в фичах и скриптах не осталось.
- Отдельного таймаута на один HTTP-запрос нет: долгие легитимные запросы ограничены только дедлайнами шага и всего прогона через существующие `AbortController`.
- Retrieval быстрее на время меньшего из двух recall; сборка промпта больше не ждёт eval (выигрыш ~ время сборки).
- Контракты без изменений: события SSE, `PipelineRun.costs`, формат cleaner-промпта (eval-подсказка сохранена), отчёт eval всегда пишется.
- Цена прогона: частичная цена при сбое шага пишется из накопленных `partialCosts` (переменной «активный шаг» в памяти больше нет — `recordCostOnce` идемпотентен, статус шага в БД относится к посту, а не к учёту цены).

**Поведение:** содержимое cleaner-промпта и отчёт/цена eval — без изменений; изменился только порядок: сборка промпта больше не ждёт eval, событие eval может прийти во время генерации (фронт уже обрабатывает события в любом порядке по runId).
