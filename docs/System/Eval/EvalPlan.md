# План: Retrieval Eval (оценка качества сборки бандла)

## 1. Основные файлы для изучения (контекст проекта и зоны работ)

- `src/features/retrieval/index.ts` — оркестратор `retrieveBundle`: здесь появится `trace`-флаг и (при желании) вызов eval.
- `src/features/retrieval/types/retrieval.types.ts` — контракты (`BundleResult`, `Counters`, `Composition`, `ContextChunk`); добавим тип `Trace`.
- `src/features/retrieval/config/retrieval.config.ts` — пороги/cap'ы (контекст значений для trace).
- `src/features/retrieval/run.ts` — CLI-точка, куда встраивается eval как последний шаг.
- `src/features/retrieval/steps/rerank/rerank.ts`, `steps/spices/common.ts` — как уже считается relevance/отбор (eval НЕ дублирует, только читает).
- `src/scripts/chunking/lib/llm/{with-fallback,openrouter,config,types}.ts` — паттерн `chatJSONWithFallback` (deepseek→glm), переиспользуем для judge, но с отдельным ключом.
- `src/config/env.ts` — zod-схема (добавим `OPENROUTER_API_KEY_EVALKIT`, `EVAL_KIT_ENABLED`, `RETRIEVE_TRACE`).
- `docs/System/Retrieval/flowState.md` — как набиваются скоры по стадиям (что попадёт в trace).
- `docs/System/Retrieval/runs/KNOW-0001.bundle(version retrieve 5).md` — пример бандла/composition/counters.
- `package.json` — скрипты (`retrieve`, `test:retrieval`).

## 2. Цель

После сборки бандла (только при `EVAL_KIT_ENABLED=true`) прогонять его через LLM-judge, который оценивает бандл как целое + контекст стадий по 4 шкалам, считает composite (среднее) и пишет два файла: tracker-снимок (детерминированный) и final (tracker + 5 метрик + разбор). Ничего не дублируем из воронки — только читаем её вывод.

## 3. FSD-структура нового модуля

```
src/features/retrieval/eval/
  types.ts     — все типы eval (Trace, JudgeScores, EvalResult, TrackerSnapshot, FinalReport)
  config.ts    — eval-конфиг (модели judge, promptVersion, пути, maxTokens, флаги)
  llm.ts       — eval-клиент: паттерн with-fallback, но ключ OPENROUTER_API_KEY_EVALKIT
  judge.ts     — сборка сообщений (context + компактный trace) → вызов llm → парс/валидация 4 оценок
  metrics.ts   — composite = среднее 4 шкал + хелперы
  tracker.ts   — сборка и запись tracker-снимка (только если папка доступна, иначе тихий skip)
  final.ts     — сборка и запись final-отчёта (tracker + 5 метрик + разбор)
  index.ts     — evalRetrieve(): оркестратор (tracker → judge → final), возвращает EvalResult
```

Вся типизация — только в `types.ts`; константы/пороги/пути — только в `config.ts`. Шаги не импортируют друг друга; общий вход — `index.ts`.

## 4. Задачи (флоу, без кода)

### 4.1 Env + конфиг
- В `src/config/env.ts` добавить в zod-схему: `OPENROUTER_API_KEY_EVALKIT` (optional), `EVAL_KIT_ENABLED` (coerce boolean, default `false`), `RETRIEVE_TRACE` (coerce boolean, default `false`).
- В `eval/config.ts` вынести: модели judge (из реестра `MODEL_REGISTRY`, кейс `retrieve`: primary deepseek v4.1 flash, fallback glm 5.3 flash), `JUDGE_PROMPT_VERSION`, `JUDGE_MAX_TOKENS`, корни путей `eval/tracker` и `eval/final`, формат имени файла (дата+время).
- Ссылки: `lib/llm/config.ts` (модели/лимиты из env), `env.ts`.

### 4.2 Trace-флаг в `retrieveBundle`
- Добавить в `BundleInput` опцию `trace?: boolean`, в `BundleResult` — поле `trace?: Trace`.
- При `trace=true` собирать снапшоты стадий как `{ stage, items: {id,type,score}[] }`. Стадии: `recall`, `rrf`, `depletion`, `mmr`, `rerankOut` (значения — из уже существующих массивов шагов, ничего не пересчитываем).
- Trace независим от eval: собирается по флагу `RETRIEVE_TRACE` (для будущей записи/анализа).
- Ссылки: `index.ts` (порядок шагов), `flowState.md` §2–3.

### 4.3 Eval-клиент (`eval/llm.ts`)
- `chatJSONWithFallback`-аналог: primary = deepseek v4.1 flash, fallback = glm 5.3 flash, retry+бэкофф на транспорте/JSON, `response_format: json_object`, `temperature 0`.
- Отличие от `lib/llm/openrouter.ts`: читать `process.env.OPENROUTER_API_KEY_EVALKIT` (не основной ключ).
- Ссылки: `lib/llm/{with-fallback,openrouter,types}.ts` — копируем паттерн, не логику воронки.

### 4.4 Judge (`eval/judge.ts`)
- Вход: полный `context` бандла + компактный trace (id/type/score по стадиям, без текстов чанков).
- Промпт (в `config.ts`/`judge.ts`): 4 шкалы 0–3, строгий JSON `{coherence, coverage, legibility, noise, reasoning:{...}}`:
  - coherence — бандл как единое целое вокруг якоря, без противоречий и ухода в тему;
  - coverage — полнота слоёв обвязки (ядро/фактура + best + swipe + fact + audience): собрана/дырявая;
  - legibility — понятна ли структура ролей (якорь/донор/эталон не слиплись);
  - noise — лишнее/near-dup от MMR; **выше балл = чище** (направление фиксируем в промпте, чтобы composite «больше=лучше» был единообразным).
- Валидация (zod): 4 числа 0–3 + reasoning; невалид → повтор тем же промптом (как `VALIDATE_ATTEMPTS`).
- Ссылки: `case/llm-validating/config.ts` (структура промпта, строгий JSON).

### 4.5 Метрики (`eval/metrics.ts`)
- `composite = mean(coherence, coverage, legibility, noise)` (среднее 4, без весов).
- Хелперы форматирования.

### 4.6 Tracker-запись (`eval/tracker.ts`)
- `TrackerSnapshot`: дата, anchorId, composition, counters, truncated, per-stage trace.
- Путь: `docs/System/Retrieval/eval/tracker/<anchorId>.<YYYY-MM-DD_HH-mm-ss>.md`.
- Если папка недоступна/нет прав — тихо ничего не писать (не следить за состоянием, не падать).
- Ссылки: формат run-файла `runs/KNOW-0001...md`.

### 4.7 Final-запись (`eval/final.ts`)
- `FinalReport`: tracker-снимок + 5 метрик (4 шкалы + composite) + разбор модели.
- Путь: `docs/System/Retrieval/eval/final/<anchorId>.<YYYY-MM-DD_HH-mm-ss>.md`.
- Без git/configHash (на хосте доступа нет; запись в БД — следующая итерация).

### 4.8 Оркестратор + встраивание (`eval/index.ts`, `run.ts`)
- `evalRetrieve(result, trace?)`: tracker → judge → final → `EvalResult` (5 метрик + разбор).
- В `run.ts` после `retrieveBundle`: если `config.EVAL_KIT_ENABLED` — вызвать `evalRetrieve` и вывести 5 метрик в консоль; иначе — текущее поведение (только бандл), tracker/final не пишутся.
- `trace` в `retrieveBundle` включать по `config.RETRIEVE_TRACE`.

### 4.9 Failure-mode (сбой judge)
- Порядок записи: **tracker → judge → final**. Tracker пишется первым и всегда (если eval включён и папка доступна).
- Сбой judge (обе модели/транспорт/JSON/лимит) **не роняет retrieve**: лог `[eval] judge failed: …`, final пропускается, `evalRetrieve` возвращает `EvalResult` с флагом ошибки и `scores=null`. Tracker-снимок остаётся.
- Ссылки: `lib/llm/with-fallback.ts` (2 модели ≈ 100% успех; сбой — только ключ/баланс, отслеживается вручную).

## 5. Итоговые артефакты
- `docs/System/Retrieval/eval/tracker/<id>.<datetime>.md` — counters + composition + trace.
- `docs/System/Retrieval/eval/final/<id>.<datetime>.md` — tracker + 4 оценки + composite + разбор.

## 6. Тесты (минимальные, в конце)
- `eval/metrics.test.ts` — composite = среднее 4 (чистая функция).
- `eval/judge.test.ts` — парс/валидация ответа (мок `ChatJSONFn`), невалид → повтор.
- Trace-тест: `retrieveBundle({trace:true})` отдаёт `trace` с 5 стадиями (мок шагов).
- Только эти 3, без интеграционных на реальную БД/LLM.

## 7. Конфиг/переменные (сводка)
- `EVAL_KIT_ENABLED` (default `false`) — тумблер eval-шага.
- `RETRIEVE_TRACE` (default `false`) — независимый сбор trace.
- `OPENROUTER_API_KEY_EVALKIT` — отдельный ключ judge ($0.8).
- Модели judge — из реестра `MODEL_REGISTRY` (кейс `retrieve`: deepseek v4.1 flash → glm 5.3 flash).

## 8. Принципы
- Типы — в `types.ts`, конфиги — в `config.ts`, FSD-изоляция шагов.
- Комментарии — только на неочевидных местах (trace-снапшоты, eval-ключ, тихий skip записи).
- Ничего не дублируем из воронки: eval читает `BundleResult` + `trace`.
