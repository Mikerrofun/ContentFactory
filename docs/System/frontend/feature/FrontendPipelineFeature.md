---

**Дата:** 14.12.2026
**Теги:** #features #pipeline-run #frontend #sse #observability #validation

---

## 1. Зачем

Пайплайн (`retrieve → eval → G1..G7 → Shadow-валидация`) запускался только из CLI (`npm run pipeline`) и писал результат молча в БД. Из браузера нельзя было: запустить прогон и видеть шаги в реальном времени, а не ждать финал; понять, сколько стоит каждый шаг и прогон целиком; увидеть, что именно сделал cleaner (SEARCH/REPLACE и процент потери), какой угол и пиллар у каждого драфта, слепой ли судья и кто победил; посмотреть паспорт главного аналитика после генерации; удалить зависший или ненужный прогон.

Фича даёт браузерный дашборд поверх существующего пайплайна: запуск до трёх прогонов, живая лента из девяти шагов (`bundle → eval → assembled → cleaned → drafts → judge → title → validation → final`) с раскрытием каждого шага, цена шагов из БД, скачивание данных блока и карточки файлом (`.txt.gz`), статичный HTML-снапшот, убирание карточки только с фронта (в БД прогон остаётся) и загрузка уже существующих прогонов из БД в карточки (один/несколько/все, готовые и упавшие).

## 2. Где/что уже было

Новая генерация не писалась: фронт достраивает наблюдаемость поверх готовых механизмов.

- `runPipeline(pillar, deps, anchorOverride?)` — оркестратор прогона с DI-шагами (`retrieve`, `eval`, `runGeneration`, `runValidation`) и необязательным `onEvent`/`recordCost`. `src/features/pipeline/index.ts`, `src/features/pipeline/types.ts`.
- `runGeneration(input, deps)` — сквозная генерация G1–G7; эмитит шаги `assembled/cleaned/drafts/judge/title` и пишет цену через `recordCost`. `src/features/generation/Generation/index.ts`.
- Событийный контракт уже существовал как чистые типы: `src/features/pipeline/events.ts` (`PipelineEvent`, `RunStep`, `CostStep`). Фронт зеркалит его в собственные view-типы и не импортирует бэкендные типы в рантайме.
- Цена уже умела писаться в систему: `recordPipelineRunCost` мерджит шаг в `PipelineRun.costs` (Json), `normalizeStepCosts` чистит мусор по allow-list `COST_STEPS` (включая `validation`). `src/features/pipeline/lib/pipeline-run.ts`.
- Главный аналитик валидации уже работал в Shadow после G7: писал паспорт в `ValidationRun.analysis` и эмитил `validated` без самих данных паспорта. `src/features/validation/Validation/index.ts`, схема — `prisma/schema.prisma` (`ValidationRun`, связь `PipelineRun.validations`).
- `prisma` (singleton, `@/db/prisma`), каскад `onDelete: Cascade` по цепочке `PipelineRun → bundle/eval/post → …`, FSD и `cn()` (`src/shared/lib/utils.ts`), стек Next 16 / React 19 / Tailwind v4 с `cacheComponents` (в роутах нельзя `dynamic`/`runtime`).
- Визуальная система «Editorial Studio» (14.12.2026, коммит `b1dee8f`): тёплая бумага, сосновый primary, Spectral + Inter, токены в `globals.css` — см. `refactoring/FrontendRedesignRefactoring.md`.

DI-поверхность расширена только опционально (`mode?`, `onEvent?`, `recordCost?`, `runValidation?`), существующие потребители и CLI не ломаются.

## 3. Архитектура

```text
PipelineRun UI (src/features/pipeline-run/)
├── API-слой (api/)          — SSE-стрим, GET costs, GET паспорта, якоря, summarize, delete
├── Store (model/)           — внешний стор на useSyncExternalStore + localStorage-снапшот
│   └── Типы (model/types.ts)— зеркало PipelineEvent + StepDataMap из девяти шагов
├── Конфиг (config/)         — STEP_ORDER, подписи шагов, ключ стора, формат цены
├── Рендер (ui/)             — Dashboard → RunLauncher + RunGrid → RunCard → StepBlock ×9 → blocks/*
│   └── Общие (ui/common/)   — Badge, Card, KVTable, DiffView, Legend, DownloadButton
└── Утилиты представлений    — скачивание данных из DOM файлом, статичный HTML-снапшот

Роуты (src/app/api/)
├── POST /api/pipeline/run   — SSE-поток событий прогонов (мультиплекс по runId)
├── GET  /api/pipeline/run   — { costs } из PipelineRun.costs
├── DELETE /api/pipeline/run — удаление прогона (каскад по FK)
├── GET  /api/anchors        — якоря case/knowledge группами по пиллару, без text
├── GET  /api/validation     — последний раунд паспорта из ValidationRun.analysis
└── POST /api/summarize      — микро-summary обоснования судьи (stateless)
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `startRuns` (`api/sse.ts`) | Открывает SSE-стрим, парсит кадры, ведёт реестр `AbortController` по `runId`, после каждого события дёргает GET costs, после `validated` — GET паспорта | `StartRunsInput`, хендлеры → `RunHandle { abort }` | `fetch('/api/pipeline/run')`, `fetchRunCosts`, `fetchValidationPassport` |
| `upsert` / `applyEvent` (`model/store.ts`) | Применяет событие к `RunState`: данные шага + `advance` статусов; `validated` собирает `ValidationData` с `fetchState` | `SSEEvent` → новый `RunState` | `advance`, `newRun`, персист в localStorage |
| `setValidationPassport` (`model/store.ts`) | Вписывает паспорт из GET в шаг `validation` (или фиксирует ошибку загрузки) | `runId`, `ValidationEntryView \| null`, `fetchState` | `commit` стора |
| `fetchValidationPassport` (`api/validation.ts`) | Тянет паспорт из БД с ретраями на гонку записи, нормализует сырой JSON | `runId` → void (пишет в стор) | `GET /api/validation`, `normalizeEntry`/`normalizePassport` |
| `GET /api/validation` (`route.ts`) | Отдаёт последний элемент `ValidationRun.analysis` по `pipelineRunId` | query `pipelineRunId` → `{ entry }` | `prisma.validationRun.findMany` |
| `fetchRunCosts` (`api/costs.ts`) | Забирает цену по шагам из `PipelineRun.costs` | `runId` → void (пишет в стор) | `GET /api/pipeline/run?id=`, `setRunCosts` |
| `ValidationBlock` (`ui/blocks/`) | Рендерит паспорт аналитика секциями и состояния загрузки/ошибки | `ValidationData` → JSX | `Badge`, `KVTable` |

Жизненный цикл шага: `pending → active` (предыдущий шаг завершён) `→ done` (пришло событие шага) или `→ error` (событие `error`/обрыв стрима при активном шаге). Прогон: `running → done` (событие `done`) или `running → error`.

## 4. Реализация

### 4.1. Контракт событий и зеркальные типы

Бэкенд эмитит `PipelineEvent` после каждого шага; цена и паспорт аналитика в события не едут. Фронт зеркалит union в `SSEEvent` (`model/types.ts`) — парсер и стор работают по одному контракту.

```ts
// src/features/pipeline/events.ts
export interface ValidatedEvent {
  type: "validated";
  runId: string;
  model: string | null;
  hasPassport: boolean;
  error: string | null;
}
export type RunStep = "bundle" | "eval" | "assembled" | "cleaned" | "drafts" | "judge" | "title" | "validation" | "final";
export type CostStep = "eval" | "cleaned" | "drafts" | "judge" | "title" | "validation";
```

Паспорт фронт описывает собственными view-типами (`PassportView` и вложенные `*View` в `model/types.ts`) — зеркало `TextPassport` из `src/features/validation`, без рантайм-импорта бэкенда:

```ts
// src/features/pipeline-run/model/types.ts
export interface ValidationData {
  model: string | null;
  hasPassport: boolean;
  error: string | null;
  passport: PassportView | null;
  promptVersion: string | null;
  round: number | null;
  fetchState: ValidationFetchState; // "idle" | "loading" | "loaded" | "error"
  fetchError: string | null;
}
```

### 4.2. SSE-клиент (`api/sse.ts`)

**`startRuns(input, handlers)`**

- Назначение: один POST-стрим на запуск (exact/random — один прогон, batch — до трёх); мультиплекс по `runId`.
- Принимает: `StartRunsInput { mode, pillar, anchorIds?, count? }` и хендлеры `{ onEvent, onDone?, onError? }`.
- Возвращает: `RunHandle { abort }`.
- Логика: `fetch('/api/pipeline/run')` + `body.getReader()`; буфер режется по `\n\n`, `parseFrame` берёт строку `data:` и парсит JSON в `SSEEvent` (мусорный кадр без `type` отбрасывается). При `run_start` контроллер стрима кладётся в реестр `controllers` по `runId`, при `done`/`error` удаляется — `abortRun(runId)` рвёт конкретный прогон. После каждого события — `fetchRunCosts(runId)`; дополнительно после `validated` с `hasPassport` — `fetchValidationPassport(runId)`. Цена и паспорт из стрима не берутся.
- Особенность: один `AbortController` на весь стрим, поэтому точечный abort в batch-режиме рвёт весь стрим.

```ts
// src/features/pipeline-run/api/sse.ts
const onEvent = (evt: SSEEvent): void => {
  if (evt.type === "run_start") controllers.set(evt.runId, controller);
  if (evt.type === "done" || evt.type === "error") controllers.delete(evt.runId);
  handlers.onEvent(evt);
  if (evt.runId && evt.runId !== "run") void fetchRunCosts(evt.runId);
  if (evt.type === "validated" && evt.hasPassport && evt.runId && evt.runId !== "run") {
    void fetchValidationPassport(evt.runId);
  }
};
```

### 4.3. События и цена в системе

Цена пишется бэкендом в `PipelineRun.costs` по шагам (`recordPipelineRunCost`, merge в Json), фронт после каждого события забирает её `GET /api/pipeline/run?id=` → `{costs}` (`api/costs.ts` → `setRunCosts`); итог прогона считает сам суммой по шагам (`sumStepCosts`), в БД итог не хранится. На клиенте `COST_KEYS` включает `validation`, иначе цена аналитика молча отвалилась бы из итога.

```ts
// src/features/pipeline/index.ts
if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
const gen = await makeGeneration({ /* … */ },
  { chat: deps.chat, onEvent: emit, recordCost: (step, cost) => recordCost(runId, step, cost) });
// …
// Shadow после G7, в собственном try/catch pipeline; оркестратор валидации сам пишет
// recordCost("validation", cost) и эмитит validated на всех исходах.
emit({ type: "done", runId /* … */ }); // без cost/totalCost
```

### 4.4. Стор (`model/store.ts`)

Внешний стор на `useSyncExternalStore`; старт с пустого состояния (SSR совпадает с первым клиентским рендером), `hydrateFromStorage()` один раз в `useEffect` читает `localStorage cf.pipeline-run.v1`. Каждый `commit` персистит состояние.

Ключевая логика `applyEvent`: шаг-событие кладёт данные в `steps[step]` и вызывает `advance` (шаг → `done`, следующий `pending` → `active`); `done` завершает прогон; `error` метит активный шаг и прогон ошибкой. Кейс `validated` собирает `ValidationData` с `fetchState: hasPassport ? "loading" : "idle"` и тоже вызывает `advance(run.stepStatus, "validation")` — даже при ошибке аналитика шаг становится `done`, потому что Shadow не роняет прогон; ошибка показывается плашкой внутри блока.

```ts
// src/features/pipeline-run/model/store.ts
case "validated": {
  const data: ValidationData = {
    model: evt.model, hasPassport: evt.hasPassport, error: evt.error,
    passport: null, promptVersion: null, round: null,
    fetchState: evt.hasPassport ? "loading" : "idle", fetchError: null,
  };
  return { ...run, steps: { ...run.steps, validation: data }, stepStatus: advance(run.stepStatus, "validation") };
}
```

`setValidationPassport(runId, entry, fetchState, fetchError?)` вписывает результат GET: паспорт, `promptVersion`, `round` и модель из записи БД (если пришли), остальные поля события не трогает. Легаси-снапшоты нормализуются при загрузке (`normalizeRun`/`normalizeCosts`): отсутствующие `costs`/`steps`/`stepStatus` дополняются, новый шаг `validation` у старых карточек остаётся `pending` — данных о нём в старых снапшотах нет.

### 4.5. Паспорт аналитика: роут, клиент и нормализация

**`GET /api/validation?pipelineRunId=`** (`src/app/api/validation/route.ts`)

- Назначение: отдать последний раунд паспорта из `ValidationRun.analysis` (Json-массив `{ round, model, cost, promptVersion, passport }`); сейчас аналитик пишет только round 1, второй раунд позже допишется в ту же строку.
- Принимает: query `pipelineRunId` (нет — `400 { error }`).
- Возвращает: `{ entry }` — последний элемент `analysis` самой свежей строки валидации прогона; нет строки или БД недоступна — `{ entry: null }`.
- Взаимодействия: `prisma.validationRun.findMany({ where: { pipelineRunId }, orderBy: { createdAt: "desc" }, take: 1 })`.

**`fetchValidationPassport(runId)`** (`src/features/pipeline-run/api/validation.ts`)

- Назначение: загрузить паспорт в стор шага `validation`.
- Логика: до трёх попыток `GET /api/validation?pipelineRunId=` с растущей паузой 600/1200 мс — запись может чуть отставать от события `validated`. Успех = пришёл `entry` с непустым `passport` → `setValidationPassport(runId, entry, "loaded")`. После исчерпания попыток — `setValidationPassport(runId, null, "error", lastError)`.
- Нормализация (`normalizeEntry`/`normalizePassport`): сырой JSON из БД приводится к `PassportView` чистыми функциями — отсутствующие/битые поля → пустые массивы/нули, `title` включается только если в JSON есть блок `title`. Паспорт в БД всегда нормализован валидатором аналитика; это страховка на стороне чтения.

### 4.6. Блоки шагов (`ui/blocks/*`)

Каждый шаг ленты — компонент `*Block({ data })` на view-типах из §4.1; `RunCard.renderBody` выбирает блок по `StepId`, `StepBlock` даёт статус, цену (`run.costs[step]`) и раскрытие.

- **Bundle** — context в свёрнутом `<details>`, чанки бейджами (id/type/role/score), composition/counters таблицами (`KVTable`), proxy, trace из восьми стадий полосками.
- **Eval** — четыре оценки 0–3 бейджами (≥2 зелёный, 1 amber, 0 красный), composite, reasoning по каждой шкале, `judgeModel`, ошибка судьи.
- **Assembled** — список промпт-файлов (имя + версия) без полного промпта.
- **Cleaned** — версия cleaner, `maxTokens`, процент потери, diff-блоки SEARCH/REPLACE (`DiffView`, − красный / + зелёный); `ok=false` — «откат к assembled». Полный промпт не показывается.
- **Drafts** — легенда «пиллар → углы» и три карточки драфтов: угол, два пиллара, `instruction` в `<details>`, температура, модель/fallback, текст.
- **Judge** — метка слепого судьи и версия правил; карточки сравнений с победителем зелёным и проигравшим красным; обоснование — краткий summary микро-моделью (`POST /api/summarize`, кэш по тексту на клиенте) плюс полный очищенный текст в `<details>`.
- **Title** — один заголовок, модель, файлы (имя + версия).
- **Validation** — шапка: плашка «паспорт — разбор, не вердикт», модель, версия промпта, round. Тело (`PassportBody`): `summary`; секции на `<details>` — метрики (код) с fear-метками, карта абзацев (`function`/`linkToNeighbor`/`chars`), утверждения, числа/даты/имена, время и причинность, повторы, переходы, наблюдения голоса, подозрительные места, заголовок при наличии. Абзацы в паспорте 1-based (`P1…`), реестры ссылаются 0-based `paragraphIndex` — блок показывает `P{index+1}`.
- **Final** — статус, модель/fallback, заголовок, тело.

Состояния блока Validation без паспорта: `loading` — «загружаю паспорт из ValidationRun…»; `error` загрузки — сообщение с `fetchError`; `idle` при `hasPassport=false` — только плашка ошибки аналитика из события.

### 4.7. Дедлайны и устойчивость без зависаний

Бесконечного цикла в коде нет, но у LLM-вызовов раньше не было общего дедлайна — только `AbortSignal.timeout(120000)` на каждый fetch, умноженный ретраями. Теперь дедлайны в корне:

- Generation (G1–G7): `GEN_RUN_TIMEOUT_MS` (дефолт 20 мин, env). `runGeneration` создаёт `AbortController`, сигнал идёт во все chat-вызовы; `finally → clearTimeout`. Дочерние дедлайны по шагам (`STEP_TIMEOUTS`): cleaner 10 / drafts 10 / judge 10 / title 5 мин — каждый шаг получает свой `AbortSignal` (`withStepDeadline`) и падает сам с понятной ошибкой.
- Eval judge: `EVAL_RUN_TIMEOUT_MS` (дефолт 5 мин, env).
- Аналитик: `ANALYST_STEP_TIMEOUT_MS` (дефолт 20 мин, env) внутри `runValidation`.
- Все ретраи — shared `RETRY_DEFAULTS` (`attempts 3`, `backoffMs 1000`, `validateAttempts 3`); `AbortError` не ретраится, зависший вызов обрывается сразу после дедлайна.
- Внешний кап стрима: `PIPELINE_RUN_TIMEOUT_MS` (дефолт 60 мин) в роуте — `Promise.race` закрывает SSE, даже если что-то ещё зависнет; кап всегда больше суммы внутренних (eval 5 + generation 20 + аналитик 20 = 45 мин худший случай). Фронт по закрытию стрима помечает running-прогоны ошибкой.
- Cleaner не роняет прогон: сбой LLM внутри `cleanPrompt` считается неудачной попыткой, после исчерпания — откат к assembled (`ok=false`). Пустой ответ модели — ретраебельный (`RetryableError(502)`), затем fallback модели.
- Если прогон удалили во время фоновой работы, `updatePipelineRun`/`saveRetrievalBundle`/`recordPipelineRunCost` терпимо относятся к исчезнувшему `PipelineRun` (Prisma `P2025`/`P2003` → warn в `src/features/pipeline/lib/prisma-errors.ts`) и не роняют пайплайн.

### 4.8. Скачивание данных файлом и статичный снапшот

`DownloadButton` (19.12.2026, ветка `FrontendV4`) берёт текст прямо из DOM (`lib/download.ts` → `blockText`), а не из стора — поэтому одинаково работает в живом дашборде и в статичном снапшоте. Область задаётся селектором `target`: блок — `[data-step]` по умолчанию, карточка — `[data-run]`. `blockText` раскрывает вложенные `<details>`, прячет служебные элементы (`[data-copy-skip]`: кнопки скачивания, шевроны) и читает `innerText`. В живом дашборде кнопка карточки перед чтением раскрывает все шаги (`expandRun` + `nextPaint`) и возвращает прежнее раскрытие. Вместо буфера обмена (большие дампы в него не влезали) текст сжимается gzip'ом через `CompressionStream` и скачивается файлом `contentfactory-<runId>[-<stepId>].txt.gz`; без `CompressionStream` — обычный `.txt`. В статичном снапшоте ту же кнопку обслуживает inline-скрипт `lib/download-script.ts` (атрибуты `data-download-btn` / `data-download-target`); логику держать синхронной между двумя файлами.

`lib/snapshot.ts` собирает один самодостаточный HTML со всеми прогонами и сохранёнными сравнениями: клонирует `<main>` живого дашборда, раскрывает все шаги, инлайнит CSS и шрифты `next/font` как `data:` URL, переводит шаги-кнопки в нативные `<details>/<summary>` (по умолчанию открыт только `final`), удаляет элементы с `data-snapshot-hide` (запуск, удаление, снапшот, крестик ошибки) и вставляет `DOWNLOAD_SCRIPT`. Шапка в файле общая (лого, итого, счётчики), под ней — вкладки «Прогоны / Сравнения» (radio + CSS, без JS); сравнения встраиваются через `lib/snapshot-compares.tsx` (AI-разбор + side-by-side из БД, см. `CompareRunsFeature.md` §4.4). В файле остаётся только просмотр и скачивание данных файлом; запуск и удаление не работают.

### 4.9. Удаление карточки — только фронт (ветка `FrontendBdDownload`, 21.12.2026)

Клик ✕ в карточке (`Dashboard.handleRemove`, `RunCard`) убирает карточку **только с экрана**: running-прогон прерывается `abortRun(runId)` (рвём SSE), затем `store.removeRun(runId)` чистит стор и localStorage. В БД прогон и его артефакты не трогаются — `DELETE /api/pipeline/run?id=` остаётся отдельной серверной операцией и из UI карточки не вызывается (клиент `api/delete.ts` удалён). Кнопка «Убрать все карточки» (`Dashboard.handleClearAll`) работает так же: прерывает активные стримы и очищает стор, БД не трогает. Убранный прогон всегда можно вернуть кнопкой «Загрузить из БД» (§4.11). В статичном снапшоте крестик и кнопки скрыты (`data-snapshot-hide`).

### 4.10. Живая лента подэтапов Validation (16.12.2026)

Validation раскрывается уже во время `active` (`StepBlock` → `expandableWhileActive` для шага `validation`), а внутри идёт лента шести подэтапов: `analyst → groundedness → compliance → voice_tone → ai_tells → structure`. Источник данных — колонка `ValidationRun.progress` (новая, в `ValidationRun`, не в `PipelineRun`): бэк пишет туда снимок статусов/меты/результатов подэтапов по ходу `runValidation`, а фронт читает его из БД через `GET /api/validation?pipelineRunId=`. SSE-событие `validation_step` (`step`, `status: started|done|error`, `error`) — только сигнал «прогресс изменился», по нему фронт перечитывает `progress`. Контракт бэкенда и миграция — `docs/System/Validation/feature/ValidationStepTrackingBackend.md`.

- **Типы и конфиг.** `ValidationStepId`, `ValidationStepStatus`, `ValidationSubStepView` и `ValidationData.subSteps` в `model/types.ts`; порядок и подписи — `VALIDATION_STEP_ORDER` / `VALIDATION_STEP_LABELS` в `config/index.ts`; `validation_step` добавлен в union `SSEEvent` (без данных подэтапа — только сигнал).
- **Стор.** `setValidationProgress(runId, progress)` применяет снимок из БД (`applyProgress` в `model/validation-steps.ts`: статус, модель, цена, версия промпта, `passport`/`check`, ошибка; создаёт `ValidationData` через `emptyValidationData()`, если `validated` ещё не пришёл). `applyEvent("validation_step")` только сразу ставит статус подэтапа (оптимистично), данные приезжают из `progress`. `validated` сохраняет накопленные `subSteps` и закрывает оставшиеся `active` (`error` при ошибке, иначе `done`); `setValidationPassport` доливает паспорт и `checks` из БД в подэтапы (`mergeEntryIntoSubSteps`) и применяет `progress` из того же ответа. Легаси-снапшоты без `subSteps` нормализуются в `pending`.
- **SSE-клиент.** На `validation_step` не дёргается `GET costs` (цена `validation` пишется один раз в конце), но вызывается `fetchValidationProgress(runId)`; стартовый снимок прогресса забирается на событии `title` (Validation становится `active`); после `validated` — `fetchValidationPassport(runId)` (паспорт, `checks`, `verdict` и `progress` из одного ответа).
- **UI.** `ValidationSubSteps` — строки на нативных `<details>` (завершённый подэтап открывается сразу, работает и в статичном снапшоте): иконка статуса (спринг), активная строка с пульсом и бегущей полоской, прогресс `N / 6`, бейджи `score`/`паспорт`, цена подэтапа. Внутри строки — `PassportBody` (аналитик) или `CheckerDetails` (чекер). Пока шаг активен или есть события — лента заменяет прежний блок «Аналитик · паспорт текста» + `ValidationChecksBlock`; без событий (старые снапшоты, `/compare` из БД) рендерится прежний вид. `PassportBody` вынесен в отдельный файл, `CheckerDetails`/`CheckerCard` — в `ValidationChecksBlock.tsx`. `/compare` строит `subSteps` из `ValidationRun.progress` (`server/run-from-db.ts` → `model/from-db.ts`).

### 4.11. Загрузка существующих прогонов из БД (ветка `FrontendBdDownload`, 21.12.2026)

Раньше карточки жили только в localStorage: другой браузер или очистка хранилища «теряли» все этапы, хотя в БД (`PipelineRun` + дочерние артефакты) они есть. Добавлена отдельная кнопка **«Загрузить из БД»** в шапке (`Dashboard`) и дубль в пустом состоянии `RunGrid`; она открывает `ui/LoadRunsDialog.tsx`.

- **Список.** Диалог тянет `GET /api/runs` (`fetchRunsList`, read-only, до 100 последних прогонов): id, пиллар, статус БД, якорь/тема, дата, цена. Чекбоксы — выбрать один, несколько или все (`Выбрать все` / `Снять выбор`), пометка «на экране» для уже открытых карточек, `Обновить` для перезапроса. Escape/клик по фону/«Отмена» закрывают диалог; во время загрузки закрытие заблокировано.
- **Загрузка.** По подтверждению каждый выбранный прогон тянется `GET /api/runs/[id]` (`fetchRunFromDb`, до 3 параллельно) и маппится `runFromDbToLoaded` (`model/from-db.ts`) в `RunState`; результат кладётся в стор `addLoadedRuns` (замена по `runId`, раскрытие шагов сохраняется, персист в localStorage). Прогресс «Загружаю X из Y…»; успешные карточки остаются на экране даже если часть прогонов не загрузилась — неудачные остаются выбранными с текстом ошибки для повтора.
- **Маппинг.** Готовые (`generated`) и упавшие (`failed`), а также незавершённые прогоны грузятся одинаково: шаги с данными в БД → `done` (`regeneration`/`punctuation` со статусом `failed` → `error`), отсутствующие → `pending` (не краснеют у упавшего прогона); `Final` показывается, если в БД есть заголовок и тело поста. Diff-блоков cleaner в БД нет — шаг `cleaned` рендерит `CleanedFromDbBlock` из `promptDraft`/`prompt`. Метаданные `loadedFromDb { createdAt, dbStatus, promptDraft, prompt }` в `RunState` (`model/types.ts`): шапка `RunCard` показывает статус из `PipelineRun.status` (`dbStatusMeta`: готово/ошибка/не завершён) и дату вместо бейджа режима.
- **Квота localStorage.** Если загруженные из БД прогоны не влезают в квоту, `persist` сохраняет только живые карточки (без `loadedFromDb`) — загруженные всегда можно подтянуть кнопкой снова.
- **Только фронт.** Бэкенд и его роуты не менялись: используются существующие read-only `GET /api/runs` и `GET /api/runs/[id]`.

## 5. Потоки данных

Основной прогон:

```text
RunLauncher.start()
    ↓ startRuns(input) → POST /api/pipeline/run (SSE)
route: ReadableStream + forward(evt) → Promise.race со временем капа стрима
    ↓ runPipeline(pillar, { mode, onEvent: forward }, anchorId)
createRun → emit run_start
    ↓ retrieve → emit bundle            → store.upsert + fetchRunCosts
    ↓ eval → recordCost("eval") → emit eval
    ↓ runGeneration (G1 assembled → G2 cleaned → G3 drafts → G4/G5 judge → G6 title),
      каждый шаг: recordCost + emit   → store.upsert + fetchRunCosts
    ↓ runValidation (Shadow, свой try/catch в pipeline):
         startValidationRunProgress → ValidationRun (analysis: [], checks: [], progress: pending)
         аналитик/чекеры: updateValidationRunProgress → ValidationRun.progress
                          + emit validation_step (сигнал)
                              → store.upsert (статус подэтапа)
                              → fetchValidationProgress → GET /api/validation
                                  → setValidationProgress (progress из БД)
         saveValidationRun → ValidationRun.analysis/checks/verdict + финальный progress
         recordCost("validation") → emit validated { model, hasPassport, error }
                                     → store.upsert (шаг done, fetchState=loading)
                                     → fetchRunCosts
                                     → fetchValidationPassport → GET /api/validation
                                         → setValidationPassport (паспорт/checks/progress в стор)
    ↓ emit done → store.upsert (final, status=done) + fetchRunCosts
useSyncExternalStore → RunGrid / RunCard / StepBlock (цена из run.costs)
```

Удаление карточки (только фронт, БД не трогается):

```text
Клик ✕ в карточке
    ↓ running? abortRun(runId) — прервать стрим
store.removeRun → persist → карточка исчезает (прогон остаётся в БД)
```

Загрузка из БД:

```text
«Загрузить из БД» → LoadRunsDialog → GET /api/runs (список)
    ↓ выбор одного / нескольких / всех
GET /api/runs/[id] ×N (до 3 параллельно) → runFromDbToLoaded
    ↓
store.addLoadedRuns → persist → карточки RunCard с данными из БД
```

Обрыв/закрытие потока:

```text
reader done / onError
    ↓ onStreamClosed
markRunningAsError("поток закрыт") → running → error, активный шаг → error
    ↓
спиннер гаснет, доступно удаление
```

Гидратация:

```text
сервер: пустой стор → 0 прогонов
клиент, первый рендер: пустой стор → 0 (совпадает с SSR)
    ↓ useEffect → hydrateFromStorage() → снапшот из localStorage
ре-рендер с реальными прогонами без hydration mismatch
```

## 6. Граничные случаи и обработка ошибок

- **Ошибка аналитика (Shadow).** `validated` приходит даже при падении аналитика: `hasPassport=false`, текст в `error`. Стор ставит шагу `done` и `fetchState=idle`; блок показывает красную плашку «аналитик: …» с пояснением, что пост сохранён как после G7. Прогон продолжается до `final` и не помечается ошибкой из-за валидации.
- **Паспорт не успел/query не нашёл запись.** GET возвращает `{ entry: null }` — клиент повторяет до трёх раз (600/1200 мс), затем фиксирует `fetchState=error` с текстом причины; блок подсказывает, что паспорт записан в `ValidationRun`, и перезапуск прогона его подтянет. Отсутствие `pipelineRunId` в query — `400`.
- **БД недоступна на GET паспорта/costs.** Роуты отдают пустой результат (`{ entry: null }` / `{ costs: {} }`), клиент при этом не падает: costs остаются прежними, паспорт уходит в ретраи и затем в `error` загрузки.
- **Битый/частичный JSON паспорта в БД.** `normalizePassport` приводит его к полному шейпу: отсутствующие блоки → пустые массивы, числа → 0, `transitions` без объекта → пустые `openings`/`finale`; блок рендерится без падений, пустые секции показывают «нет …».
- **Сломанный SSE-кадр.** `parseFrame` отбрасывает кадры без `type` и непарсящийся JSON; стрим продолжается со следующих кадров.
- **Обрыв стрима до `done`.** При закрытии reader/`onError` вызывающий код помечает running-прогоны ошибкой (`markRunningAsError`), активный шаг становится `error` — «вечного спиннера» нет, карточку можно удалить. Частичная цена уже записанных шагов при этом не теряется (она в `PipelineRun.costs`).
- **Старые карточки в localStorage.** Снапшоты без новых полей нормализуются при гидратации; шаг `validation` у прогонов, запущенных до его появления, остаётся `pending` — данных о нём в снапшоте нет. Снапшоты без `subSteps` получают все подэтапы `pending` — блок Validation рендерится прежним видом (паспорт + `ValidationChecksBlock`), без пустой ленты.
- **Бэк без `validation_step` / без `ValidationRun.progress`.** Пока события не приходят, раскрытый активный Validation показывает ленту из шести `pending` с подсказкой «ожидаю события подэтапов…»; после `validated` лента скрывается и показывается прежний блок из БД. С приходом событий и записи `progress` лента оживает без изменений на фронте. Если `GET /api/validation` не отдал `progress` (старый бэк/миграция не применена), `setValidationProgress` ничего не меняет — лента остаётся в прежнем состоянии.
- **Удаление карточки во время работы.** Клиент прерывает SSE и убирает карточку только из стора/localStorage — в БД прогон остаётся (фоновый пайплайн может завершиться, его потом можно загрузить из БД). Серверный `DELETE /api/pipeline/run` в UI не вызывается; он идемпотентен и терпимо относится к исчезнувшему `PipelineRun` (warn вместо падения).
- **Загрузка из БД.** Если часть выбранных прогонов не отдалась (сеть/БД/404), остальные всё равно ложатся в карточки, а неудачные остаются выбранными с ошибкой для повтора. Список из БД недоступен — в диалоге ошибка с кнопкой «Повторить». Повторная загрузка уже открытого прогона заменяет карточку свежим снимком из БД (раскрытие шагов сохраняется).
- **Batch и точечный abort.** Один `AbortController` на весь стрим: abort одного `runId` в batch прерывает и остальные прогоны того же стрима.
- **`/api/summarize` недоступна.** Judge-блок остаётся без микро-summary; полный текст обоснования доступен в `<details>` — деградация только косметическая.

