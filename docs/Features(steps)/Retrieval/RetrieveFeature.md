---

**Дата:** 29.11.2026
**Теги:** #features #retrieval #rag

---

## 1. Зачем

Раньше «входом» в генерацию был текст-запрос, который надо было отдельно классифицировать. В новой схеме **якорь — это готовый чанк ядра** (`case`/`knowledge`), отдельная строка-вход не нужна: тема берётся из полей якоря (`topic`/`pillar`/`fearClosed`/…). Нужно собрать **бандл контекста вокруг якоря** за один вызов: ядро (фактурные соседи) + обвязка (эталон стиля, морф-шаблон, факты-гарды, язык аудитории), уложившись в бюджет и не таща мусор.

Ключевая идея — **два тракта**: ядро (`case`/`knowledge`) идёт через воронку `vector → RRF → depletion → MMR → rerank`; специи (`fact`/`best`/`swipe`/`audience`) добираются по метаданным **и семантике** и **минуют ядро** (в RRF/ядро не сливаются). Это v1: без FTS, без записи бандла в БД, без джокеров — результат возвращается объектом.

## 2. Где/что уже было

Задача была **не писать новую инфраструктуру, а переиспользовать существующую** и добавить один изолированный FSD-модуль `src/features/retrieval/`.

Переиспользовано как есть:

```ts
// src/features/retrieval/lib/retry.ts
export { withRetry, RetryableError, isRetryableStatus, isRetryableError } from "@/shared/lib/net/with-retry";
export type { WithRetryOptions } from "@/shared/lib/net/with-retry";
```

```ts
// src/features/retrieval/lib/prisma.ts
export { prisma } from "@/db/prisma";
```

```ts
// src/features/retrieval/config/models.config.ts
import { config } from "@/config/env";
export const EMBED = { model: config.EMBEDDING_MODEL, inputType: config.EMBEDDING_INPUT_TYPE, dims: config.EMBEDDING_DIM } as const;
export const RERANK = { model: "cohere/rerank-5-fast", baseUrl: config.OPENROUTER_BASE_URL, apiKeyEnv: "OPENROUTER_API_KEY" } as const;
```

- `src/scripts/chunking/lib/embed/*` — образец SQL к `chunkEmbedding` (каст `::vector`). Вектор якоря/специй **читаем из БД, не пересчитываем**.
- `src/scripts/chunking/lib/llm/*` — образец rerank-клиента (тот же транспорт, `RetryableError`/`isRetryableStatus`).

Новый код — только модуль retrieval. Схема БД **не менялась**; миграция данных — `UPDATE "Chunk" SET "depletion"=0` (одна, применена).

## 3. Реализация

### 3.0 Структура (FSD)

```
src/features/retrieval/
  index.ts            # оркестратор: retrieveBundle() — единственное место с порядком шагов
  run.ts              # CLI: npm run retrieve [anchorId] → бандл в консоль (в БД не пишет)
  config/  types/  lib/
  steps/  anchor/ profile/ recall/ fusion/ depletion/ mmr/ rerank/ spices/ assemble/
```

**Правило:** шаги не импортируют друг друга — порядок знает только `index.ts`. Типизация — в `types/`, константы — в `config/`.

### 3.1 Контракт и роли

```ts
// src/features/retrieval/types/retrieval.types.ts
export interface BundleResult {
  context: string; chunks: ContextChunk[]; composition: Composition;
  counters: Counters; truncated: boolean; anchor: { id: string; profile: AnchorProfile };
}
export type Role = "anchor" | "donor" | "case_proof" | "best" | "swipe" | "fact" | "audience";
```

Приоритет ролей (меньше — главнее). **Статика (best/swipe/fact) выше исчерпываемого case; knowledge-донор — субстанция, высоко:**

```ts
// src/features/retrieval/config/roles.config.ts
export const ROLE_PRIORITY: Record<Role, number> = {
  anchor: 0, donor: 1, best: 2, fact: 3, swipe: 4, case_proof: 5, audience: 6,
};
```

Роль присваивается **по типу** (не по «попал в 8»): `knowledge → donor` (высоко), `case → case_proof` (низко, исчерпываемое). `case_proof` — подвыбор case-соседей по пересечению `fearClosed` (2-3, идут первыми среди case).

### 3.2 Шаг 0 — Профиль якоря

Читает из `Chunk` поля + `text` + `chunkEmbedding` (вектор нужен recall и семантике специй):

```ts
// src/features/retrieval/steps/profile/profile.ts
export async function buildProfile(anchorId: string): Promise<AnchorProfile> {
  const rows = await prisma.$queryRaw<ProfileRow[]>`
    SELECT id, type, text, topic, pillar, "sScheme", "closingType", format,
           "fearClosed", markers, emotion, depletion, "chunkEmbedding"::text AS embedding
    FROM "Chunk" WHERE id = ${anchorId}`;
  // …маппинг; якорь обязан быть case/knowledge…
}
```

### 3.2a Выбор якоря по depletion

Якорь ищется **взвешенно-случайно по `(1−depletion)^α`** из ядра (case/knowledge): свежий → выше шанс, исчерпанный → ниже; все 0 → равномерно.

```ts
// src/features/retrieval/steps/anchor/anchor.ts
export async function pickAnchor(alpha = FRESH_ALPHA): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ id: string; depletion: number }>>`
    SELECT id, depletion FROM "Chunk" WHERE type IN ('case', 'knowledge')`;
  const weights = rows.map((r) => Math.pow(1 - r.depletion, alpha));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return rows[Math.floor(Math.random() * rows.length)].id; // всё исчерпано → равномерно
  let r = Math.random() * total;
  for (let i = 0; i < rows.length; i += 1) { r -= weights[i]; if (r <= 0) return rows[i].id; }
  return rows[rows.length - 1].id;
}
```

CLI: без аргумента → `pickAnchor()`, с аргументом → конкретный id (детерминизм/смоук).

### 3.3 Шаг 1 — Vector recall (только ядро)

Вектор якоря — из `profile.embedding` (не пересчитываем). Косинус к ядру через pgvector `<=>`, `score = 1 − (anchor <=> cand)`, ворота `≥0.55`, `K≈120`.

```ts
// src/features/retrieval/steps/recall/recall.ts
const literal = `[${profile.embedding!.join(",")}]`;
const rows = await prisma.$queryRaw<RecallRow[]>`
  SELECT …, "chunkEmbedding"::text AS embedding,
         1 - ("chunkEmbedding" <=> ${literal}::vector) AS score
  FROM "Chunk"
  WHERE type IN ('case', 'knowledge') AND "chunkEmbedding" IS NOT NULL
    AND 1 - ("chunkEmbedding" <=> ${literal}::vector) >= ${RECALL_GATE}
  ORDER BY score DESC LIMIT ${RECALL_K}`;
```

### 3.4 Шаг 2 — Честный RRF

Приоры нормируются **по применимым к типу измерениям** (взвешенное среднее, не сумма) — knowledge без pillar/scheme/fear не «проваливается» за пустые поля.

```ts
// src/features/retrieval/steps/fusion/fusion.ts
function applicableDims(anchor, cand) {
  const dims = [{ w: RRF_WEIGHTS.type, value: matchType(anchor, cand) }];
  if (anchor.pillar && cand.pillar) dims.push({ w: RRF_WEIGHTS.pillar, value: matchPillar(anchor, cand) });
  if ((anchor.sScheme && cand.sScheme) || (anchor.closingType && cand.closingType) || (anchor.format && cand.format))
    dims.push({ w: RRF_WEIGHTS.scheme, value: matchScheme(anchor, cand) });
  if (anchor.fearClosed.length && (cand.fearClosed?.length ?? 0) > 0)
    dims.push({ w: RRF_WEIGHTS.fear, value: matchFear(anchor, cand) });
  if (anchor.topic && cand.topic) dims.push({ w: RRF_WEIGHTS.topic, value: matchTopic(anchor, cand) });
  return dims;
}
export function rrfScore(rank, anchor, cand) {
  const base = 1 / (RRF_K + rank);
  const dims = applicableDims(anchor, cand);
  const wsum = dims.reduce((s, d) => s + d.w, 0);
  const prior = wsum > 0 ? dims.reduce((s, d) => s + d.w * d.value, 0) / wsum : 0; // 0..1
  const fresh = RRF_WEIGHTS.fresh * Math.pow(1 - cand.depletion, FRESH_ALPHA);
  return base * (1 + PRIOR_K * prior) + fresh;
}
```

`base` (embedding-ранг) отдельно, приоры только усиливают в `(1+PRIOR_K·prior)`. Плюс **мягкая квота knowledge 3-5 из 8** (в оркестраторе, `enforceKnowledgeQuota`) — фактический костяк не вытесняется кейсами.

### 3.5–3.6 Depletion и MMR

```ts
// src/features/retrieval/steps/depletion/depletion.ts
export function filterDepletion(cands) { return cands.filter((c) => c.depletion <= DEPLETION_TAU); } // τ=0.7
```

```ts
// src/features/retrieval/steps/mmr/mmr.ts — λ·relevance − (1−λ)·max_sim(к выбранным), λ=0.7 → ~12
```

### 3.7 Шаг 5 — Rerank ядра (toggle + degrade)

`cohere/rerank-5-fast` (OpenRouter `/rerank`), только ядро. Упал/выключен → порядок RRF. `deps` — для теста degrade.

```ts
// src/features/retrieval/steps/rerank/rerank.ts
if (!enabled) return fallback;                       // MVP toggle off
try { /* withRetry(rerank) → sort by relevance_score → top RERANK_OUT */ }
catch { return fallback; }                            // degrade
```

### 3.8 Шаг 6 — Специи: метаданные + семантика (best/swipe/fact), audience — нет

Для `best/swipe/fact` — recall по `chunkEmbedding` якоря (векторы уже есть) → blend → общий rerank → cap. `audience` — без вектора (fear/дефолт).

```ts
// src/features/retrieval/steps/spices/spices.ts
function semanticScore(profile, c) {
  if (!profile.embedding || !c.embedding) return 0;
  return Math.max(0, Math.min(1, cosine(profile.embedding, c.embedding)));
}
function blendScore(profile, c, metadata) {
  const b = profile.type === "knowledge" ? SPICE_SEMANTIC.blend.knowledge   // semantic 0.75 / meta 0.25
                                        : SPICE_SEMANTIC.blend.case;        // semantic 0.40 / meta 0.60
  return b.semantic * semanticScore(profile, c) + b.metadata * metadata;
}
// selectBest/selectSwipe/selectFact: rows c "chunkEmbedding" → blendScore → sort → slice(topN[type])
// rerankSpices: один общий rerank по best+swipe+fact (docs обрезаны до rerankDocChars), degrade → blend-порядок
// takeTop: после rerank → rerankOut[type]
```

Числа (`config`): topN `best 20 / swipe 20 / fact 25`; rerankOut `best 5 / swipe 3 / fact 15`; `fact` cap = 15. Метаданные-скоринг — `spices.score.ts` (`scoreBest/scoreSwipe/scoreFact`, чистые, тестируемые). `case_proof` — пересечение `fearClosed` с якорем, 2-3 из доноров.

### 3.9 Шаг 7 — Assemble (бюджет 50k)

`js-tiktoken` (`encodingForModel("gpt-4o")`), бюджет **50000 токенов только на бандл** (система/правила/гард — отдельно). Порядок — по приоритету ролей (best выше case), затем по скору. Атомарно: не влезает — блок отбрасывается целиком, `truncated`.

```ts
// src/features/retrieval/steps/assemble/assemble.ts
const role: Role = d.type === "case" ? "case_proof" : "donor"; // роль по типу
// sort: ROLE_PRIORITY → case_proof-доказательства вперёд → score
if (unit.role !== "anchor" && used + tokens > BUDGET_TOKENS) { truncated = true; continue; }
```

Рендер: `swipe` — `text` + `structure`/`patternsToBorrow`/`doNotCopy`; `best` — `text`; `fact` — `text`+`allowedContext`/`forbidden`; `audience` — фразы; `donor`/`case_proof` — `text`.

### 3.10 Оркестратор и CLI

```ts
// src/features/retrieval/index.ts
export async function retrieveBundle(input: BundleInput): Promise<BundleResult> {
  const profile = await buildProfile(input.anchorId);
  const recall = await recallCore(profile);
  const fused = fuseRRF(recall, profile);
  const survived = filterDepletion(fused);
  const mmr = selectMMR(survived);
  const reranked = await rerankCore(profile.text, mmr);
  const donors = enforceKnowledgeQuota(reranked, mmr);          // knowledge 3-5 из 8
  const { spices, caseProofIds } = await collectSpices(profile, donors);
  return assembleBundle({ profile, donors, caseProofIds, spices, counters });
}
```

```ts
// src/features/retrieval/run.ts
const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
const anchorId = arg ?? (await pickAnchor());
```

### 3.11 Что НЕ тронуто / данные

- Схема БД — без миграции (все поля `Chunk` уже есть). Применена только миграция данных `depletion=0`.
- `embed.ts`/`lib/embed/*` — без правок (векторы читаем).
- `case/load.ts` — `create` теперь `depletion: 0` (было 1.0).
- `knowledge` facts — зафиксировано `FACTS_MIN=MAX=5` (было 3-7), перегенерировано (3 чанка).
- Запись бандла в БД, FTS, джокеры, swipe-cooldown — вне MVP.

## 4. UI (если применимо)

Не применимо — CLI/бэкенд. Точка входа: `npm run retrieve [anchorId]`.

## 5. Поток данных

```
npm run retrieve [KNOW-0001]
↓
run.ts: anchorId = arg ?? pickAnchor()  (взвешенно по (1−depletion)^α)
↓
buildProfile(anchorId) → SELECT Chunk (+chunkEmbedding) → AnchorProfile
↓
recallCore(profile) → косинус profile.embedding к ядру, ≥0.55 → ScoredChunk[] (топ-120, +embedding)
↓
fuseRRF → rrfScore = base·(1+PRIOR_K·prior) + fresh (prior — среднее по применимым полям) → топ-50
↓
filterDepletion(≤0.7) → selectMMR → ~12 → rerankCore → 8 → enforceKnowledgeQuota → 8 доноров
↓
collectSpices(profile, donors):
   best/swipe/fact: recall по chunkEmbedding → blend(semantic+metadata) → общий rerank → takeTop(cap)
   audience: fearType/дефолт (без вектора)
   case_proof: 2-3 case-донора по fearClosed
↓
assembleBundle → секции по приоритету ролей (best выше case), атомарный дроп по бюджету 50k
↓
stdout: composition / counters / context (в БД не пишем)
```

Основные функции (вход → выход → зачем):

- `pickAnchor()` → `id` — якорь по свежести.
- `buildProfile(id)` → `AnchorProfile` (+embedding) — «запрос».
- `recallCore(profile)` → `ScoredChunk[]` — соседи по embedding.
- `fuseRRF(recall, anchor)` → `ScoredChunk[]` — честный многомерный рейтинг.
- `filterDepletion` / `selectMMR` → `ScoredChunk[]` — отсев/разнообразие.
- `rerankCore(text, cands, deps?)` → `ScoredChunk[]` — точный порядок ядра (degrade).
- `collectSpices(profile, donors)` → `{ spices, caseProofIds }` — обвязка (метаданные+семантика).
- `assembleBundle(params)` → `BundleResult` — текст + состав + след воронки.

## 6. Почему так, а не иначе

1. **Два тракта.** Ядро — воронка; специи — метаданные+семантика, минуя ядро. Rerank ядра не режет факты/аудиторию.
2. **Честный RRF.** Приоры — среднее по применимым полям, база отдельно; иначе case с большим числом заполненных полей всегда бьёт knowledge.
3. **Роль по типу, не по «попал в 8».** case (исчерпываемый) всегда низко; best/fact (статика) выше.
4. **Якорь по depletion.** Свежий чанк带锚 чаще; бэкфилл `depletion=0` единообразен.
5. **Семантика специй.** У knowledge нет pillar — без вектора best/fact не отбирались; для knowledge semantic основной, для case — бленд с метаданными. audience — без вектора (сырой язык).
6. **Rerank с degrade + toggle.** Падение не роняет бандл.
7. **Атомарный бюджет 50k.** Качество > цена; блок не режется, `truncated` честно сигналит.

## Преимущества

- ✅ Один вызов → бандл + `composition`/`counters`/`truncated`.
- ✅ Честный RRF: knowledge и case сравнимы, квота 3-5 удерживает фактический костяк.
- ✅ Роли по типу: статика (best/fact/swipe) выше исчерпываемого case.
- ✅ Семантический тракт специй (best/swipe/fact) — работает и для knowledge-якоря; audience без шума.
- ✅ Полное переиспользование `withRetry`/`prisma`/`env`/`embed`-store; новых зависимостей, кроме `js-tiktoken`.
- ✅ FSD: шаги изолированы, порядок только в `index.ts`; типы/константы разнесены.
- ✅ Отказоустойчивость: rerank degrade, `withRetry`, env-ошибка с именем; тесты на чистые функции + degrade.