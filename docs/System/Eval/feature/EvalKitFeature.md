---

**Дата:** 01.12.2026
**Теги:** #features #eval #retrieval

---

## 1. Зачем

Retrieval собирает контекст-бандл (доноры + эталоны + факты + язык аудитории) для генерации постов, но не отвечает на вопрос «насколько бандл получился качественным». Раньше это проверялось глазами: смотреть composition/counters и читать весь контекст вручную — долго и невоспроизводимо.

EvalKit закрывает этот пробел: после сборки бандла прогоняет его через LLM-judge (4 шкалы 0–3 + composite) и фиксирует **один полный отчёт** — снимок воронки (composition/counters/truncated/trace) + оценки + разбор + стоимость. Отчёт пишется в файл и в БД одной строкой, чтобы можно было сравнивать прогоны и ловить деградацию. Всё под одним тумблером `EVAL_KIT_ENABLED`: выключено — не пишется вообще ничего.

## 2. Где/что уже было

Задача была не писать новую LLM-обвязку, а переиспользовать существующую:

- **Паттерн fallback-клиента** `chatJSONWithFallback` (primary → fallback) из `src/scripts/chunking/lib/llm/with-fallback.ts` — скопирован по форме, но с отдельным ключом.
- **Сетевой retry** `withRetry` / `RetryableError` / `isRetryableStatus` из `src/shared/lib/net/with-retry.ts` — переиспользован как есть.
- **Типы сообщений** `ChatMessage` / `ChatJSONOptions` из `src/scripts/chunking/lib/llm/types.ts` — импортируются, не дублируются.
- **Singleton Prisma** `src/db/prisma.ts` (driver adapter, Prisma 7) — переиспользован для записи.
- **Воронка retrieval** `retrieveBundle` + `BundleResult` + `Trace` — eval только читает их вывод, ничего не пересчитывает.
- **Zod** (уже в проекте) — для строгой схемы ответа judge.

Новый код — только сам eval-слой и одна таблица БД.

## 3. Реализация

### 3.1 Env + конфиг

Один тумблер управляет всей записью (файлы + БД). Отдельный ключ judge — чтобы не жечь основной бюджет.

```ts
// src/config/env.ts
const bool = (def: boolean) =>
  z.string().optional()
    .transform((v) => (v === undefined || v === "" ? def : !["false", "0", "no"].includes(v.trim().toLowerCase())));

// ...в схеме:
OPENROUTER_API_KEY_EVALKIT: z.string().optional(),
EVAL_KIT_ENABLED: bool(false),
```

```ts
// src/features/retrieval/eval/config.ts
export const JUDGE_MODEL = getCase("retrieve").primary.model;          // DeepSeek 1017 (реестр)
export const JUDGE_FALLBACK_MODEL = getCase("retrieve").fallback.model; // GLM 5.3 Flash (реестр)
export const JUDGE_PROMPT_VERSION = "retrieval-eval-judge-v2";
export const JUDGE_MAX_TOKENS = 6500;
export const JUDGE_ATTEMPTS = 3;        // сеть: primary retry
export const JUDGE_BACKOFF_MS = 1000;
export const JUDGE_VALIDATE_ATTEMPTS = 3; // zod-сверка
export const EVAL_RUN_TIMEOUT_MS = Number(process.env.EVAL_RUN_TIMEOUT_MS) || 5 * 60 * 1000; // корневой дедлайн judge
export const EVAL_REPORT_DIR = "docs/System/Retrieval/eval/report";
export function evalFileName(anchorId, date) { /* <id>.<YYYY-MM-DD_HH-mm-ss>.md */ }
```

### 3.2 Trace-флаг в воронке

При `EVAL_KIT_ENABLED` `retrieveBundle` собирает trace по 5 стадиям из уже готовых массивов (без пересчёта).

```ts
// src/features/retrieval/index.ts
const snap = (stage, items) => ({ stage, items: items.map((c) => ({ id: c.id, type: c.type, score: c.score })) });

if (input.trace) {
  result.trace = [
    snap("recallCore", core), snap("recallSpices", spices), snap("union", union),
    snap("dedup", deduped), snap("gate", afterGate), snap("mmr", mmr),
    snap("rerank", reranked), snap("cap", result.chunks),
  ];
}
```

### 3.3 Eval-клиент (отдельный ключ, fallback, cost)

```ts
// src/features/retrieval/eval/llm.ts
export async function evalChatJSON(messages, opts) {
  const apiKey = process.env.OPENROUTER_API_KEY_EVALKIT; // отдельный ключ
  // ... fetch → response_format: json_object, temperature 0
  const cost = typeof json.usage?.cost === "number" ? json.usage.cost : 0; // free → 0
  return { data: JSON.parse(stripFences(content)), cost };
}

export async function evalChatJSONWithFallback(messages, opts, deps) {
  // Провайдеры каждой модели — по одному (runProviderFallback, 15.12.2026):
  // пустой/не-JSON ответ провайдера -> следующий провайдер ТОЙ ЖЕ модели.
  try { /* primary: провайдеры по одному, внутри провайдера withRetry(3) на retryable */ return { data, model: JUDGE_MODEL, fallback: false, cost }; }
  catch (err) {
    // fallback-модель получает копию messages + контекст ошибки; у неё своя лесенка провайдеров
    const fallbackMessages = [...messages, { role: "user", content: `Основная модель ${JUDGE_MODEL} не ответила после перебора провайдеров: ${reason}. Выполни задачу и верни строго JSON.` }];
    return { data, model: JUDGE_FALLBACK_MODEL, fallback: true, cost };
  }
}
```

### 3.4 Judge (4 шкалы + reasoning, zod, ошибка в промпт)

Схема — **источник валидации и типа** `JudgeAnswer` (в `types.ts`):

```ts
// src/features/retrieval/eval/types.ts
export const judgeAnswerSchema = z.object({
  coherence: z.number().int().min(0).max(3),  // целостность вокруг якоря
  coverage:  z.number().int().min(0).max(3),  // полнота слоёв обвязки
  legibility:z.number().int().min(0).max(3),  // понятность ролей
  noise:     z.number().int().min(0).max(3),  // 3 = ЧИЩЕ (меньше near-dup)
  reasoning: z.object({ coherence: z.string(), coverage: z.string(), legibility: z.string(), noise: z.string() }),
});
export type JudgeAnswer = z.infer<typeof judgeAnswerSchema>;
```

```ts
// src/features/retrieval/eval/judge.ts
// withRetry — только сеть; тут — сверка zod. При невалиде ошибка уходит в следующий промпт.
for (let attempt = 1; attempt <= JUDGE_VALIDATE_ATTEMPTS; attempt++) {
  const messages = attempt === 1 ? base
    : [...base, { role: "user", content: `Прошлый ответ не прошёл схему: ${lastError}. Верни СТРОГО JSON.` }];
  const { data, model, fallback, cost } = await evalChatJSONWithFallback(messages, {}, deps);
  totalCost += cost;
  const checked = judgeAnswerSchema.safeParse(data);
  if (checked.success) return { answer: checked.data, model, fallback, cost: totalCost };
  lastError = checked.error.message;
}
throw new Error(`невалидный ответ после ${JUDGE_VALIDATE_ATTEMPTS} попыток: ${lastError}`);
```

### 3.5 Метрики

```ts
// src/features/retrieval/eval/metrics.ts
export function composite(s) { // среднее 4 шкал, без весов
  return [s.coherence, s.coverage, s.legibility, s.noise].reduce((a, b) => a + b, 0) / 4;
}
export function toMetrics(s) { return { ...s, composite: composite(s) }; }
```

### 3.6 Отчёт (один файл) + запись в БД (одна строка)

```ts
// src/features/retrieval/eval/report.ts
export function buildTrackerSnapshot(result, trace, date) {
  return { date: date.toISOString(), anchorId: result.anchor.id,
    composition: result.composition, counters: result.counters, truncated: result.truncated, trace };
}
export async function writeReport(snapshot, report, errorMsg?) { /* → EVAL_REPORT_DIR/<id>.<dt>.md, тихий skip */ }
```

```ts
// src/features/retrieval/eval/types.ts — чистый маппер (тестируется без БД)
export function toEvalRunRow(s, report, errorMsg?) {
  const base = { anchorId: s.anchorId, composition: s.composition, counters: s.counters,
    truncated: s.truncated, trace: s.trace, error: report ? false : true };
  if (!report) return { ...base, errorMsg: errorMsg ?? "unknown" };      // judge упал
  return { ...base, coherence: report.metrics.coherence, coverage: report.metrics.coverage,
    legibility: report.metrics.legibility, noise: report.metrics.noise, composite: report.metrics.composite,
    reasoning: report.reasoning, judgeModel: report.judgeModel, promptVersion: report.promptVersion, cost: report.cost };
}
```

```ts
// src/features/retrieval/eval/db.ts — best-effort, не роняет retrieve
export async function saveEvalRun(snapshot, report, errorMsg?) {
  try { await prisma.evalRun.create({ data: toEvalRunRow(snapshot, report, errorMsg) }); }
  catch (e) { console.error(`[eval] db write failed: ${e.message}`); }
}
```

### 3.7 Оркестратор (единственный гейт + одна запись)

```ts
// src/features/retrieval/eval/index.ts
export async function evalRetrieve(result, trace = null, deps = {}, opts = {}) {
  // Гейт: выключено и не форсировано → тихий skip. Pipeline зовёт с { force: true, pipelineRunId }.
  if (!config.EVAL_KIT_ENABLED && !opts.force) return null;
  const snapshot = buildTrackerSnapshot(result, trace, new Date());

  let report = null, judgeError = null;
  try { const j = await judgeBundle(result, trace, deps);
    report = { tracker: snapshot, metrics: toMetrics(j.answer), reasoning: j.answer.reasoning,
      judgeModel: j.model, promptVersion: JUDGE_PROMPT_VERSION, cost: j.cost }; }
  catch (e) { judgeError = e.message; console.error(`[eval] bundle judge failed: ${judgeError}`); }

  const reportPath = await writeReport(snapshot, report, judgeError ?? undefined); // файл
  await saveEvalRun(snapshot, report, judgeError ?? undefined, opts.pipelineRunId); // БД (одна строка)
  return report ? { ok: true,  metrics: report.metrics, ... } : { ok: false, error: judgeError, ... };
}
```

### 3.8 Схема БД (одна таблица, без типа/enum)

```prisma
// prisma/schema.prisma
model EvalRun {
  id            String   @id @default(cuid())
  pipelineRunId String?  @unique          // FK на PipelineRun (каскад)
  createdAt     DateTime @default(now())
  // снимок
  anchorId String?  composition Json?  counters Json?  truncated Boolean?  trace Json?  proxy Json?
  // оценки judge (null при сбое)
  coherence Int?  coverage Int?  legibility Int?  noise Int?  composite Float?
  reasoning Json?  judgeModel String?  promptVersion String?  cost Float?
  error Boolean @default(false)  errorMsg String?
  run PipelineRun? @relation(fields: [pipelineRunId], references: [id], onDelete: Cascade)
  @@index([anchorId, createdAt])  @@index([createdAt])
}
```

### 3.9 CLI-встраивание

```ts
// src/features/retrieval/run.ts
const result = await retrieveBundle({ anchorId, trace: config.EVAL_KIT_ENABLED });
// ...печать composition/counters/context...
const evalResult = await evalRetrieve(result, result.trace ?? null); // null → тихо
if (evalResult) { /* печать 5 метрик + report: <путь> или judge failed */ }
```

Что **не тронуто**: шаги воронки (recall/fusion/depletion/mmr/rerank/spices/assemble), их типы и логика скоринга — eval только читает `BundleResult` + `trace`.

## 4. UI

Не применимо — точка входа CLI (`npm run retrieve <anchorId>`), UI нет.

## 5. Поток данных

```
npm run retrieve <id>↓
retrieveBundle({trace: EVAL_KIT_ENABLED}) → BundleResult{context, composition, counters, truncated, trace?}↓
evalRetrieve(result, trace)↓
  ├─ EVAL_KIT_ENABLED=false → return null (тихий skip)↓
  └─ true↓
     buildTrackerSnapshot(result, trace, date) → TrackerSnapshot↓
     judgeBundle(result, trace)↓
       buildJudgeMessages(context + composition + counters + truncated + trace)↓
       evalChatJSONWithFallback (primary deepseek → fallback glm, ключ EVALKIT)↓
       judgeAnswerSchema.safeParse → {4 шкалы, reasoning} | повтор с текстом ошибки↓
     toMetrics → {4 шкалы, composite}↓
     writeReport(snapshot, report|err) → docs/.../eval/report/<id>.<dt>.md↓
     saveEvalRun → toEvalRunRow → prisma.evalRun.create (одна строка)↓
  return EvalResult{ok, metrics, reasoning, judgeModel, error, reportPath}↓
run.ts печатает 5 метрик + report: <путь>
```

Основные функции:
- `retrieveBundle(input, deps?)` — собирает бандл; при `trace` добавляет 5 снапшотов (id/type/score).
- `evalRetrieve(result, trace?, deps?)` — гейт + оркестрация; возвращает `EvalResult | null`.
- `judgeBundle(result, trace, deps?)` — строит промпт, гоняет judge до `JUDGE_VALIDATE_ATTEMPTS`, возвращает `{answer, model, fallback, cost}`.
- `evalChatJSONWithFallback` — primary/fallback + retry + cost.
- `buildTrackerSnapshot` / `writeReport` — снимок и файл-отчёт.
- `toEvalRunRow` / `saveEvalRun` — маппер и запись одной строки.

## 6. Почему так, а не иначе

1. **Один тип `EvalRun`, одна строка, один файл** вместо пары tracker/final: final и так строится на полном трекинге (весь снимок уходит в judge), разделение давало дублирование и «несвязанные» строки. Теперь один прогон = одна запись.
2. **Единственный гейт `EVAL_KIT_ENABLED` внутри `evalRetrieve`** (а не в run.ts): система сама решает, писать ли; при `false` — `null` и тишина, никаких фейковых ошибок.
3. **Сбой judge не роняет retrieve**: снимок пишется всегда, метрики = null, `error=true` + `errorMsg` — для отладки (в БД видно, упал ли judge и почему).
4. **Отдельный ключ `OPENROUTER_API_KEY_EVALKIT`**: деньги judge не смешиваются с основным бюджетом; `cost` = 0 у free-моделей, у платных — из `usage.cost`.
5. **Ошибка zod → в промпт**: `withRetry` умеет только сеть; при невалиде модели нужен текст ошибки, иначе она не понимает, что чинить.
6. **Best-effort запись** (файлы/БД в try/catch): недоступная папка или сбой БД логируются, но retrieval не падает.

## Преимущества

- ✅ Один прогон — одна строка `EvalRun` и один файл-отчёт (без дублей и join'ов).
- ✅ Полная картина: снимок воронки + 4 шкалы + composite + разбор + cost в одной записи.
- ✅ Единый тумблер `EVAL_KIT_ENABLED`: выключено — не пишется ничего.
- ✅ Сбой judge не ломает retrieval: снимок остаётся, ошибка зафиксирована.
- ✅ Переиспользованы retry/fallback/Prisma/типы — нового LLM-кода почти нет.
- ✅ `cost` под контролем (отдельный ключ, free → 0).
