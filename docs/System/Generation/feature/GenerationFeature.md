---

**Дата:** 09.12.2026
**Теги:** #features #generation #fsd #judge #cleaner

---

> **Канон по generation.** Этот файл — единый актуальный источник правды по конвейеру G1–G7.
> Собран слиянием `featureGenerationImprove.md` (база G1–G7) и
> `GenerationJudge_Cleaner_ImproveFeature.md` (дельта judge/cleaner/углов); оба оригинала —
> в `_archive/generation/`. При слиянии исправлены расхождения с кодом, найденные сверкой 09.12.2026:
> cleaner `maxTokens` **45000** (не 15000), cleaner-модель **GLM→Qwen** по реестру (не Qwen primary),
> backoff **1000 мс** (не 1500), G7 пишет **реальную модель победителя** (не `GEN.model/false`),
> защита секции 01 в cleaner **кодом не enforced** (живёт только в тексте БД-микропромпта),
> температуры слотов **0.8/0.95/1.1** везде. Таблица прогона §8.2 старой дельты (угол
> `problem-solution` на PROOF) при текущем фильтре углов по пиллару невозможна — перенесена
> в `runs/` как историческая, здесь не повторяется.
> Тексты правил в БД (`Generation_Cleaner_Prompt`, `Generation_Judge_Rules`) код читает как
> непрозрачные строки; актуальные версии сверяются в БД, не в репозитории.

## 1. Зачем

Раньше генерация поста была «одна попытка»: собрал промпт → один вызов модели → что вышло, то и пост. Качество зависело от удачи: один прогон давал живой текст, другой — «усреднённого ИИ» с водой и AI-маркерами. Не было ни выбора из нескольких вариантов, ни судейства, ни следа в БД (что чистили, какие были черновики, почему выбран победитель).

Нужно было сделать генерацию **повторяемой и предсказуемой**: три независимых черновика вместо одного + судейство по правилам + полный след в БД по шагам. Плюс почистить собранный промпт от дублей инструкций, не потеряв факты.

После прогона 11 якорей (аудит в `System/Generation/runs/audit/audit.md`) вскрылись две системные проблемы уже внутри G1–G7:

1. **Судья всегда выбирал драфт 3 (t=1.1).** Слот 3 имел мандат «начни с живого эпизода» — прямую оптимизацию под Правила 1/8 судьи; слоты 1/2 такого мандата не имели. Плюс судья **видел** `temperature` и `instruction` каждого драфта (утечка метаданных).
2. **Cleaner резал ~0.25% вместо допустимых 30%.** Конфликт формата: системный микропромпт требовал вернуть «весь очищенный промпт», а код парсит **только** SEARCH/REPLACE-блоки (Aider). Когда модель слушала микропромпт, правки молча терялись (`[]` блоков → `ok:true` без изменений).

Цель дельты: дать генерации **разные равнозначные углы**, ротировать их по seed и пиллару, сделать судью **слепым**, а cleaner — согласным по формату и проактивным. Это материал для дальнейшего обучения отбора.

## 2. Где/что уже было

Задача была **не писать новое с нуля, а переиспользовать существующее**:

- `BodyGeneration` — сборка промпта и вызов модели: `buildSections`, `assemblePrompt`, `loadPromptFiles`, `chatWithFallback`, `withRetry`.
- `title/` — готовый шаг заголовка (`generateTitle`, `loadTitleFiles`).
- `prisma` singleton (`@/db/prisma`), `PromptGenerationsFiles` — тексты правил/микропромптов (seed: `BodyGeneration/scripts/seed-prompt-files.ts`, upsert по `name`).
- `pipeline` — корень прогона `PipelineRun` + retrieve + eval.
- Пиллар/формат уже есть в assembled-промпте (секция 00, `BodyGeneration/prompt/base/sections.ts`); `pickAnchorByPillar` работает в pipeline.

Новый шаг Generation **оборачивает** эти возможности в конвейер G1→G7, ничего не дублируя.

## 3. Архитектура

### 3.1 FSD-раскладка (факт по коду)

```
src/features/generation/
├─ index.ts                         (реэкспорт BodyGeneration + title + Generation)
├─ Generation/                      ← оркестратор G1–G7 (runGeneration)
│  ├─ index.ts                      ← runGeneration(input): G1→G7, статусы, дедлайны, цены шагов
│  ├─ types/generation-flow.types.ts← FlowState, Draft, RunGenerationInput/Output, GenerationDeps
│  ├─ config/generation.config.ts   ← DRAFT_SLOTS, DRAFT_ANGLES, JUDGE_BASE_PROMPT, CLEANER_*/JUDGE_* константы, таймауты
│  └─ steps/
│     ├─ assemble/index.ts          ← G1: loadPromptFiles → buildSections → assemblePrompt
│     ├─ cleaner/ index.ts, input.ts, prompt.ts, diff.ts, applicator.ts, guard.ts, types.ts ← G2 diff-агент
│     ├─ multi/   index.ts, types.ts ← G3: 3 параллельных драфта (слот = только t+метка, инструкция — из пула углов)
│     └─ judge/   index.ts, step.ts, draft-judge.ts, types.ts ← G4 (DraftJudge) + G5 (2 парных шага)
├─ title/                           ← соседний подмодуль (НЕ steps/title): G6 вызывает ../title; парсер — title/titleParser/
├─ lib/persist-prompts.ts, prompt-file-usage.ts
└─ BodyGeneration/                  (фундамент + legacy single-shot CLI без записи в БД)
```

### 3.2 Ответственность модулей

| Модуль | Принимает | Отдаёт | Пишет в БД |
|---|---|---|---|
| `assembleStep` | `GenerationInput` (бандл) | `string` (промпт XML 00..09) | нет |
| `cleanPrompt` | `generatedPostId`, `chat` (+ опц. eval-контекст) | `{text, ok, blocks, percent, version, maxTokens}` | читает `promptDraft` |
| `generateDrafts` | `cleanPrompt`, `chatTemp`, `pillar`, `seed` | `Draft[]` (3, с `angleId/pillars/model/fallback`) | нет |
| `judgeDrafts` | `generatedPostId`, `drafts`, `chat` | `{ winner, steps }` | `DraftJudge` + `DraftJudgeStep` |
| `runJudgeStep` | `stepNumber`, `JudgeStepInput`, `chat` | `JudgeStepRecord` | нет |
| `createGeneratedPost` | meta + `promptDraft` | `id` | `GeneratedPost` (status=assembled) |
| `persistPrompts` | `id`, `patch {prompt?, status?}` | `void` | `prompt`/`status` |
| `saveGenerationResult` | `id`, result | `void` | финал + status=done |

### 3.3 Машина статусов

`GeneratedPost.status` — линейный автомат, обновляется оркестратором после каждого шага:

```
pending ──(G1 create)──▶ assembled ──(G2)──▶ cleaned ──(G3)──▶ drafted
   ──(G4/G5)──▶ judged ──(G6)──▶ titled ──(G7)──▶ done
   любой шаг ──(ошибка)──▶ failed
```

`pending` — только DB-default (оркестратор его не пишет); `failed` — в `catch`. Создание поста и G1 идут **до** try: падение assemble не оставляет строки `GeneratedPost` (pipeline помечает `PipelineRun` failed).

### 3.4 DI и тестируемость

Каждый шаг принимает `deps` — функции подменяются в тестах (без БД/сети); injected `chat` упрощает вызовы (судья/title теряют свои настройки json/токенов при инжекте — прод-путь pipeline инжектит `undefined`, применяются дефолты). Контракты — `types/generation-flow.types.ts`; точные сигнатуры брать там, они менялись чаще всего.

### 3.5 Надёжность вызовов модели

Все вызовы — через `chatWithFallback` (`BodyGeneration/lib/llm.ts`) поверх провайдерной лесенки и `withRetry`:

- По провайдерам модели (15.12.2026): `runProviderFallback` (`src/shared/lib/net/provider-fallback.ts`) пробует слаги из `provider.order` по одному запросу на провайдера. Пустой ответ или (при `response_format: json_object`) невалидный JSON ведёт к следующему провайдеру той же модели; `withRetry` (default 3 попытки, **backoff 1000 мс**) внутри провайдера — только на retryable HTTP/сетевых ошибках.
- По моделям: все провайдеры primary исчерпаны → fallback-модель **с контекстом ошибок** в след. user-сообщении (ошибка обрезается до 300 симв., вход не мутируется), затем опц. `fallback2` (у каждой — своя провайдерная лесенка).
- Модели/провайдеры — `src/config/model-registry.ts` по «случаям»: `generation` DeepSeek 1214 (`relace/prime`)→DeepSeek 1017→GLM, `cleaner` DeepSeek 1214 (`relace/prime`)→GLM, `title` та же цепочка, что `generation` (⚠️ G6 сейчас ходит через случай `generation` — спеки идентичны, но при правке реестра это молча разойдётся).
- Ошибку невалидного ответа не скипаем — текст ошибки идёт в следующий промпт того же шага (паттерн title/judge).
- Дедлайны шагов: root 20 мин (env), cleaner/drafts/judge по 10 мин, title 5 мин (`withStepDeadline`).

## 4. Реализация

### 4.1 БД (схема)

Цепочка: `PipelineRun` → `GeneratedPost` (`promptDraft`, `prompt`, `status`) → `DraftJudge` (`drafts`, `winnerLabel`, `promptFileVersion`) → `DraftJudgeStep`. Миграции: `20261205170000_add_generation_v2`, `20261205210000_add_generated_post_status`. Полная схема — `prisma/schema.prisma`, здесь не дублируем.

### 4.2 Оркестратор (главный поток)

`runGeneration(input, deps)` (`Generation/index.ts`) — прокидывает `FlowState` G1→G7:

- Собирает chat-варианты: `chat` (judge, case generation, json-режим, `JUDGE_MAX_TOKENS=12000`, retry 2), `chatCleaner` (case `cleaner`, `CLEANER_MAX_TOKENS=45000`), `chatTemp` (по слотам температур).
- G1 вне try → create поста (`status=assembled`, title/body — пустые заглушки).
- В try: G2 cleaner → G3 multi (`pillar`, seed=`generatedPostId`) → G4/G5 judge → G6 title → G7 persist.
- **G7 пишет реальные `model`/`fallback` победителя** (из `Draft.model/fallback`), `status=done`. При ошибке — `status=failed` + rethrow; частичная цена активного шага пишется в `PipelineRun.costs` до rethrow (см. `PipelineCostsFeature`).
- Учёт цен: tracked-обёртки суммируют `usage.cost` успешных вызовов по шагам (`cleaner/drafts/judge/title`) и пишут через `recordCost` в pipeline. ⚠️ Упавшие внутренние попытки `chatWithFallback` цену не возвращают и в итог не попадают.

### 4.3 G1 — assemble

`loadPromptFiles()` (все строки `PromptGenerationsFiles`) → `buildSections(files, input)` → `assemblePrompt(...)`. Секции 00/01/08/09 кодовые, 02–07 — статика из БД по `SECTION_SOURCES` (16 файлов). Рендер `<section id source>` XML, **без подсчёта токенов** и обрезки. Отсутствующие статические файлы молча дают пустые секции; отсутствующие cleaner/judge-промпты — throw.

### 4.4 G2 — cleaner (diff-агент, не переписывание)

- Входы из БД: `promptDraft` поста + микропромпт `Generation_Cleaner_Prompt` (`steps/cleaner/input.ts`). Сообщения: system=микропромпт, user=инструкция + опц. блок eval-метрик retrieval (noise/coherence/coverage/legibility 0–3, composite не передаётся) + assembled-промпт.
- Вывод модели — **только Aider SEARCH/REPLACE блоки**: `parseDiffBlocks` (`diff.ts`) → аппликатор exact-match, затем whitespace-flexible regex (`applicator.ts`).
- Guard (`guard.ts`): потеря длины >30% или цифр >12% → fail. **Защиты секции 01 в коде нет** (снята; тест `__tests__/cleaner.test.ts` это фиксирует) — единственная защита фактов — текст микропромпта в БД.
- `NO_CHANGES` есть только в тексте инструкции; парсер её не выделяет: проза/полный реврайт парсятся в `[]` → текст без изменений → guard ok (тихий no-clean).
- Цикл: `CLEANER_MAX_ATTEMPTS=3`; исключения LLM считаются проваленной попыткой (не краш) и идут в rollback. Итог: `{text, ok, blocks, percent, version, maxTokens}`; при исчерпании — `{text: assembled, ok:false}`, оркестратор пишет только `status=cleaned` (`prompt=null`), G3 берёт assembled.
- Микропромпт в БД: формат SEARCH/REPLACE + «чисти смело» (дубли/вода/AI-мусор) — текст БД, в репозитории лежит источник `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md` (сидится `seed-prompt-files.ts`).

### 4.5 G3 — multi ×3 (слоты = температура, инструкция = угол)

- Слоты — только температура+метка: **0.8 / 0.95 / 1.1** (`DRAFT_SLOTS`). Инструкция драфта приходит из пула углов (см. §8).
- `pickAngles(pillar, seed, 3)` (`steps/multi/index.ts`): **сначала фильтр пула по пиллару run** (ровно 3 угла на пиллар), затем mulberry32-шафл Fisher–Yates по seed=`generatedPostId`. Три параллельных вызова (`Promise.all`), независимые, без истории.
- `Draft{label, text, temperature, instruction, angleId, pillars, model, fallback}` — метаданные остаются для аудита (`DraftJudge.drafts` JSON), но судье не показываются.

### 4.6 G4/G5 — judge (слепой турнир)

- Правила: `Generation_Judge_Rules` из БД **целиком**, без парсинга секций (`loadRules`); версия файла пишется в `DraftJudge.promptFileVersion`. `preferences` всегда `""` — слот самообучения не реализован.
- Турнир: случайный шафл → шаг 1 случайная пара; шаг 2 = победитель шага 1 (**всегда слева**) vs оставшийся. Каждый шаг персистится (`DraftJudgeStep`).
- **Слепота**: user видит только `rules` + `<draft label="N">text</draft>`. Ни температуры, ни угла, ни модели. Системный `JUDGE_BASE_PROMPT`: всегда выбирать победителя, факты/заголовок/уместность промпту не проверять.
- Надёжность вердикта (см. §9): json-режим, сбалансированный парсер, нормализация победителя, `JUDGE_MAX_ATTEMPTS=3`, ошибка — в следующий промпт; исчерпание → throw.
- Правило 7 (`Generation_Judge_Rules`, текст БД): эмодзи разведены по роли — маркер смысла/шага = плюс; эмодзи как второй CTA/давление в финале = второй CTA.

### 4.7 G6 — title

Вызывает соседний `../title` (`generateTitle`) по телу победителя: секции 00–05 (role ≤60 / тело / title-skill / title-examples / 6 статиков / output), валидация ≤60 кодпоинтов без обрезки и без fallback в тело, 3 попытки с текстом ошибки, затем **throw**. Полный контракт — `feature/TitleGenerationFeature.md`. Ранняя `TitleSpec` (fallback к первой строке, дедуп с телом) не реализована и в архиве.

### 4.8 G7 — persist и цены шагов

`saveGenerationResult`: title/body + реальные model/fallback победителя + `status=done`. Цены шагов (`eval/cleaner/drafts/judge/title`) пишет pipeline в `PipelineRun.costs` (Json) — механика и GET-чтение в `docs/System/Pipeline/feature/PipelineCostsFeature.md`.

### 4.9 Встройка в pipeline

`runPipeline` (`src/features/pipeline/index.ts`): pickAnchor → retrieve → saveBundle → eval(force) → `runGeneration` (с `recordCost`-колбэком и eval-контекстом для cleaner) → `PipelineRun=generated`. Legacy `generateBody` остался только у CLI `npm run generate` (без БД).

## 5. UI

Не применимо — фича серверная (конвейер генерации). Наблюдаемость — SSE-события pipeline-run (`assembled/cleaned/drafts/judged/title/done`) с версиями промпт-файлов и ценами; рендерит `src/features/pipeline-run/ui/` (см. `docs/System/frontend/feature/FrontendPipelineFeature.md`).

## 6. Поток данных

```
runPipeline(pillar, anchor)
  ↓ pickAnchor → createPipelineRun(pending)
  ↓ retrieveBundle → bundle; saveBundle + evalRetrieve(force)
runGeneration(input)                                    [цены шагов → PipelineRun.costs]
  ↓ G1 assembleStep → promptDraft; createGeneratedPost(status=assembled)
  ↓ G2 cleanPrompt(promptDraft из БД) → SEARCH/REPLACE diff → applied text (ok) | assembled (!ok)
  ↓ persistPrompts(prompt, status=cleaned)
  ↓ G3 generateDrafts(clean, pillar, seed) → 3 draft (угол по пиллару × t=0.8/0.95/1.1, параллельно)
  ↓ persistPrompts(status=drafted)
  ↓ G4/G5 judgeDrafts (слепой) → DraftJudge → step1 → step2 → winnerLabel; метаданные драфтов в JSON аудита
  ↓ persistPrompts(status=judged)
  ↓ G6 generateTitle(body=winner.text) ≤60, 3 попытки, throw при провале
  ↓ persistPrompts(status=titled)
  ↓ G7 saveGenerationResult(title, body, model=winner.model, fallback=winner.fallback, status=done)
  ↓ return { generatedPostId, title, body, model, fallback }
updatePipelineRun(generated)
```

## 7. Почему так, а не иначе

1. **Отдельный `GeneratedPost` создаётся рано (после G1)** — нужен FK для `promptDraft`/`DraftJudge`; шаги пишут статусы по ходу, у каждого есть id и след.
2. **Cleaner читает `promptDraft` из БД, а не из памяти** — assembled не собирается дважды; один источник правды — БД.
3. **Сначала формат, потом агрессивность** (cleaner): поднимать guard/токены без согласования формата бесполезно — правки терялись молча. Согласовали SEARCH/REPLACE → cleaner режет больше; guard (длина/цифры) остаётся страховкой.
4. **Ротация углов по seed, а не фикс. инструкции** — снимает самоподкрепление «слот 3 = сцена = победитель»; разные пары (угол × температура) богаче для отбора и обучения.
5. **Слепой судья** — метаданные (t/угол/модель) не текут в сравнение; отбор прозрачен (всё в БД), это база для обучения win-rate «пиллар × угол».
6. **Multi-gen без передачи прошлых драфтов** — вызовы независимы; сравниваем разные углы/температуры, а не «улучшаем предыдущий».
7. **Judge без tie** — турнир всегда даёт победителя; правила — из БД, базовый промпт — константа.
8. **DI через `deps`, константы в `config/`, типы в `types/`** — подменяемость в тестах без сети/БД.

## 8. Ротация углов: пул × пиллар × seed

Три драфта G3 получают **3 разных угла** из пула `DRAFT_ANGLES`, разложенных по слотам-температурам. Механика (`steps/multi/index.ts`):

1. `seededRandom(seed)` — mulberry32 из строки seed: одна строка → всегда одна последовательность (воспроизводимость аудита).
2. `pickAngles(pillar, seed, 3)` — **фильтр по пиллару run первым** (ровно 3 угла содержат пиллар), затем шафл по seed; первые 3 — без повторов.
3. Раскладка: `angles[0]→слот1 (0.8)`, `angles[1]→слот2 (0.95)`, `angles[2]→слот3 (1.1)`.

Пул (6 углов × 2 пиллара = по 3 угла на каждый из 4 пилларов):

| Угол | Пиллары | Ось |
|---|---|---|
| facts | PROOF / METHOD | только факты + «что это значит для вас» |
| conversational | TRUST / HUMAN | разговорный тон |
| scene | HUMAN / PROOF | живой эпизод от первого лица |
| problem-solution | METHOD / TRUST | боль → простые шаги → вывод |
| curiosity | PROOF / HUMAN | неожиданный факт (не от первого лица) |
| anti-myth | TRUST / METHOD | сломать заблуждение + нюанс/ограничение |

Наборы по пилларам: PROOF — facts/scene/curiosity; METHOD — facts/problem-solution/anti-myth; TRUST — conversational/problem-solution/anti-myth; HUMAN — scene/conversational/curiosity. Точные тексты инструкций — `Generation/config/generation.config.ts` (единственный источник; здесь не дублируем — они правятся по win-rate из `DraftJudge`).

> Исторический замер прогона `generation-path-3` (3 якоря, до фильтра по пиллару) — в `System/Generation/runs/generation-path-3.md`; его таблица углов к текущему `pickAngles` не относится.

## 9. Надёжный парсинг вердикта судьи

Судья иногда падал с «не удалось получить валидный вердикт»: markdown-фенсы, проза со скобками, пример формата — жадная регулярка `/{[\s\S]*}/` захватывала лишнее; вывод мог обрезаться по `max_tokens`. Что сделано (`steps/judge/step.ts`, `Generation/index.ts`, `BodyGeneration/lib/*`):

- **JSON-режим OpenRouter**: `response_format: {type: "json_object"}` для судьи, проброшен через `chatText`/`chatWithFallback`.
- **Сбалансированный парсер** `extractJsonObject(raw)`: снимает фенсы, считает скобки с учётом строк/экранирования — ровно один объект.
- **Нормализация winner** `resolveWinner`: точная метка / `left`/`right` / цифра внутри строки («Драфт 1», «draft 2»).
- **`JUDGE_MAX_TOKENS = 12000`**, лог сырого ответа при невалидном вердикте (`llm.text.slice(0, 500)`).

## Приложение. Модели и провайдеры

Источник правды — `src/config/model-registry.ts`; детали — `docs/models.md`. Актуально:

| Случай | Primary | Fallback | Fallback2 |
|---|---|---|---|
| `generation` (G3/G4/G6 по факту проводки) | DeepSeek V4.1 Flash 1214 (relace/prime) | DeepSeek V4.1 Flash 1017 (sail-research) | GLM 5.3 Flash (wafer/us) |
| `cleaner` (G2) | DeepSeek V4.1 Flash 1214 (relace/prime) | GLM 5.3 Flash (wafer/us) | — |
| `title` (реестр; G6 сейчас использует `generation`) | DeepSeek V4.1 Flash 1214 | DeepSeek 1017 | GLM 5.3 Flash |

У всех `provider.order` перечислен + `allow_fallbacks:false`; провайдеры перебираются по одному нашей лесенкой до перехода на следующую модель (см. §3.5 и `docs/models.md`). (Старые версии этого дока местами писали cleaner=Qwen primary и backoff 1500 — неактуально, см. шапку.)
