# План: Фронтенд визуализации PipelineRun (запуск + стриминг шагов)

> Путь: `docs/System/frontend/frontendPipeline/frontenPipeline_Plan.md`

## 0. ОБЯЗАТЕЛЬНО ПЕРЕД РАБОТОЙ — изучить основные файлы

Агенту-исполнителю **сначала** прочитать:

1. **`docs/PROJECT_MAP.md`** — КАРТА ВСЕЙ ДОКУМЕНТАЦИИ. **ОЧЕНЬ ВАЖНО:** сначала найти нужный блок по таблице, потом открывать сам файл. Не читать все 90+ документов подряд.
2. `docs/System/Pipeline/PipelineRun.md` — корень прогона и артефакты (что пишется в БД).
3. `docs/System/Generation/Generation/FeatureGeneration.md` — шаги генерации G1..G7.
4. **`docs/System/Generation/GenerationImprove/GenerationJudge_Cleaner_ImproveFeature.md`** — СВЕЖИЕ ОБНОВЛЕНИЯ (6 углов с привязкой к пиллару, слепой судья, cleaner v2 SEARCH/REPLACE + maxTokens 15000, Правило 7 эмодзи, версии промпт-файлов v2). Это главный источник «что показывать» для блоков Drafts/Judge/Cleaned/Assembled/Title.
5. `docs/System/Retrieval/Feature_RetrievalV6.md`, `docs/System/Eval/Feature_EvalKit.md` — retrieval и evalKit.
6. `docs/System/Architecture/architecture.md` — стек (Next.js 16 / React 19 / Prisma 7 / Tailwind v4 / FSD).
7. `docs/models.md` — модели/провайдеры/цены (блок стоимости).

**Точка работы агента (где менять код):**
- Бэкенд: `src/features/pipeline/`, `src/features/generation/Generation/` (`index.ts`, `config/generation.config.ts`, `steps/multi/`, `steps/judge/`, `steps/cleaner/`), `src/features/generation/title/`, `src/features/generation/BodyGeneration/lib/openrouter.ts`, новые route handlers в `src/app/api/`.
- Фронтенд: новая фича `src/features/pipeline-run/` + страница `src/app/page.tsx`.
- Схема БД (`prisma/schema.prisma`) — **НЕ трогаем** (всё новое — in-memory/JSON).

> Next.js 16 отличается от привычного. Перед кодом прочитать `node_modules/next/dist/docs/` про route handlers и стриминг ответов (см. блок в `AGENTS.md`).

---

## 1. Решения (согласовано)

- Фронт **полностью запускает** пайплайн. Данные: БД + живой стрим шагов (SSE, один POST, без поллинга).
- Клиентский **стор** копит каждый шаг сразу по завершении → блок сразу доступен для просмотра **в реальном времени**.
- **В БД ничего не пишем, схему не трогаем.** Новое (angleId/пиллары угла, diff/% cleaner, модель+файлы title, стоимость) — in-memory/JSON, фронт кладёт в стор.
- **3 драфта заголовка не показываем** — генерируется 1 заголовок. Блок title = 1 заголовок + модель + файлы(имя+версия).
- **Стоимость** — на каждом шаге (USD) + нарастающий итог. Источник `usage.cost` (free → 0).
- **Пакет: до 3 прогонов** (каждый = свой `PipelineRun`, своя карточка), мультиплекс по `runId`.
- **Список якорей**: `case`/`knowledge` из БД (`Chunk`), группы/сортировка по `pillar`. Донорные типы не берём.
- **История из БД не показываем** — только текущая сессия. `localStorage` — снапшот стора + раскрытие блоков.
- **UX:** красиво и структурированно (НЕ сырой JSON). Раскрытие **по каждому шагу отдельно**, не всё сразу. Активный шаг виден сразу; завершённый — зелёный, можно тут же раскрыть и посмотреть, что он сделал.

### 1.1. Что показываем из обновления (GenerationJudge_Cleaner_Improve)

- **Угол драфта:** id (`facts`/`scene`/`curiosity`/`conversational`/`problem-solution`/`anti-myth`) + его 2 пиллара + полный `instruction` + `t` + модель. У победителя — пометка его угла.
- **Легенда «пиллар → 3 угла»** в шапке Drafts/Judge: PROOF→facts/scene/curiosity; METHOD→facts/problem-solution/anti-myth; TRUST→conversational/problem-solution/anti-myth; HUMAN→scene/conversational/curiosity.
- **Cleaner v2:** версия (v2), maxTokens 15000, «чисти смело» (кратко), diff-блоки (что поменял) + %. **Полный промпт НЕ показываем** (анти-паттерн для больших контекстов). `ok=false` → «откат к assembled».
- **Слепой судья:** пометка «судья сравнивает только тексты (t/угол не видит)». Метаданные (t/угол) видны в карточках драфтов (для аудита).
- **Версии промпт-файлов (v2):** показываем `fileVersion` для cleaner/judge правил в соответствующих блоках (Assembled/Title/Cleaned/Judge).
- **Большие контексты:** не вываливаем — либо список файлов (Assembled/Title), либо «что поменял + метаданные» (Cleaned). Никаких JSON-дампов.

---

## 2. Требования к реализации (соблюдать строго)

- **FSD + типизация отдельно:** вся типизация — в `types.ts`, НЕ с логикой. Конфиги — в `config/`.
- **Комментарии — только важные** (по важным/непонятным моментам), не в каждом углу.
- **Код в задачах не приводим** — только флоу и ссылки на файлы/контракты.
- **Документацию не просим** (пользователь сделает после рефакторинга).
- **Тесты — минимально и в конце.**
- **БД/секреты:** существующие `prisma`/`chatWithFallback`; ключи не логируем.

---

## 3. Шаги → блоки + стоимость

Лента блоков. Активный — подсвечен + вращающийся border; завершённый — зелёный, кликабельный; ожидающий — серый. **Раскрытие по каждому шагу отдельно.** У блока — «стоимость шага: $X»; в шапке карточки — нарастающий `totalCost`. Всё структурировано (карточки/бейджи/таблицы/дифф-вьюер), не сырой JSON.

| № | Блок | Источник | Показ (структурировано) | Стоимость (норм./fallback) |
|---|---|---|---|---|
| 1 | Bundle (retrieve) | `RetrievalBundle` | context (свёрнут), `chunks` (бейджи id/type/role/score), `composition`/`counters` (таблица), `proxy`, `truncated`, `trace` (8 стадий). | rerank `cohere/rerank-5-fast` (копейки, не трекается → «—»). |
| 2 | Eval (evalKit) | `EvalRun` | «Заключение»: 4 оценки 0–3 (бейджи) + `composite` + `reasoning` по каждой + judgeModel + cost. | `EvalRun.cost`. free → **$0**; fallback DeepSeek 1017 (~$0.001). |
| 3 | Assembled (G1) | `PromptFileUsage` | Список файлов (имя+версия). Полный промпт НЕ показываем. | **$0** (без LLM). |
| 4 | Cleaned (G2 v2) | blocks+percent+version+maxTokens (стрим) | «чисти смело» (кратко), версия v2, maxTokens 15000, diff-блоки (что поменял, +/-) + %. `ok=false`→«откат». Полный промпт НЕ показываем. | free → **$0**; fallback Qwen4 Flex ($0.03/$0.18, cache $0.0015). |
| 5 | Drafts (G3 ×3) | `DraftJudge.drafts` (стрим) + legend | 3 карточки: angleId + 2 пиллара + instruction + t + модель/fallback. Легенда «пиллар→3 угла». | 3 вызова. free → **$0**; fallback GLM ×3. |
| 6 | Judge (G4/G5) | `DraftJudgeStep[]`+winnerLabel+promptFileVersion | Пометка «судья слепой». Карточки: победитель зелёный, проигравший приглушён; по каждому шагу `justification`; версия правил (v2). | 2 вызова. free → **$0**; fallback GLM ×2. |
| 7 | Title (G6) | title+model+files(имя+версия) (стрим) | 1 заголовок + модель + файлы(имя+версия). | free → **$0**; fallback GLM. |
| 8 | Final (G7) | `GeneratedPost` | title + body + модель/fallback + статус. | **$0** (без LLM). |

**Итог прогона:** норм. путь ≈ **$0**; fallback'и — единицы центов. Точное — из `usage.cost`.

> `usage.cost` сейчас парсит только eval-клиент. Для генерации/cleaner/title добавить разбор в `BodyGeneration/lib/openrouter.ts` (задача 4).

---

## 4. Архитектура

### 4.1. Бэкенд (неинвазивные; БД/схема не меняются)

- **`GET /api/anchors`**: `case`/`knowledge` из `Chunk`, группы/сортировка по `pillar` (у knowledge массив). Метаданные без `text`.
- **`POST /api/pipeline/run`** (SSE): `{ mode:"exact"|"random"|"batch", pillar, anchorIds?, count? }`; 1–3 прогона, мультиплекс по `runId`.
- **In-memory расширения (без БД):**
  - `Draft` → `angleId` + `pillars` (JSON `DraftJudge.drafts`, схема не меняется).
  - `CleanerResult` → `blocks`, `percent`, `version`, `maxTokens`.
  - `TitleOutput` → `model`, `files[{name,version}]`.
  - `ChatResult` → `cost` (USD).
- **Наблюдатель:** опциональный `onEvent(evt)` в `PipelineDeps`/`GenerationDeps` (обратно совместимо). События из in-memory `flow` после каждого шага, с `cost`.

### 4.2. SSE-контракт (поля)

- `run_start`: runId, mode, pillar, anchorId
- `bundle`: runId, context, chunks, composition, counters, proxy, truncated, trace, cost
- `eval`: runId, coherence, coverage, legibility, noise, composite, reasoning, judgeModel, cost, error
- `assembled`: runId, promptFiles[{name,version}], cost
- `cleaned`: runId, ok, percent, version, maxTokens, blocks[{search,replace}], cost
- `drafts`: runId, legend{pillar:angleIds[]}, drafts[{label,angleId,pillars,text,temperature,instruction,model,fallback}], cost
- `judge`: runId, winnerLabel, promptFileVersion, steps[{step,leftLabel,rightLabel,winnerLabel,justification}], cost
- `title`: runId, title, model, files[{name,version}], cost
- `done`: runId, title, body, model, fallback, status, cost, totalCost
- `error`: runId, step, message

Фронт-парсер: `fetch`+`ReadableStream` (POST), разбор `event:`/`data:`.

### 4.3. Фронтенд (FSD, `src/features/pipeline-run/`)

- `model/types.ts` — типы стора/шагов/событий (angleId/pillars, cleaned v2, cost/totalCost).
- `model/store.ts` — `runs: Record<runId,RunState>` + `ui.expanded` (пошагово); `useSyncExternalStore`; персист `localStorage` (`cf.pipeline-run.v1`).
- `config/` — константы (ключ, лимиты, легенда пиллар→углы, форматтер валюты, подписи).
- `api/sse.ts` (`startRuns`), `api/anchors.ts` (`fetchAnchors`).
- `ui/RunLauncher.tsx` — режимы, pillar, список якорей (группы по pillar).
- `ui/RunGrid.tsx`/`RunCard.tsx` — до 3 карточек, `totalCost` в шапке.
- `ui/StepBlock.tsx` — статусы + collapse (пошагово) + стоимость.
- `ui/blocks/` — `BundleBlock`, `EvalBlock`, `AssembledBlock`, `CleanedBlock` (diff+%, v2, без полного промпта), `DraftsBlock` (angleId+пиллары+instruction+легенда), `JudgeBlock` (слепой+winner+justification+версия), `TitleBlock`, `FinalBlock`.
- `ui/common/` — `Badge`, `Card`, `DiffView` (+/-), `KVTable` (composition/counters), `Legend` — для «красиво и структурировано».
- Страница `src/app/page.tsx` — dashboard, Tailwind v4, светлая тема «Editorial Studio» (см. `refactoring/FrontendRedesignRefactoring.md`).

---

## 5. Поток данных

1. `RunLauncher` → `startRuns(input)`.
2. `POST /api/pipeline/run` (SSE) → на runId: `createPipelineRun`→`retrieve`→`saveBundle`→`eval`→`generation(G1..G7)` → эмит событий (с `cost`).
3. `store.upsert(runId, evt)`; `totalCost += evt.cost`.
4. `RunCard`/`StepBlock` — актуальный статус + стоимость; завершённый шаг можно тут же раскрыть.
5. Персист стора + раскрытия в `localStorage`.

---

## 6. Задачи (флоу, без кода)

1. **Контракты и типы (FSD).** `types.ts`: события SSE, `RunState`, статусы, `CleanedData`(blocks/percent/version/maxTokens), `TitleData`(model/files), `DraftView`(angleId/pillars), `CostData`. Ссылки: `Generation/types/generation-flow.types.ts`, `pipeline/types.ts`, `title/types/title.types.ts`, `cleaner/types.ts`, `chat-types.ts`. Только типы.
2. **Backend-наблюдатель `onEvent`.** Прокинуть опц. `onEvent` через `pipeline`→`generation`→cleaner/title; эмит из `flow` после каждого шага (без БД). Ссылки: `pipeline/index.ts` (`runPipeline`,`PipelineDeps`), `Generation/index.ts` (`runGeneration`,`GenerationDeps`). Совместимость.
3. **Cleaner v2 (blocks/percent/version/maxTokens).** Расширить `CleanerResult`; `version` из `loadCleanerPrompt` (читает `PromptGenerationsFiles.fileVersion`); `percent` — доля потери (формула в `config/`); `ok=false`→без percent. Не в БД. Ссылки: `cleaner/index.ts`,`cleaner/types.ts`,`cleaner/input.ts`,`cleaner/guard.ts`.
4. **Стоимость (usage.cost).** В `BodyGeneration/lib/openrouter.ts` парсить `usage.cost` (образец `eval/llm.ts`), `cost` в `ChatResult`; проброс через `chatWithFallback`/`chatTemp`/`chatCleaner`; `totalCost` по `runId`. Ссылки: `openrouter.ts`,`chat-types.ts`,`llm.ts`,`eval/llm.ts`.
5. **Angle id/пиллары в Draft.** Добавить `angleId`+`pillars` в `Draft` (в `multi/index.ts` при сборке; JSON `DraftJudge.drafts` — схема не меняется). Ссылки: `multi/index.ts`,`generation-flow.types.ts`,`config/generation.config.ts` (6 углов).
6. **Title model/files.** `TitleOutput`→`model`+`files[{name,version}]`, не в БД. Ссылки: `title/lib/title.ts`,`title/types/title.types.ts`,`title/lib/title-files.ts`.
7. **Route `/api/anchors`.** `Chunk` (case/knowledge), группы/сортировка по pillar, без `text`. Ссылки: `pick-anchor.ts`,`db/prisma`.
8. **Route `/api/pipeline/run` (SSE).** `{mode,pillar,anchorIds?,count?}`; exact/random(`pickAnchorByPillar`)/batch(≤3, параллельно); мультиплекс по `runId`; `ReadableStream`. Ссылки: `pipeline/index.ts`,`pick-anchor.ts`.
9. **Фронт-стор + SSE-клиент.** `store.ts`(upsert,totalCost,персист), `api/sse.ts`(parser), `api/anchors.ts`. Ссылки: контракты задачи 1.
10. **UI-компоненты + common.** Launcher, Grid/Card, StepBlock(пошаговый collapse), блоки 1–8, `Badge/Card/DiffView/KVTable/Legend` — красиво/структурировано. Ссылки: §3, типы задачи 1.
11. **Страница.** Dashboard в `app/page.tsx`, Tailwind, светлая тема «Editorial Studio» (см. `refactoring/FrontendRedesignRefactoring.md`).

---

## 7. Тесты (минимально, в конце)

- Не сломать: `npm run test:generation`.
- Точечно (1–2): `percent`/diff cleaner; парсер SSE; накопление `totalCost`.
- Ручная: `npm run dev` → exact → блоки по стриму в реальном времени, пошаговое раскрытие, angleId/пиллары/легенда, cleaner v2 без полного промпта, judge слепой+winner+justification, title=1+модель+файлы, стоимость; batch 2–3 → 3 карточки; refresh → снапшот/раскрытие.
- Финал: `npm run lint`, `npm run typecheck`, `npm run build`.

---

## 8. Риски

- SSE+POST → `fetch`+`ReadableStream`; Next 16 route handler.
- Долгие прогоны держат соединение — ок; обработать разрыв/таймаут.
- `percent` cleaner — формула в `config`.
- Стоимость retrieve (rerank) не трекается → «—».
- 3 драфтов заголовка нет → показываем 1.
- Большие контексты (bundle/cleaned) — НЕ дампить, только файлы/изменения+метаданные.
