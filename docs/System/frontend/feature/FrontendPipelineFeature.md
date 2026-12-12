---

**Дата:** 07.12.2026
**Теги:** #features #pipeline-run #sse #observability #frontend

---

## 1. Зачем

Пайплайн (`retrieve → eval → G1..G7`) умел бежать только из CLI (`npm run pipeline`) и молча писать в БД. Нельзя было:
- запустить прогон из браузера и **видеть шаги в реальном времени** (а не ждать финал);
- понять, **сколько стоит** каждый шаг и прогон целиком (usage.cost парсился только у eval);
- увидеть **что именно** сделал cleaner (SEARCH/REPLACE + % потери), какой **угол/пиллар** у каждого драфта, **слепой** ли судья и **кто победил**;
- **удалить** зависший/ненужный прогон (он висел в БД и в UI).

Плюс UX-баги: hydration mismatch (SSR vs localStorage) и «вечный спиннер», если прогон завис на judge (G4/G5) — поток не закрывался.

## 2. Где/что уже было

Задача была **не писать новую генерацию**, а достроить наблюдаемость и фронт поверх готового:

- `runPipeline(pillar, deps, anchorOverride?)` — оркестратор 5 шагов, DI-friendly. `src/features/pipeline/index.ts`.
- `runGeneration(input, deps)` — G1..G7, DI через `GenerationDeps`. `src/features/generation/Generation/index.ts`.
- `chatWithFallback` / `chatText` — primary/fallback из реестра по кейсу (generation: glm → deepseek), `withRetry(3)`, `AbortSignal.timeout(120000)`.
- `evalChatJSON` — УЖЕ парсил `usage.cost` (образец для генерации). `src/features/retrieval/eval/llm.ts`.
- `prisma` (singleton). `src/db/prisma.ts`. Каскад `onDelete: Cascade` по цепочке PipelineRun → bundle/eval/post → promptFiles/draftJudge → steps **уже был**.
- FSD + `cn()` (`clsx`+`tailwind-merge`). `src/shared/lib/utils.ts`.
- Next 16 / React 19 / Tailwind v4, `nextConfig.cacheComponents` (нельзя `dynamic`/`runtime` в роутах).

DI-поверхность `PipelineDeps`/`GenerationDeps` **не ломал**, а расширил опционально (`mode?`, `onEvent?`, `loadTitleRefs?`, `cost?`, `fileRefs?`).

## 3. Реализация (стыковка бэкенда с фронтом)

### 3.1 Контракт событий — что фронт получает по SSE

```ts
// src/features/pipeline/events.ts
export type RunMode = "exact" | "random" | "batch";
export type RunStep = "bundle" | "eval" | "assembled" | "cleaned" | "drafts" | "judge" | "title" | "endToEndGeneration";

export type PipelineEvent =
  | { type: "run_start"; runId: string; mode: RunMode; pillar: Pillar; anchorId: string }
  | { type: "bundle"; runId: string; context: string; chunks: ContextChunk[]; composition: Composition;
      counters: Counters; proxy: ProxyMetrics; truncated: boolean; trace: Trace | null }
  | { type: "eval"; runId: string; coherence: number | null; coverage: number | null; legibility: number | null;
      noise: number | null; composite: number | null; reasoning: Record<string, string> | null;
      judgeModel: string | null; error: string | null }
  | { type: "assembled"; runId: string; promptFiles: PromptFileRef[] }
  | { type: "cleaned"; runId: string; ok: boolean; percent: number | null; version: string | null;
      maxTokens: number; blocks: DiffBlock[] }
  | { type: "drafts"; runId: string; legend: Record<string, string[]>; drafts: Draft[] }
  | { type: "judge"; runId: string; winnerLabel: string; promptFileVersion: string; steps: JudgeStepRecord[] }
  | { type: "title"; runId: string; title: string; model: string; files: PromptFileRef[] }
  | { type: "done"; runId: string; title: string; body: string; model: string; fallback: boolean; status: "done" }
  | { type: "error"; runId: string; step: RunStep | "run"; message: string };

export type PipelineObserver = (evt: PipelineEvent) => void;
```

Фронт зеркалит этот union в `model/types.ts` как `SSEEvent` — парсер и стор работают по одному контракту.

> **Цена в событиях больше не едет** (`cost`/`totalCost` убраны из контракта полностью): её пишет бэкенд в систему `PipelineRun.costs` по шагам, а фронт после каждого SSE-события забирает самым простым способом — `GET /api/pipeline/run?id=` → `{costs}` (`api/costs.ts` → `setRunCosts`), итог считает сам суммой по шагам. См. §3.2.

### 3.2 Бэкенд: цена пишется в систему (`PipelineRun.costs`), а не в события/память

```ts
// src/features/pipeline/index.ts
const recordCost = deps.recordCost ?? recordPipelineRunCost; // merge в PipelineRun.costs (Json)
const emit = (evt: PipelineEvent): void => { deps.onEvent?.(evt); }; // цену НЕ копим
const runId = await createRun({ pillar, anchorId });
emit({ type: "run_start", runId, mode: deps.mode ?? "exact", pillar, anchorId });
// retrieve → emit bundle → eval →
if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
const gen = await makeGeneration({ /* ... */ },
  { chat: deps.chat, onEvent: emit, recordCost: (step, cost) => recordCost(runId, step, cost) }); // G1..G7 пишут цену сами
emit({ type: "done", runId, /* ... */ }); // без cost/totalCost
```

`recordPipelineRunCost` (`lib/pipeline-run.ts`) мерджит один шаг в существующий Json (`normalizeStepCosts` чистит null/мусор). Вызывается после каждого шага независимо от SSE — прогон из CLI тоже пишет цену. При сбое шага Generation дописывает накопленные попытки в `catch` до rethrow (частичная цена); eval при сбое judge отдаёт её через `EvalResult.cost` (цена попыток клеится к ошибке `err.cost` в `judgeBundle`).

### 3.3 Бэкенд: эмит шагов G1..G7

```ts
// src/features/generation/Generation/index.ts
const emit = deps.onEvent ? (evt) => { if (flow.pipelineRunId) deps.onEvent?.(evt); } : undefined;
emit?.({ type: "assembled", runId: flow.pipelineRunId!, promptFiles: await collectUsedPromptFiles() });

// tracked-обёртки копят usage.cost ВСЕХ попыток шага; после шага — recordCostOnce(step, sum);
// при сбое catch дописывает накопленное из partialCosts (переменной «активный шаг» нет).
const partialCosts: Partial<Record<CostStep, number>> = {};
const trackedCleaner: ChatFn = async (m) => { const r = await chatCleaner(m); trackCost("cleaned")(r.cost ?? 0); return r; };
const cleaned = await doClean(flow.generatedPostId, trackedCleaner);
await recordCostOnce("cleaned", partialCosts.cleaned ?? 0);
emit?.({ type: "cleaned", runId: flow.pipelineRunId!, ok: cleaned.ok, percent: cleaned.percent ?? null,
         version: cleaned.version ?? null, maxTokens: cleaned.maxTokens ?? CLEANER_MAX_TOKENS,
         blocks: cleaned.blocks ?? [] });
// drafts (tracked chatTemp), judge (tracked + max(tracked, judged.cost)), title (tracked + max(tracked, titleOut.cost))
```

### 3.4 Роуты (Next 16, без `dynamic`/`runtime`)

```ts
// src/app/api/pipeline/run/route.ts  (POST — SSE)
const stream = new ReadableStream<Uint8Array>({
  start(c) { box.controller = c; }, cancel() { box.closed = true; },
});
const forward = (evt: PipelineEvent): void => {
  if (box.closed || !box.controller) return;
  try { box.controller.enqueue(encoder.encode(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)); }
  catch { box.closed = true; }
};
// стрим не висит вечно — дефолт 25 мин (PIPELINE_RUN_TIMEOUT_MS)
await Promise.race([
  Promise.allSettled(targets.map((a) => runPipeline(pillar, { mode, onEvent: forward }, a))),
  new Promise<void>((r) => setTimeout(r, RUN_TIMEOUT_MS)),
]);
// finally → close()
```

```ts
// src/app/api/pipeline/run/route.ts  (DELETE — удаление прогона, каскад по FK)
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id обязателен" }, { status: 400 });
  try { await prisma.pipelineRun.delete({ where: { id } }); } catch { /* уже удалён */ }
  return Response.json({ ok: true });
}

// src/app/api/pipeline/run/route.ts  (GET — цена по шагам; итог не храним, сумма на фронте)
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id обязателен" }, { status: 400 });
  const row = await prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } });
  return Response.json({ costs: normalizeStepCosts(row?.costs) }); // не найден/старый прогон → {}
}
```

```ts
// src/app/api/anchors/route.ts  (GET) — case/knowledge, группы по pillar, без text
```

```ts
// src/app/api/summarize/route.ts  (POST) — микро-summary для блока Judge (stateless)
// Модель/провайдер прибиты хардкодом (GLM-5.3-flash на wafer/us → relace/fp4), в БД не пишет.
```

### 3.5 Дедлайны и устойчивость (без зависаний) — в корне

Бесконечного цикла в коде нет, но у LLM-вызовов не было общего дедлайна — только `AbortSignal.timeout(120000)` на каждый fetch × ретраи (до ~18 мин на шаг). Итог — «зависание». Сделал следующее:

**1) Общий дедлайн + отмена (AbortSignal) во всех LLM-прогонах:**
- Generation (G1..G7): `GEN_RUN_TIMEOUT_MS` (дефолт 15 мин, env). `runGeneration` создаёт `AbortController`, `signal` идёт во все chat/chatTemp/chatCleaner; `finally → clearTimeout`.
- **Дедлайны по шагам** (`STEP_TIMEOUTS`): cleaner 5 / drafts 5 / judge 5 / title 5 мин. Каждый шаг получает дочерний `AbortSignal` (`withStepDeadline`) и падает сам с понятной ошибкой («cleaner: превышен дедлайн шага (5 мин)»), не дожидаясь корневого. Корневой кап (15 мин) — общий предохранитель.

```ts
// src/features/generation/Generation/index.ts
const runAbort = new AbortController();
const timer = setTimeout(() => runAbort.abort(), GEN_RUN_TIMEOUT_MS);
const signal = runAbort.signal;
// Фабрики чат-функций: каждая берёт сигнал своего шага (per-step дедлайн).
const makeChat = (sig: AbortSignal): ChatFn => deps.chat ?? ((m) => chatWithFallback(m, { signal: sig }));
// шаг: withStepDeadline("cleaner", STEP_TIMEOUTS.cleaner, signal, (sig) => doClean(id, makeChatCleaner(sig)))
// finally { clearTimeout(timer); }
```

- Eval judge: `EVAL_RUN_TIMEOUT_MS` (дефолт 5 мин, env). `judgeBundle` создаёт `AbortController`, `signal` идёт в `evalChatJSONWithFallback(messages, { signal }, deps)`.

```ts
// src/features/generation/BodyGeneration/lib/llm.ts — signal в fetch + withRetry
const p = deps.primary ?? buildChat(model, temperature, maxTokens, undefined, signal);
const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500, signal });
// chatText: signal ?? AbortSignal.timeout(120000)
```

`AbortError` не ретраится (`isRetryableError` → false) и `withRetry` проверяет `signal.aborted` → зависший вызов обрывается за секунды после дедлайна, прогон падает/откатывается.

**2) Cleaner не роняет прогон:** сбой LLM (пустой ответ/лимит/транспорт) внутри `cleanPrompt` ловится и считается неудачной попыткой; после исчерпания — откат к assembled (`ok=false`), а не падение всего прогона.

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
try { const llm = await chat(messages); raw = llm.text; }
catch (e) { lastError = (e as Error).message.slice(0, 300); lastDiff = null; continue; }
// ... после цикла: return { text: assembled, ok: false, blocks: [], version, maxTokens }
```

**3) Пустой ответ модели — ретраебельный:** `chatText` на пустой `content` бросает `RetryableError(502)` → `withRetry` повторяет primary, затем срабатывает fallback (а не падает сразу).

```ts
// src/features/generation/BodyGeneration/lib/openrouter.ts
if (!content) throw new RetryableError("OpenRouter: пустой ответ модели ...", 502);
```

**4) Внешний кап стрима (страховка):** `PIPELINE_RUN_TIMEOUT_MS` (дефолт 25 мин) в роуте — `Promise.race` закрывает SSE, даже если что-то ещё зависнет; фронт по закрытию делает `markRunningAsError`. Внешний кап всегда больше суммы внутренних (eval 5 + gen 15 + запас).

**5) Устойчивость записи в БД:** если прогон удалили (сняли карточку) во время фоновой работы, `updatePipelineRun` и `saveRetrievalBundle` терпимо относятся к исчезнувшему `PipelineRun` (Prisma `P2025`/`P2003`) — пишут warn и не роняют пайплайн (хелпер `src/features/pipeline/lib/prisma-errors.ts`).

## 4. UI (основная часть фичи)

`src/features/pipeline-run/` (FSD). Чёрно-синяя тема (slate-950/blue), winner зелёный / loser красный в judge.

### 4.1 Дерево компонентов

```
page.tsx (app)
└─ Dashboard (ui/Dashboard.tsx)            ← useSyncExternalStore + hydrate + delete + снапшот
   ├─ header: totalCost + «N прогонов» + «Скачать снапшот» + «Очистить всё»
   ├─ RunLauncher (ui/RunLauncher.tsx)      ← режимы/пиллар/якоря/запуск
   └─ RunGrid (ui/RunGrid.tsx)              ← до 3 карточек
      └─ RunCard (ui/RunCard.tsx)           ← шапка (runId/режим/пиллар/якорь/totalCost/«копировать карточку»/✕) + лента
         └─ StepBlock ×8 (ui/StepBlock.tsx) ← статус + пошаговый collapse + стоимость + «копировать данные»
            └─ blocks/*                     ← Bundle/Eval/Assembled/Cleaned/Drafts/Judge/Title/EndToEndGeneration
               └─ common/*                  ← Badge/Card/DiffView/KVTable/Legend/CopyButton
```

### 4.2 Стор (`model/store.ts`) — что умеет

```ts
// Внешний стор + useSyncExternalStore. Старт с ПУСТОГО стора (SSR = первый клиентский рендер).
let state: StoreSnapshot = { runs: {}, expanded: {} };

export function subscribe(l): () => void
export function getSnapshot(): StoreSnapshot
export function hydrateFromStorage(): void        // один раз в useEffect → читает localStorage
export function upsert(evt: SSEEvent): void        // иммутабельно: advance(); persist (цену в событиях нет)
export function setRunCosts(runId, costs): void    // цена по шагам из PipelineRun.costs (GET после каждого события)
export function toggleExpanded(runId, stepId): void
export function removeRun(runId): void             // только из стора
export function clearAll(): void
export function markRunningAsError(message): void  // running → error (активный шаг → error)
```

Ключевая логика `upsert`:
- `run_start` → создаёт `RunState` (все шаги `pending`, `bundle` → `active`, `costs: {}`);
- шаг-событие → `steps[step] = evt`, `advance(stepStatus, step)` (шаг → `done`, следующий `pending` → `active`);
- `done` → `final` + `status=done`;
- `error` → активный шаг → `error`, `status=error`;
- персист `localStorage cf.pipeline-run.v1` на каждый commit.

Цена: `RunState.costs` заполняет **не событие**, а `setRunCosts(runId, costs)` из `api/costs.ts` (`GET /api/pipeline/run?id=`), вызываемый после каждого SSE-события на клиенте. Итог прогона — `sumStepCosts(run.costs)` на фронте; в БД итог не хранится.

### 4.3 SSE-клиент (`api/sse.ts`)

```ts
export function startRuns(input, { onEvent, onDone, onError }): RunHandle
export function abortRun(runId): void   // точечное прерывание по runId (реестр controllers)
```

- `fetch('/api/pipeline/run', {method:'POST', body})` + `body.getReader()`;
- буфер, `drain()` по `\n\n`, `parseFrame()` парсит `data:` JSON → `SSEEvent`;
- при `run_start` кладёт `runId → AbortController` в реестр; при `done/error` удаляет;
- после каждого события — `fetchRunCosts(runId)` (`api/costs.ts`: `GET ?id=` → `setRunCosts`); цену из стрима не берём;
- `onDone` (поток закрылся) и `onError` → `Dashboard` вызывает `markRunningAsError`.

### 4.4 Удаление прогона (RunCard ✕ → Dashboard.handleRemove)

```tsx
const handleRemove = (runId: string) => {
  const run = snapshot.runs[runId];
  if (run?.status === "running") abortRun(runId); // прервать зависший (AbortController.abort)
  void deleteRunRequest(runId);                    // DELETE → prisma.pipelineRun.delete (CASCADE)
  removeRun(runId);                                // убрать карточку + persist
};
```

`api/delete.ts` — `deleteRunRequest(runId)` (DELETE, ошибку глотаем — карточку уберём всё равно).

### 4.5 Блоки (`ui/blocks/*`) — что показывают

- **Bundle** — context (details, свёрнут), chunks-бейджи (id/type/role/score), composition/counters (KVTable), proxy, trace 8 стадий (полоски).
- **Eval** — 4 оценки 0–3 (бейджи, 2+ зелёный / 1 amber / 0 красный), composite, reasoning по каждой, judgeModel, error.
- **Assembled** — список промпт-файлов (имя + версия), без полного промпта.
- **Cleaned** — «чисти смело», версия, maxTokens, % потери, DiffView (− красный / + зелёный); `ok=false` → «откат к assembled».
- **Drafts** — Legend (пиллар→углы) + 3 карточки (draft N, t, угол angleId, 2 пиллара, instruction в details, модель/fallback, текст).
- **Judge** — «судья слепой», версия правил; **разделён на 2 сравнения** (карточки «сравнение 1/2»); метки только `draft N` (t/инструкция — в Drafts); победитель зелёный, проигравший красный; justification: краткий **summary** (микро-модель через `/api/summarize`) + очищенный полный текст в `details`.
- **Title** — 1 заголовок + модель + файлы (имя + версия).
- **End-to-end generation** — статус, модель/fallback, заголовок, тело.

### 4.6 StepBlock — статусы и раскрытие

- `active` — пульсирующий синий border; `done` — зелёный, кликабелен; `pending` — серый; `error` — красный.
- Раскрытие **по каждому шагу отдельно** (`expanded[runId][stepId]`), клик только у `done/error`.
- Справа — стоимость шага из `run.costs[step]` (`formatCost`); undefined (bundle/assembled/final, до записи) → «—».

### 4.7 Summary judge (микро-модель)

- `api/summarize.ts` — `summarize(text)` → `POST /api/summarize`, кэш по тексту (без повторных вызовов).
- `JudgeBlock` при монтировании карточки сравнения дёргает summary, показывает 1–2 предложения; полный justification — в `details` (очищенный, скролл).
- Бэкенд `/api/summarize` — **самодостаточный** (не входит в реестр моделей/генерацию): модель и провайдер прибиты хардкодом — `z-ai/glm-5.3-flash` на `wafer/us` → `relace/fp4`, `temperature 0`, `max_tokens 200`, вход обрезается до 6000 символов, `AbortSignal.timeout(30s)`. В БД ничего не пишет (stateless), ключ `OPENROUTER_API_KEY` только на сервере.

### 4.8 Копирование данных (блок и карточка)

`ui/common/CopyButton.tsx` — одна кнопка на два уровня, область задаётся селектором `target` (атрибут `data-copy-target`):

- **Блок** (`target="[data-step]"`, по умолчанию) — в раскрытом шаге, справа над содержимым; копирует текст шага.
- **Карточка** (`target="[data-run]"`) — в шапке карточки, рядом с ✕; копирует **весь текст карточки** (шапка + все шаги).

Текст берётся из DOM (`lib/copy.ts` → `blockText`), а не из стора, поэтому одинаково работает в живом дашборде и в статичном снапшоте. `blockText` раскрывает вложенные `<details>`, прячет служебные элементы (`[data-copy-skip]`: кнопки копирования, шевроны), читает `innerText` и возвращает всё как было.

В живом дашборде свёрнутые шаги не отрисованы, поэтому кнопка карточки перед чтением раскрывает все шаги (`store.expandRun`), ждёт перерисовку (`nextPaint`) и возвращает прежнее состояние раскрытия. Копирование в буфер — `navigator.clipboard.writeText` со страховкой по времени (1 с) и запасным путём через `execCommand` (кросс-доменный iframe предпросмотра, `file://`).

В статичном снапшоте React не работает — ту же кнопку обслуживает inline-скрипт `lib/copy-script.ts` (по атрибуту `data-copy-btn`, область — `data-copy-target`). Логику `blockText`/копирования держать синхронной между `copy.ts` и `copy-script.ts`.

### 4.9 Статичный HTML-снапшот

`lib/snapshot.ts` — «Скачать снапшот» в шапке дашборда собирает **один самодостаточный HTML-файл** со всеми прогонами:

- клонирует `<main>`, инлайнит CSS (`collectCss`) и шрифты next/font как `data:`URL (`inlineFonts`);
- перед клонированием раскрывает все шаги (`expandAll`), после — возвращает прежнее состояние;
- шаги-кнопки переводит в нативные `<details>/<summary>` (`stepsToDetails`) — сворачивание без JS; по умолчанию открыт только `final`;
- удаляет элементы с `data-snapshot-hide` (кнопки удаления/запуска/снапшота, крестик ошибки);
- подменяет подзаголовок на «статичный снапшот прогонов · только просмотр»;
- в конец вставляет `COPY_SCRIPT` — из интерактива в файле остаётся только копирование данных блока/карточки.

Файл открывается локально (`file://`) и хостится как есть; запуск/удаление в нём не работают.

## 5. Поток данных

```
RunLauncher.start()↓startRuns(input) → POST /api/pipeline/run (SSE)↓route: ReadableStream + forward(evt)↓runPipeline(pillar,{mode,onEvent:forward},anchorId)↓createRun → emit run_start↓retrieve → emit bundle↓eval → recordCost(eval) → emit eval↓runGeneration(...,{onEvent:emit, recordCost})↓G1 assembled↓G2 cleaned+recordCost↓G3 drafts+recordCost↓G4/G5 judge+recordCost↓G6 title+recordCost↓G7 → emit done↓forward → SSE `data:`↓store.upsert (advance, persist) + fetchRunCosts → setRunCosts↓useSyncExternalStore → RunGrid/RunCard/StepBlock ре-рендер (цена из run.costs)
```

Удаление:

```
Клик ✕↓handleRemove(runId)↓running? abortRun(runId)↓deleteRunRequest → DELETE ?id=↓prisma.pipelineRun.delete (CASCADE)↓store.removeRun → persist↓карточка исчезает
```

Обрыв/закрытие потока:

```
reader done / onError↓onStreamClosed → markRunningAsError("поток закрыт")↓running → error (активный шаг → error)↓спиннер гаснет, доступно удаление
```

Гидратация:

```
сервер: state пуст → 0 прогонов; клиент первый рендер: state пуст → 0 (совпадает)↓useEffect → hydrateFromStorage() → снапшот из localStorage↓ре-рендер с реальными прогонами (без mismatch)
```

## 6. Почему так, а не иначе

1. **Цена — в системе, а не в событиях:** бэкенд пишет `PipelineRun.costs` по шагам (`recordCost`), фронт читает `GET ?id=` после каждого события; итог считает сам. Цена не теряется при обрыве стрима/перезагрузке и пишется даже без SSE (CLI).
2. **`recordCost`/`fileRefs`/`onEvent`/`mode` опциональны** — обратная совместимость: CLI и старые тесты не тронуты.
3. **Type-only импорт `PipelineObserver`** — нет runtime-цикла `pipeline ↔ generation`.
4. **Старт стора с пустого + hydrate в `useEffect`** — устраняет hydration mismatch без `dynamic`/`runtime` (Next 16 `cacheComponents`).
5. **Дедлайны в корне (gen 15 мин + по шагам, eval 5 мин) + `Promise.race(25 мин)` + `markRunningAsError`** — UI не «висит»; зависший LLM обрывается по AbortError, карточку можно прервать и удалить.
6. **DELETE через `prisma.pipelineRun.delete`** — каскад уже в схеме, отдельная чистка детей не нужна.
7. **Реестр `controllers` по runId + `abortRun`** — точечное прерывание конкретного прогона (для batch рвёт весь стрим — компромисс).

## Карта файлов и env

Бэкенд (изменённые/новые):
- `src/features/pipeline/events.ts` (new) — контракт событий.
- `src/features/pipeline/{index,types,events}.ts` — `emit` + `mode`/`onEvent`/`recordCost`/`CostStep`; события без `cost`.
- `src/features/pipeline/lib/{pipeline-run,persist-bundle,prisma-errors}.ts` — запись прогона/бандла + `recordPipelineRunCost`/`normalizeStepCosts`; терпимость к удалённому `PipelineRun` (P2025/P2003 → warn, без падения).
- `prisma/schema.prisma` + миграция `20261209211200_add_pipeline_run_costs` — `PipelineRun.costs Json?`.
- `src/features/generation/Generation/{index,config/generation.config}.ts` — эмит G1..G7, `GEN_RUN_TIMEOUT_MS`.
- `src/features/generation/Generation/steps/{cleaner,multi,judge}/*` — v2 cleaner, angleId/pillars, judge cost/version.
- `src/features/generation/title/*` — model/files/cost, `loadTitleFileRefs`.
- `src/features/generation/BodyGeneration/lib/{openrouter,llm,chat-types}.ts` — `usage.cost`, `signal`, empty→Retryable.
- `src/features/retrieval/eval/{index,types,judge,config}.ts` — `EvalResult.cost`, `EVAL_RUN_TIMEOUT_MS`.
- `src/app/api/anchors/route.ts` (new), `src/app/api/pipeline/run/route.ts` (new, POST SSE + GET {costs} + DELETE), `src/app/api/summarize/route.ts` (new, микро-модель для summary judge).

Фронт (new) `src/features/pipeline-run/`:
- `model/{types,store}.ts`, `config/index.ts` (+ `sumStepCosts`), `api/{sse,anchors,delete,summarize,costs}.ts`.
- `lib/{copy,copy-script,snapshot}.ts` — копирование данных (блок/карточка) и статичный HTML-снапшот.
- `ui/{Dashboard,RunLauncher,RunGrid,RunCard,StepBlock}.tsx`, `ui/blocks/*`, `ui/common/*` (в т.ч. `CopyButton`).
- `api/anchors.ts` — `fetchAnchors({ signal?, attempts? })`: НЕ глотает ошибку (раньше при 500 БД возвращался `EMPTY`, и UI показывал ложное «Нет якорей (загрузка или БД пуста)»); ретраи shared `withRetry` (5xx/408/429/невалидный JSON, таймаут попытки 60 с), затем `throw` с деталями сервера. `normalizeAnchors(json)` — чистый парсер (только якоря с непустым `id`, `topic` — непустая строка или `null`). `RunLauncher` показывает три состояния: `loading` («Загрузка якорей…») / `error` (сообщение + «Повторить», запуск exact заблокирован) / `ready` (пустой список пиллара — «Для этого пиллара якорей нет»); в кнопке якоря название чанка — `topic` (фолбэк — `id` при `topic=null`, напр. knowledge), рядом `id`·`type`.
- `src/app/page.tsx` — дашборд.

Env (все опциональны, есть дефолты):
- `GEN_RUN_TIMEOUT_MS` (15 мин) — корневой дедлайн generation.
- `CLEANER_STEP_TIMEOUT_MS` (5 мин) / `DRAFTS_STEP_TIMEOUT_MS` (5 мин) / `JUDGE_STEP_TIMEOUT_MS` (5 мин) / `TITLE_STEP_TIMEOUT_MS` (5 мин) — дедлайны по шагам (`STEP_TIMEOUTS`).
- `EVAL_RUN_TIMEOUT_MS` (5 мин) — дедлайн eval judge.
- `PIPELINE_RUN_TIMEOUT_MS` (25 мин) — внешний кап SSE-стрима (всегда больше суммы внутренних).

## Преимущества

- ✅ Прогон в реальном времени, пошагово, с раскрытием каждого шага.
- ✅ Стоимость шага + итог из системы (`PipelineRun.costs` по шагам, включая частичные попытки упавших шагов; usage.cost, free → $0). Итог в БД не хранится — сумма на фронте.
- ✅ Cleaner v2 (diff + % + версия + maxTokens, без дампа промпта); Drafts (угол/пиллары/легенда); Judge (**2 раздельных сравнения**, метки `draft N`, winner/justification + версия, краткий summary микро-моделью + чистимый полный текст).
- ✅ Delete: карточка + БД (каскад), прерывание зависшего прогона.
- ✅ Копирование данных блока и всей карточки (в т.ч. в статичном снапшоте) + скачивание HTML-снапшота.
- ✅ Нет hydration mismatch и «вечного спиннера» (внутренние дедлайны: gen 15 мин + по шагам, eval 5 мин; внешний cap 25 мин + finalize).
- ✅ Бэкенд-изменения минимальны/аддитивны; схема БД и модели не тронуты.

---

## Приложение: как запускать без долгих задержек (мини-план)

Затык был не в коде judge, а в окружении (фоновые процессы убивались, Neon pooler рвал длинный COPY, 45с мало для промптов ~190k). Что помогло:

1. **Foreground-запуск** (обычный `bash` с большим `timeout`), не `background_process`.
2. **БД → Supabase pooler** (`...pooler.supabase.com:5432`, `sslmode=no-verify`) вместо Neon.
3. **`chatText` timeout = 120с** (45с мало).
4. **Primary deepseek + fallback glm** — теперь это дефолт реестра (`chunking`/`retrieve`), env-override больше не нужен.
5. **6 ретраев на якорь** с растущим backoff + `process.on('unhandledRejection'/'uncaughtException')`.
6. Для frontend-прогона: `PIPELINE_RUN_TIMEOUT_MS` (дефолт 25 мин) — внешний кап стрима; внутренние дедлайны: generation 15 мин (`GEN_RUN_TIMEOUT_MS`) + по шагам (`STEP_TIMEOUTS`: cleaner 5 / drafts 5 / judge 5 / title 5), eval 5 мин (`EVAL_RUN_TIMEOUT_MS`). Внешний кап (25 мин) больше суммы внутренних (eval 5 + generation 15 = 20 мин). Если что-то зависло — стрим сам закроется, карточку можно удалить.
