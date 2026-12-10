---

**Дата:** 09.12.2026
**Теги:** #refactoring #shared #retry #pipeline

---

# Единый дефолт ретрая и ускорение пайплайна

## 1. Контекст и цель

Retry-параметры (`attempts`, `backoffMs`, число validate-попыток) были размазаны по фичам: у каждого шага свои локальные константы, у rerank — литерал прямо в коде, у embed — 5 попыток, у judge генерации — 2. Общий дефолт в `shared/lib/net/with-retry.ts` существовал, но был мёртвым экспортом: его никто не импортировал, все задавали значения вручную.

Таймауты запросов задавались существующими дедлайнами прогонов и шагов через `AbortController`: общий дедлайн генерации, отдельные дедлайны cleaner/drafts/judge/title и корневой дедлайн eval. Эти сигналы пробрасываются в клиенты без дополнительных per-request таймаутов.

Цель: один конфиг ретрая на весь репозиторий (пайплайн + chunking-скрипты) и убрать лишнее ожидание с критического пути пайплайна.

## 2. Обзор изменений

- **Единый дефолт ретрая:** все локальные `*_BACKOFF/*_ATTEMPTS` и литералы удалены; вызовы `withRetry` падают на `RETRY_DEFAULTS` из shared.
- **Validate-циклы на общем дефолте:** cleaner/judge/title/eval/chunking читают `RETRY_DEFAULTS.validateAttempts`.
- **Отмена по дедлайнам:** генерация и eval создают корневые `AbortController`; каждый шаг генерации получает дочерний сигнал со своим дедлайном. HTTP-клиенты используют этот сигнал напрямую, без отдельного таймаута на запрос.
- **Retrieval:** `recallCore` и `collectSpices` идут параллельно (`Promise.all`).
- **Строгий порядок шагов в пайплайне:** pipeline выполняет eval последовательно и дожидается его (событие/цена/статус `evaluated`) до старта генерации. Проброса результата eval в генерацию нет: G1 собирает промпт, G2 cleaner сразу идёт в LLM — ничего не ждёт посреди шага. (Ранее eval запускался параллельным промисом, который cleaner резолвил перед первым запросом; этот «проброс» убран — поток снова строго пошаговый, как было до рефакторинга.)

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


### Часть 3. Ускорение retrieval и строгий порядок шагов eval → generation

#### Было

1. `recallCore` и `collectSpices` в retrieval шли последовательно, хотя оба зависят только от профиля якоря.
2. Eval выполнялся параллельно со сборкой промпта: pipeline запускал его неотложным промисом сразу после bundle, результат уходил в генерацию, и cleaner ждал его перед первым запросом (`await deps.evalResult` → `formatEvalContext`). Поскольку per-request таймаута у eval-запросов нет, зависший eval-judge блокировал cleaner внутри шага: исходящих запросов в OpenRouter не было, а шаг выглядел «выполняется» до дедлайна шага.

#### Стало

1. CORE и SPICES recall — `Promise.all` (латентность = max, а не сумма).
2. Pipeline идёт строго по шагам: eval выполняется и дожидается (`await`) до старта генерации — событие eval, цена и статус `evaluated` пишутся до вызова `runGeneration`. Проброса результата eval в generation нет (поля `evalResult`/`evalResultPromise` удалены из контрактов), cleaner больше ничего не ждёт посреди шага: загрузил `promptDraft` + микропромпт из БД и сразу пошёл в `chat()`.

```ts
// src/features/pipeline/index.ts
// Ключевой фрагмент: eval — последовательный шаг до генерации.
lastStep = "eval";
const evaluation = await runEval(bundle, bundle.trace ?? null, runId);
if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
emit({ type: "eval", runId, /* ... */ });
await updateRun(runId, { status: "evaluated" });

// ... makeGeneration({ pipelineRunId, pillar, anchorId, topic, format, description, bundle, trace })
```

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
// Ключевой фрагмент: cleaner стартует сразу с LLM-вызова, eval не ждёт и не вставляет в промпт.
const [assembled, micro] = await Promise.all([loadDraft(generatedPostId), loadMicro()]);
```

**Ключевые функции:**

- `runPipeline` — оркестратор: `pick → retrieve → saveBundle → eval (await) → runGeneration`; каждый шаг завершается до начала следующего.
- `cleanPrompt` — шаг G2 без внешних ожиданий: вход из БД (`promptDraft` + микропромпт), дальше цикл попыток `chat()` → `parseDiffBlocks` → `applyDiffBlocks` → `checkGuard`.

**Граничные сценарии:**

- Eval упал: `evalRetrieve` не бросает (отчёт с error, метрики `null`) — пайплайн идёт дальше в генерацию; cleaner работает без eval-подсказки, как и раньше при `ok=false`.
- Eval занимает свой дедлайн (5 мин): генерация просто стартует позже, но точка ожидания видна — шаг eval в UI ещё `active`, а cleaner в этот момент даже не начинался.


## 5. Потоки данных и управления

### До рефакторинга

```text
pick → retrieve(profile → recallCore → collectSpices → dedup → ... → rerank) → eval (ждёт) → G1 assemble → G2 cleaner → G3 → judge → title
                                                                                                   ↑
                                                              каждый запрос прерывается только дедлайном шага (10 мин) или всего прогона
```

### После рефакторинга

```text
pick → retrieve(profile → Promise.all(recallCore, collectSpices) → dedup → ... → rerank) → bundle → eval (await)
                                                                                              → G1 assemble → G2 cleaner → G3 → judge → title
каждый HTTP-запрос: сигнал шага/прогона напрямую в fetch → AbortError только по дедлайну
```

**Ключевые стыки:** `RETRY_DEFAULTS` (shared) — настройка ретрая; `AbortSignal` корневого и шагового контроллеров — отмена по дедлайнам; pipeline→generation — только `RunGenerationInput` без eval (проброс результата eval удалён, cleaner контракта с eval не имеет).

## 6. Технические результаты

- Одна точка настройки ретрая: менять попытки/backoff — только в `shared/lib/net/with-retry.ts`; локальных retry-значений в фичах и скриптах не осталось.
- Отдельного таймаута на один HTTP-запрос нет: долгие легитимные запросы ограничены только дедлайнами шага и всего прогона через существующие `AbortController`.
- Retrieval быстрее на время меньшего из двух recall.
- Контракты без изменений: события SSE, `PipelineRun.costs`, отчёт eval всегда пишется. Формат cleaner-промпта изменился: eval-подсказка (метрики retrieval-judge) удалена вместе с пробросом — cleaner получает только микропромпт + assembled.
- Цена прогона: частичная цена при сбое шага пишется из накопленных `partialCosts` (переменной «активный шаг» в памяти больше нет — `recordCostOnce` идемпотентен, статус шага в БД относится к посту, а не к учёту цены).
- Порядок шагов строгий и предсказуемый: `bundle → eval → G1 → G2 → G3 → judge → title`; каждый шаг (включая eval) завершается до начала следующего, ожиданий посреди шага нет.

**Поведение:** содержимое cleaner-промпта — без eval-блока; отчёт/цена eval — без изменений. Изменился только порядок: eval больше не запускается параллельным промисом и не блокирует cleaner изнутри — точка ожидания всегда на границе шагов и видна в UI/логaх.
