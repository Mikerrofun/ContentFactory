---

**Дата:** 09.12.2026
**Теги:** #features #pipeline #costs

---

## 1. Зачем

Цена прогона жила только в SSE-событиях: бэкенд клал `cost` в каждое событие и `totalCost` в `done`, фронт накапливал сумму в памяти. Обрыв стрима или перезагрузка страницы — цена потеряна, в БД её нет, пересчитать нечего. CLI-прогон без SSE-слушателя цену не записывал вовсе. Плюс невалидные попытки моделей (мусорный JSON у judge, заголовок >60 у title) стоили денег, но в `judged.cost`/`titleOut.cost` не попадали — в итог не считались.

## 2. Где/что уже было

Задача была **не писать систему учёта заново**, а переиспользовать готовое:

- `usage.cost` уже парсился из ответа OpenRouter (`chat-types.ts` → `ChatResult.cost`);
- tracked-обёртки уже были у cleaner и drafts в `runGeneration`;
- `EvalResult.cost` уже возвращался из eval (только терялся при сбое judge);
- `PipelineRun` уже создавался в начале прогона и обновлялся по шагам — по тому же паттерну пишется цена;
- роут `POST/DELETE /api/pipeline/run` уже существовал — `GET` встал третьим хендлером в тот же файл.

Новый код не писался с нуля: добавлено поле в схему, одна функция записи, tracked-обёртки для judge/title и GET-эндпоинт. Логика шагов (ветки, ретраи, парсинг вердиктов) не изменилась.

## 3. Реализация

### 3.1 Схема и запись

```prisma
// prisma/schema.prisma
model PipelineRun {
  costs Json?  // {"eval":..,"cleaned":..,"drafts":..,"judge":..,"title":..}
}
```

Миграция `20261209211200_add_pipeline_run_costs` — `ALTER TABLE "PipelineRun" ADD COLUMN "costs" JSONB`. Nullable без DEFAULT: старые прогоны остаются с `NULL` (= `{}` при чтении). Итог в БД не храним.

```ts
// src/features/pipeline/lib/pipeline-run.ts
// recordPipelineRunCost(id, step, cost): мерджит один шаг в Json. Вход: runId + CostStep + сумма шага.
// Выход: void. Нет прогона / невалидная цена — тихий return (как updatePipelineRun), прогон не падает.
export async function recordPipelineRunCost(id: string, step: CostStep, cost: number): Promise<void> {
  if (!Number.isFinite(cost) || cost < 0) return;
  const row = await prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } });
  if (!row) { console.warn(`PipelineRun ${id} не найден`); return; }
  const next = { ...normalizeStepCosts(row.costs), [step]: cost };
  await prisma.pipelineRun.update({ where: { id }, data: { costs: next, updatedAt: new Date() } });
}
```

`normalizeStepCosts(raw)` — сырой Json из БД → чистый `Partial<Record<CostStep, number>>`: null/массив/мусор → `{}`, отрицательные и NaN отбрасываются. Шаги прогона последовательны, поэтому read-modify-write без транзакции безопасен.

### 3.2 Pipeline: цена eval + проброс в Generation

`runPipeline(pillar, deps, anchorOverride?)` — оркестратор прогона. Принимает DI-зависимости (retrieve/eval/runGeneration/recordCost/onEvent...), возвращает `PipelineOutput` (id поста + anchorId + pillar + topic/format + result). Цена eval пишется сразу после шага — включая частичную при сбое judge (`ok=false` + `cost>0`):

```ts
// src/features/pipeline/index.ts
const recordCost = deps.recordCost ?? recordPipelineRunCost;
if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
const gen = await makeGeneration({ pipelineRunId: runId, /* ... */ },
  { chat: deps.chat, onEvent: emit, recordCost: (step, cost) => recordCost(runId, step, cost) });
```

Аккумулятор `totalCost` в `emit` удалён: наблюдатель событий цену больше не считает, только форвардит события.

### 3.3 Generation: tracked-обёртки и частичная цена

`runGeneration(input, deps)` — G1..G7. Вход: пиллар/якорь/бандл(+trace/evalResult). Выход: `{generatedPostId, title, body, model, fallback}`. Внутри — три цены:

- `trackCost(step)(cost)` — копит `usage.cost` в `partialCosts` по факту каждого вызова модели;
- `recordCostOnce(step, cost)` — идемпотентная запись в систему: повторный вызов для того же шага — no-op (успешная запись, затем catch). Сбой самой записи логируется и не маскирует исходную ошибку.

Отдельной переменной «активный шаг» нет: `partialCosts` — единственный источник (в нём лежат только шаги, где уже были вызовы), а `recordCostOnce` уже записанные шаги пропускает. Статус шага в БД (`GeneratedPost.status`) — другое: персистентный статус поста для UI, к учёту цены не относится.

```ts
// src/features/generation/Generation/index.ts
const partialCosts: Partial<Record<CostStep, number>> = {};
const trackedJudge: ChatFn = async (m) => { const r = await chatJudge(m); trackCost("judge")(r.cost ?? 0); return r; };
const judged = await withStepDeadline("judge", STEP_TIMEOUTS.judge, signal, async (sig) => doJudge(flow.drafts!, trackedJudge));
// max: tracked видит невалидные попытки, judged.cost страхует DI-judge без chat-вызовов.
await recordCostOnce("judge", Math.max(partialCosts.judge ?? 0, judged.cost));
```

```ts
// src/features/generation/Generation/index.ts — catch: частичная цена до rethrow
for (const [step, cost] of Object.entries(partialCosts) as Array<[CostStep, number]>) {
  await recordCostOnce(step, cost).catch((ce) => {
    console.error(`[generation] не удалось записать частичную цену шага ${step}: ${(ce as Error).message}`);
  });
}
```

catch пишет накопленную (частичную) цену, затем `status=failed` и rethrow — прогон падает как раньше, но потраченное не теряется.

### 3.4 Eval: частичная цена упавшего judge

```ts
// src/features/retrieval/eval/judge.ts
// judgeBundle при исчерпании попыток клеит сумму потраченного к ошибке —
// иначе evalRetrieve при catch её потеряет (там нет результата).
err.cost = totalCost;
throw err;
```

`evalRetrieve` читает `err.cost` в catch → `EvalResult.cost = partialCost` при `ok=false` (в БД `EvalRun.cost` при этом не пишем — нет успешного отчёта). Pipeline пишет эту сумму в `PipelineRun.costs.eval`.

### 3.5 GET-эндпоинт

```ts
// src/app/api/pipeline/run/route.ts
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id обязателен" }, { status: 400 });
  const row = await prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } });
  return Response.json({ costs: normalizeStepCosts(row?.costs) }); // нет прогона/старый → {}
}
```

Отдельного total нет — фронт суммирует сам. Не найден — не 404: дашборд просто покажет «—».

## 4. UI

Цена берётся не из события, а из стора (`RunState.costs`), куда её кладёт `setRunCosts` после GET:

```ts
// src/features/pipeline-run/api/costs.ts
// fetchRunCosts(runId): GET /api/pipeline/run?id= → {costs} → setRunCosts в стор. Ошибки сети глотаем.
export async function fetchRunCosts(runId: string): Promise<void> {
  try {
    const res = await fetch(`/api/pipeline/run?id=${encodeURIComponent(runId)}`);
    if (!res.ok) return;
    setRunCosts(runId, normalizeCosts((await res.json())?.costs));
  } catch { /* оставляем прежние costs */ }
}
```

- `model/store.ts`: `setRunCosts(runId, costs)` — иммутабельный апдейт `runs[runId].costs`; нет прогона — no-op.
- `api/sse.ts`: после каждого SSE-события (кроме служебного `runId="run"`) — `void fetchRunCosts(evt.runId)`.
- `config/index.ts`: `sumStepCosts(costs)` — сумма по шагам; итог карточки и дашборда считается на фронте.
- `ui/RunCard.tsx`: цена шага — `run.costs[stepId]`; bundle/assembled/final не тарифицируются → «—».
- `ui/StepBlock.tsx`: prop `cost: number | undefined` + `formatCost` (free → `$0`).

## 5. Поток данных

```
Клик «Запустить»↓RunLauncher.start() → startRuns(input, {onEvent: upsert})↓POST /api/pipeline/run (SSE)↓route: runPipeline(pillar, {onEvent: forward})↓createPipelineRun → PipelineRun(pending)↓retrieve → bundle-событие↓evalRetrieve параллельно со сборкой промпта (промис в cleaner) → recordPipelineRunCost(runId,"eval",cost) → PipelineRun.costs↓runGeneration({...}, {onEvent: emit, recordCost})↓G2 cleaner tracked → recordCostOnce("cleaned")↓G3 drafts tracked → recordCostOnce("drafts")↓G4/G5 judge tracked → recordCostOnce("judge")↓G6 title tracked → recordCostOnce("title")↓шаг упал → catch: recordCostOnce по partialCosts → rethrow↓SSE data: (без цены) → upsert + fetchRunCosts(runId)↓GET ?id= → {costs} → setRunCosts↓RunCard/StepBlock: цена шага из run.costs, итог sumStepCosts
```

Ключевые стыки: `recordCost` — единственный канал записи цены (pipeline→Generation, eval→pipeline); `err.cost` — канал частичной цены eval; `GET ?id=` — единственный канал чтения на фронте.

## 6. Почему так, а не иначе

1. **Json на PipelineRun, а не отдельная таблица/колонки.** Шагов пять, структура плоская, читается одним `findUnique`. Отдельные колонки — миграция на каждый новый шаг; таблица — джойн ради пяти чисел.
2. **Итог не храним.** Сумма — производная от шагов; хранить её = риск рассинхрона при частичных записях. Фронт суммирует из `costs` за O(шагов).
3. **Цена вне событий.** События — про отображение шагов; цена нужна и без SSE (CLI, тесты, рестарт). Запись в БД по шагам переживает обрыв стрима.
4. **Tracked-обёртки + `max(tracked, returned)`.** `judged.cost`/`titleOut.cost` видят только успешные вызовы; tracked видит факт по каждому `usage.cost`. `max` — страховка для DI-реализаций без chat, чтобы не занизить цену до 0.
5. **Частичная цена через catch и `err.cost`, а не через результат.** Упавший шаг результата не возвращает — писать нечего, кроме накопленного. `recordCostOnce` идемпотентна: успешная запись шага catch не дублирует.

## Преимущества

- ✅ Цена прогона переживает обрыв SSE и перезагрузку страницы — она в БД, а не в памяти фронта
- ✅ Частичная цена учитывается: невалидные попытки judge/title и упавшие шаги не теряют потраченное
- ✅ CLI-прогон без SSE-слушателя тоже пишет цену — единый путь записи
- ✅ События чище: контракт без `cost/totalCost`, фронт не считает аккумулятор
- ✅ Фронт читает цену самым простым способом — одним GET после события, без подписок на стрим цены
- ✅ Старые прогоны без поля не ломаются: `costs=null` → `{}` → «—» в UI
