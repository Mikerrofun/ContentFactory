---
**Дата:** 02.12.2026
**Теги:** #features #retrieval #v6

---

# Retrieval v6 — архитектура и реализация

Большая подробная дока по версии 6 воронки retrieval. Объясняет, **зачем** пришли к единому пулу, **как** устроена архитектура, **как именно считаются очки** (rel/prior/fresh, гарды, примеры), **как работает каждый шаг**, как связаны eval/proxy/БД, и **как это повлияло** на качество (пример KNOW-0007: v5 → v6).

> Документация-flow (`flowState.md`) обновляется отдельно после рефакторинга. Здесь — фича-описание реализации.

---

## 1. Зачем

v5 собирала бандл **двумя параллельными воронками**:
- **ядро** (knowledge/case): recall → честный RRF → depletion → MMR → rerank → donors;
- **специи** (best/swipe/fact/audience): свой recall + sem-гейт + свой rrfScore + свой rerank + свои cap'ы.

Слияние было только в `assemble`. Это давало **структурную грязь**:
- разные гейты/пороги/rerank/cap'ы в двух ветках → дублирование логики;
- кросс-типовые near-dup (факт из ядра ≈ факт-специя) не ловились;
- `factEmbeddings` (атомарные факты) вообще не участвовали.

**Цель v6:** факты используются **только на шаге 1** (отбор лучшего ядра), дальше — **единый пул** и общие шаги: один скорер 0..1, один дедуп, один гейт, один MMR, один rerank (только best/swipe), cap, assemble.

---

## 2. Что изменилось (v5 → v6)

| Ось | v5 | v6 |
|---|---|---|
| Треки | 2 раздельные (ядро / специи) | **1 пул** после шага 1–2 |
| Факты | «будущее», не участвуют | только шаг 1 (отбор ядра) |
| Скор | честный RRF (rank-base + приоры) | **единый бленд 0..1** (rel/prior/fresh) |
| Дедуп | только `id` в assemble + MMR | **шаг 4**: 3 канала (chunk/fact/текст) |
| Гейт | recall-гейт ядра + sem-гейт специй | **единый гейт на `rel`** (шаг 5) |
| MMR | только ядро | один по всему embedding-пулу + floor |
| Rerank | ядро + best/swipe | **slot-preserving**, только core+best/swipe |
| Cap | в spices | **в конце** (assemble) + роли + бюджет |
| audience | 1 фраза/чанк | 1 чанк ≈ 3 фразы (пере-нарезка) |
| case_proof | был | **убран** (case → donor) |

---

## 2.1 Новое в v6 — детально (чего НЕ было в v5)

> Ты знал v5, поэтому здесь — только **нововведения** и **сложные места**, с разбором «зачем» и «где в коде».

### A. `factEmbeddings` и `factSim` (атомарные факты) — НОВОЕ
В v5 `facts/factEmbeddings` были «будущим» и не участвовали. v6 использует их **только на шаге 1** (отбор ядра):
- у якоря и у core-кандидатов есть массив векторов атомарных фактов (`number[][]`);
- `factSim` = «насколько факты кандидата совпадают с фактами якоря».
```ts
// recall.ts:114 — для КАЖДОГО факта кандидата берём max-косинус к ЛЮБОМУ факту якоря,
// затем СРЕДНЕЕ по фактам кандидата (0..1). Симметрично относительно якоря.
function factSim(candFacts, anchorFacts) {
  if (!anchorFacts?.length || !candFacts.length) return null; // ГАРД: нет фактов → null
  let sum = 0;
  for (const cf of candFacts) { let best = 0; for (const af of anchorFacts) best = Math.max(best, cosine(cf, af)); sum += best; }
  return sum / candFacts.length;
}
```
**Зачем среднее, а не сумма:** сумма даёт 0..2 и ломает единый гейт 0.5; среднее держит 0..1.
**Гард:** если у якоря нет `factEmbeddings` → `factSim=null` → `rel=chunkSim` (не делим на 2, иначе «постоянный штраф /2» у ядра без фактов).

### B. Единый `score` 0..1 вместо rank-RRF — НОВОЕ
v5: `base=1/(RRF_K+rank)·(1+PRIOR_K·prior)+presence+fresh` (ранги из recall). v6 убрал ранги (ранги из двух recall-источников — chunk и fact — несравнимы) и `presence`, ввёл **бленд**:
```
score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh   (0..1, только для порядка)
```
`prior`/`fresh` — те же «честность/свежесть», что были в v5; `rel` — новая семантика (chunk+fact). Подробно — §5.

### C. 3-канальный дедуп (текст-Jaccard) — НОВОЕ
v5: дедуп только по `id` в assemble + MMR-диверсификация. v6 — **шаг 4**, три канала:
1. `chunkEmbedding↔chunkEmbedding` (косинус > `DEDUP_TAU=0.85`);
2. `factEmbeddings↔factEmbeddings` (только knowledge↔knowledge);
3. **`token-Jaccard` текста** (> `TEXT_DEDUP_TAU=0.9`) — ловит **вербатим-абзацы**, которые эмбеддинг недооценивает.
```ts
// dedup.ts:32 — токены = unicode-буквы/цифры, lower
function tokens(text) { return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)); }
// Jaccard = |A∩B| / |A∪B| > 0.9 → дубль
```
**Зачем текст-канал:** judge находил дословные абзацы (косинус <0.9), эмбеддинг их пропускал → `nearDupSurvived=0` был ложной чистотой.

### D. Гейт на `rel`, а не на бленде — НОВОЕ (и важное)
v5: гейт 0.55 на косинусе recall. v6: единый гейт `rel >= 0.5` (не на `score`!). Иначе высокий `prior/fresh` протащил бы слабый по смыслу. `score` — только порядок.

### E. MMR `floor` + `floor-min` — НОВОЕ
v5: MMR просто брал top-`OUT`. v6: **резерв слотов по типам** (`MMR_TYPE_FLOOR={best:4,swipe:1,fact:3}`) + **min rel** (`MMR_FLOOR_MIN=0.5`). Подробно с примером — §6.7.

### F. Rerank `slot-preserving` + контракт сортировки — НОВОЕ
v5: rerank пересортировывал весь список. v6: rerank только 4 типа, **в своих слотах**, с сортировкой выхода по `index`. Подробно — §6.8.

### G. `ProxyMetrics` (детерминированный) — НОВОЕ
`factCoverage/typeCoverage/nearDupSurvived` — без модели, для тюнинга весов. См. §7.

### H. Trace 8 стадий + `EvalRun.proxy` — НОВОЕ
v5: 5 стадий (recall/rrf/depletion/mmr/rerankOut). v6: 8 (`recallCore/recallSpices/union/dedup/gate/mmr/rerank/cap`) + колонка `proxy` в БД.

### I. `donors` из выжившего пула — ФИКС (было багом)
v5/первый v6: `assembleBundle({ donors: core })` брал ядро **до** фильтров → dedup/gate/MMR для ядра не работали. v6: `donors/spicePool` из `reranked`. См. §10.

### J. audience 1 чанк ≈ 3 фразы; `case_proof` убран — НОВОЕ
audience пере-нарезан (3 фразы/чанк); `case` → обычный `donor` (роль `case_proof` удалена).

---

## 3. Архитектура (8 шагов, единый пул)

```
profile → recallCore → recallSpices → union → dedup → depletion → gate → mmr(+audience) → rerank → cap/assemble
```

```ts
// src/features/retrieval/index.ts:34
export async function retrieveBundle(input, deps = {}) {
  const profile = await buildProfile(input.anchorId);          // 0
  const core = await recallCore(profile);                      // 1 (chunk ∪ fact)
  const spices = await collectSpices(profile);                 // 2 (best/swipe/fact/audience)
  const union = [...core, ...spices];                          // 3
  const deduped = dedup(union);                                // 4 (3 канала)
  const survived = filterDepletion(deduped);                   // 5a (depletion ≤ 0.7)
  const gated = survived.filter(c => c.type !== "audience" && rel(profile, c) >= RECALL_GATE); // 5b (гейт на rel)
  const afterGate = [...gated, ...survived.filter(c => c.type === "audience")];               // audience вне гейта
  const mmr = selectMMR(afterGate, profile);                   // 6 (floor + MMR)
  const reranked = await rerankCore(profile.text, mmr);        // 7 (slot-preserving)
  const donors = reranked.filter(c => c.type === "knowledge" || c.type === "case"); // из ВЫЖИВШЕГО пула
  const spicePool = reranked.filter(c => c.type !== "knowledge" && c.type !== "case");
  const result = { ...assembleBundle({ profile, donors, spices: spicePool, counters }), proxy: computeProxy(profile, donors, reranked) }; // 8
  if (input.trace) result.trace = [snap("recallCore", core), ...]; // 8 стадий
  return result;
}
```

**Ключевой принцип:** `donors`/`spicePool` берутся из `reranked` (выживший пул), **а не** из сырого `core` — иначе отфильтрованное ядро (dedup/gate/depletion/MMR) утечёт в бандл.

---

## 4. Контракты (`types/retrieval.types.ts`)

```ts
export interface AnchorProfile {
  id; type: "knowledge"|"case"; text; topic; pillars: string[];
  sScheme; closingType; format; fearClosed: number[];
  markers: BestMarkers | null; emotion; depletion;
  embedding: number[] | null;          // chunkEmbedding якоря
  factEmbeddings: number[][] | null;   // атомарные факты якоря (v6)
}

export interface ScoredChunk {
  id; type: ChunkType; text; ... (поля специй/рендера) ...
  chunkSim?: number;   // косинус якорь↔кандидат (0..1) — rel-компонент
  factSim?: number;    // факт-косинус (только ядро)
  factEmbeddings?: number[][];
  score: number;       // единый бленд 0..1 (для порядка)
}

export type Role = "anchor"|"donor"|"best"|"swipe"|"fact"|"audience"; // case_proof убран

export interface ProxyMetrics { factCoverage; typeCoverage; nearDupSurvived; }

export interface Counters {  // стадии v6
  recallCore; recallSpices; union; dedup; gate; mmr; rerankOut; context;
}

export interface BundleResult {
  context; chunks: ContextChunk[]; composition; counters; truncated;
  anchor: { id; profile }; proxy: ProxyMetrics; trace?: Trace;
}
```

---

## 5. Единый скоринг — как считаются очки (детально)

Каждый кандидат в пуле получает **один `score` в 0..1** — взвешенный бленд. `score` используется **только для порядка**; гейт (шаг 5) — на `rel` (семантика).

```
score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh      (ΣW = 1)
```

### 5.1 `rel` — семантика (0..1)
```ts
// lib/rrf.ts:40
export function rel(anchor, cand) {
  const chunkSim = cand.chunkSim ?? 0;
  const factSim = cand.factSim;
  if (factSim !== undefined && factSim !== null) return (chunkSim + factSim) / 2; // ядро
  return chunkSim;                                                                // специи/audience-fallback
}
```
- **Ядро:** `(chunkSim + factSim)/2` — среднее (не сумма, чтобы держать 0..1).
  - **ГАРД:** если `anchor.factEmbeddings` пуст → `factSim=null` → `rel=chunkSim` (не делим на 2, иначе постоянный штраф).
- **Специи (best/swipe/fact):** `rel = chunkSim`.
- **audience:** `rel = emotionMatch` (+ `fearMatch`, только если у якоря есть `fearClosed`); **ГАРД:** `fearType==null` → `rel=emotionMatch`.

### 5.2 `prior` — честность по полям (0..1)
```ts
// lib/rrf.ts:27
export function prior(anchor, cand) {
  const dims = applicableDims(anchor, cand); // только поля, заполненные у ОБОИХ
  const wsum = dims.reduce((s,d)=>s+d.w,0);
  return wsum ? dims.reduce((s,d)=>s+d.w*d.value,0)/wsum : 0; // взвешенное СРЕДНЕЕ
}
```
Dims: `type`(0.2), `pillar`(0.15), `scheme`(0.15), `fear`(0.15), `topic`(0.1). Нормируется по применимым → knowledge без pillar/fear не проваливается.

### 5.3 `fresh` — свежесть (0..1)
```ts
// lib/rrf.ts:34
export function fresh(cand) { return Math.pow(1 - cand.depletion, FRESH_ALPHA); }
```
`depletion 0` → 1; `0.7` (порог фильтра) → 0.3.

### 5.4 Веса
```ts
// config/retrieval.config.ts:30
export const W_REL = 0.6;   // семантика — главный сигнал
export const W_PRIOR = 0.25;// честность по типам
export const W_FRESH = 0.15;// свежесть
export const FRESH_ALPHA = 1.0;
```
Фиксируем **по приоритету** (rel > prior > fresh), проверяем детерминированным прокси (§7). LLM-judge в RRF **не участвует** (он только eval-отчётность).

### 5.5 Пример расчёта
Ядро-кандидат: `chunkSim=0.8`, `factSim=0.4`, `depletion=0`, `prior=0.5`:
```
rel   = (0.8+0.4)/2 = 0.6
fresh = (1−0)^1 = 1.0
score = 0.6·0.6 + 0.25·0.5 + 0.15·1.0 = 0.36 + 0.125 + 0.15 = 0.635
```
Специя best: `chunkSim=0.7`, `depletion=0.3`, `prior=0.4`:
```
rel=0.7; fresh=0.7; score=0.6·0.7+0.25·0.4+0.15·0.7=0.42+0.1+0.105=0.625
```

---

### 5.6 Крайние случаи (важно для понимания)
- **Ядро без фактов у якоря:** `factSim=null` → `rel=chunkSim`. Без гарда `(chunkSim+0)/2` = −0.5·chunkSim (ложный штраф).
- **Специя best/swipe/fact:** `factSim` не задаётся → `rel=chunkSim` (factSim-ветка не активна).
- **audience без fearType у якоря:** `rel=emotionMatch` (не `(emotion+fear)/2`, иначе −0.5).
- **`chunkSim=0` (нет эмбеддинга у кандидата):** `rel=0`, но такой кандидат обычно и не в recall; для audience `rel` считается по emotion/fear.
- **prior=0 (нет применимых dims):** бленд = `W_REL·rel + W_FRESH·fresh` (prior-член 0).
- **depletion=0.7 (на пороге):** `fresh=0.3`; такой чанк ещё проходит фильтр (`≤0.7`), но с низким fresh.
- **score∈[0,1]:** `blendScore` клампит `Math.max(0,Math.min(1,s))`.

---

## 6. Шаги воронки (по файлам, с примерами)

### 6.0 profile — `steps/profile/profile.ts`
Читает якорь из БД, включая `factEmbeddings::text` (Json → `number[][]`). Якорь — только `case/knowledge`.

### 6.1 recallCore — `steps/recall/recall.ts` (chunk ∪ fact)
- **chunkVec:** SQL-косинус `1 - (chunkEmbedding <=> anchor)`, top-`RECALL_K` **без гейта**.
- **factVec (JS):** для каждого core-чанка — `factSim` к `anchor.factEmbeddings`:
```ts
// recall.ts:114 — max-косинус по парам фактов, затем среднее
function factSim(candFacts, anchorFacts) {
  if (!anchorFacts?.length || !candFacts.length) return null;
  let sum = 0;
  for (const cf of candFacts) { let best = 0; for (const af of anchorFacts) best = Math.max(best, cosine(cf, af)); sum += best; }
  return sum / candFacts.length;
}
```
- **merge:** `rel_core=(chunkSim+factSim)/2` (гард), `score=blendScore(...)`, top-`CORE_TOP_K`.

### 6.2 spices — `steps/spices/*`
- `best/swipe/fact`: recall всех строк типа → `scoreSpice` (`rel=chunkSim`, единый score). **Без** sem-гейта/капа/отдельного rerank.
- `audience`: без вектора; `rel=emotionMatch(+fearMatch)` с гардом; cap `SPICE_CAPS.audience`.
- `caseProof.ts`, `spices.types.ts` — **удалены**; `spices.ts` отдаёт плоский список.

### 6.3 union
`[...core, ...spices]` — один список.

### 6.4 dedup — `steps/dedup/dedup.ts` (3 канала)
```ts
chunkDup  // chunkEmbedding↔chunkEmbedding, cos > DEDUP_TAU (0.85)
factDup   // factEmbeddings↔factEmbeddings (knowledge↔knowledge)
textDup   // token-Jaccard текста > TEXT_DEDUP_TAU (0.9) — вербатим-абзацы
```
Пары-дубли → оставляем высший `score`. **audience — вне дедупа** (нет вектора), но **дедупится между собой в MMR** по token-Jaccard (почти идентичные фразы схлопываются, остаётся высший score).

### 6.5 depletion — `steps/depletion/depletion.ts`
`depletion ≤ DEPLETION_TAU (0.7)`. Depletion также: выбор якоря (вес `(1−depletion)^α`) и `fresh`.

### 6.6 gate (в `index.ts`) — на `rel`
```ts
const gated = survived.filter(c => c.type !== "audience" && rel(profile, c) >= RECALL_GATE); // 0.5
```
Гейт = **семантический порог** (не на бленде!). audience вне гейта (нет вектора), добавляется обратно.

### 6.7 mmr — `steps/mmr/mmr.ts` (floor + MMR)
```ts
// 1. Floor: гарантия слоя, но только rel ≥ MMR_FLOOR_MIN (0.5); если некого — skip
for (const [type, n] of Object.entries(MMR_TYPE_FLOOR)) {           // {best:4,swipe:1,fact:3}
  const ofType = remaining.filter(c => c.type === type && relOf(c) >= MMR_FLOOR_MIN)
                          .sort((a,b)=>b.score-a.score).slice(0, n);
  ...
}
// 2. MMR-заполнение: λ·rel − (1−λ)·max_sim, пока < MMR_OUT (20)
```
- `MMR_TYPE_FLOOR` — **резерв слотов** (number-guard/эталон не вытесняются).
- `MMR_FLOOR_MIN` — floor не форсирует слабый тип (rel < 0.5 → слот не бронируется).
- audience добавляется после MMR; **дедуп между собой** (token-Jaccard) до cap.

**Разбор на числах (зачем floor и floor-min):** пул после гейта = 8 knowledge (score~0.7–1.0) + 64 best + 56 swipe + факты (score~0.5–0.55). `MMR_OUT=20`.
- Без floor: MMR наберёт 20 из «сильных» (knowledge+best+swipe) → **факты (0.5) не влезают** → `fact:0` (реальный прогон KNOW-0007).
- С floor `{fact:3}`: 3 слота бронируются под факты **до** MMR-заполнения → `fact:3`, coverage ↑.
- Но если факт слабый (`rel=0.45 < MMR_FLOOR_MIN=0.5`) — floor его **не берёт** (слот не форсируется), уходит MMR-заполнению. Так `floor-min` не даёт «мусору с 0.2» пролезть (гейт 0.5 и так режет <0.5; min — запас над гейтом).

### 6.8 rerank — `steps/rerank/rerank.ts` (slot-preserving)
- Rerank только `knowledge/case/best/swipe`; якорь — query; fact/audience — без rerank.
- **Контракт сортировки:** выход модели сортируем по `index` (модель иногда возвращает не по порядку).
- **Slot-preserving:** reordered кладём в слоты reranked-кандидатов, fact/audience на местах (шкалы не смешиваются).
- Degrade → MMR-порядок.

**Разбор slot-preserving:** MMR-список `[K1, B1, F1, K2, S1, A1]` (K=knowledge, B=best, F=fact, S=swipe, A=audience). Rerank берёт только K/B/S (`targets=[K1,B1,K2,S1]`, слоты 0,1,3,4) и возвращает model-порядок `K1>K2>S1>B1`. Раскладываем обратно **в те же слоты**:
```
[K1, K2, F1, S1, B1, A1]
```
F1/A1 остались на местах (2-й и 6-й), шкалы model-relevance и blend-score не смешиваются. Если модель вернула hits не по порядку — сначала `sort((a,b)=>a.index-b.index)`, потом раскладка.

### 6.9 assemble — `steps/assemble/assemble.ts` (cap → сборка)
- Роли по типу (`ROLE_BY_TYPE`), приоритет `ROLE_PRIORITY` (`anchor>donor>best>fact>swipe>audience`).
- **Мягкий per-type cap** (`SPICE_CAPS`) — страховочный верхний предел.
- Атомарный бюджет 50k: блок не режется; `used+tokens>50k` → отбрасываем целиком, `truncated=true`.
- Рендер по типу (swipe/fact/audience/best/donor); **в каждом блоке source-id** (`## Фактура-донор [KNOW-0001]`) — для legibility (различимость доноров/фактов/аудитории).

---

## 7. Proxy — детерминированный измеритель (не judge)

`eval/proxy.ts` — чистая функция, без модели:
```ts
factCoverage   // доля anchor.facts, чей factEmbedding матчится (cos>0.6) core-чанком
typeCoverage   // число различных не-anchor типов в бандле
nearDupSurvived// сколько пар chunkEmbedding > DEDUP_TAU осталось (≈0 после дедупа)
```
Считается в `index.ts` по **финальному пулу** (`donors`, `reranked`) → `BundleResult.proxy`. Служит для тюнинга весов (детерминированно, воспроизводимо). **judge остаётся только eval-отчётностью.**

---

## 8. Trace + Eval (8 стадий, одна таблица)

### 8.1 Trace
`eval/types.ts`: `TraceStage = recallCore|recallSpices|union|dedup|gate|mmr|rerank|cap`. `snap()` в `index.ts` собирает `{id,type,score}` из готовых массивов (без пересчёта).

### 8.2 Eval-поток (`eval/index.ts`)
`evalRetrieve(result, trace)`:
1. гейт `EVAL_KIT_ENABLED` → `null` (тихий skip);
2. `buildTrackerSnapshot` (composition/counters/truncated/trace/**proxy**);
3. `judgeBundle` (4 шкалы 0–3 + reasoning, zod-валидация, fallback deepseek→glm, ключ `OPENROUTER_API_KEY_EVALKIT`);
4. `writeReport` (файл `eval/report/<id>.<dt>.md`) + `saveEvalRun` (строка `EvalRun`);
5. сбой judge не роняет retrieve (tracker остаётся, `error=true`).

### 8.3 Judge (`eval/judge.ts`)
Промпт (`JUDGE_PROMPT_VERSION=v2`) видит: COMPOSITION, COUNTERS, **PROXY**, TRUNCATED, TRACE (id/type/score), КОНТЕКСТ. 4 шкалы: coherence/coverage/legibility/noise (3=чище).

### 8.4 БД (`prisma/schema.prisma` + миграция)
Одна таблица `EvalRun` (снимок + оценки). v6 добавил `proxy Json?`:
```sql
-- prisma/migrations/20261201210000_add_evalrun_proxy/migration.sql
DELETE FROM "EvalRun";
ALTER TABLE "EvalRun" ADD COLUMN "proxy" JSONB;
```

---

## 9. Конфиг (`config/retrieval.config.ts`) — все константы

| Константа | Значение | Смысл |
|---|---|---|
| `RECALL_GATE` | 0.5 | единый гейт на `rel` |
| `RECALL_K` | 120 | chunk-кандидатов ядра (без гейта) |
| `CORE_TOP_K` | 8 | лучших ядер после merge |
| `DEDUP_TAU` | 0.85 | near-dup (эмбеддинг) |
| `TEXT_DEDUP_TAU` | 0.9 | вербатим (token-Jaccard) |
| `DEPLETION_TAU` | 0.7 | фильтр износа |
| `MMR_LAMBDA` | 0.7 | diversity-сила |
| `MMR_OUT` | 20 | слотов после MMR |
| `MMR_TYPE_FLOOR` | {best:4,swipe:1,fact:3} | резерв слоёв |
| `MMR_FLOOR_MIN` | 0.5 | min rel для floor |
| `RERANK_OUT` | 50 | reranked-кандидатов в модель |
| `W_REL/W_PRIOR/W_FRESH` | 0.6/0.25/0.15 | веса бленда |
| `FRESH_ALPHA` | 1.0 | кривая свежести |
| `SPICE_CAPS` | best4/swipe2/fact10/aud3 | мягкий cap |
| `BUDGET_TOKENS` | 50000 | бюджет бандла |

`roles.config.ts`: `anchor0 > donor1 > best2 > fact3 > swipe4 > audience5`.

---

## 10. Как повлияло (пример KNOW-0007: v5 → v6)

| Метрика | v5 | v6 |
|---|---|---|
| composite | 2.00 | **2.50** |
| coherence | 2 | 3 |
| coverage | 3 | 2* |
| legibility | 2 | 3 |
| noise (3=чище) | 1 | 2 |
| chunks | 28 | 16 |
| fact в бандле | 10 | 0* |

\*v6-прогон до тюнинга: `fact:0`, `typeCoverage:4`. После тюнинга (`MMR_OUT=20` + `MMR_TYPE_FLOOR={best:4,swipe:1,fact:3}` + `MMR_FLOOR_MIN=0.5` + `SPICE_CAPS={best:4,swipe:2,fact:10,audience:3}` + `DEDUP_TAU=0.85` + текст-дедуп + audience-дедуп): `fact:3`, `best:4`, `audience:3`, `typeCoverage:5`, `nearDupSurvived:0`.

**Вывод:** v6 поднял coherence/legibility/noise/composite (убрал структурное дублирование двух воронок), но потребовал тюнинга MMR-floor/dedup, чтобы вернуть слой фактов и честно ловить вербатим-дубли.

---

## 11. Что НЕ трогаем
- Схему `Chunk` (`facts/factEmbeddings/factsUsed` уже есть).
- Rerank-модель/транспорт.
- Запись бандла в БД.
- Eval-таблицу `EvalRun` (только +`proxy`).

## 12. Тесты (минимальные)
`lib/rrf.test.ts` (rel/blend/fresh/prior), `dedup.test.ts` (3 канала), `rerank.test.ts` (slot-preserving + сортировка), `proxy.test.ts`, `retrieval.test.ts` (8 стадий, floor-min, Counters). Без интеграционных на реальную БД/LLM. **37/37 зелёные.**

---

## 13. Подводные камни и что правили по ходу (важно)

Это реальные баги/неоднозначности, найденные при реализации и ревью — чтобы не наступить снова.

1. **🔴 Утечка отфильтрованного ядра (`donors: core`).** Первый v6 передавал в assemble сырой `recallCore` (топ-8 до фильтров) → dedup/gate/depletion/MMR для ядра **не имели эффекта**, ядро возвращалось в бандл. Фикс: `donors/spicePool` из `reranked` (выживший пул). Закреплено регресс-тестом.
2. **🟡 Гейт на `chunkSim` вместо `rel`.** Сначала гейтили `c.chunkSim ?? c.score` → `factSim` не влиял на прохождение (факт-высокий, chunk-низкий чанк отсекался). Фикс: гейт `rel(profile,c) >= RECALL_GATE`.
3. **🟡 `factCoverage` по сырому `core`.** Прокси-факты мерили recall-ядро, а типы — финальный пул (разные наборы). Фикс: `computeProxy(profile, donors, reranked)` — один финальный набор.
4. **🟡 Floor форсировал слабый тип.** MMR-floor брал top-N типа без порога → факт с rel 0.52 (на грани) бронировался. Фикс: `MMR_FLOOR_MIN=0.5` + skip типа, если некого.
5. **🟡 `nearDupSurvived=0` — ложная чистота.** `DEDUP_TAU=0.9` по эмбеддингу пропускал вербатим-абзацы (cos<0.9), judge их находил. Фикс: `DEDUP_TAU=0.85` + текстовый Jaccard-канал.
6. **🟢 `PRIOR_K` — legacy.** Не использовался (prior нормируется по dims). Удалён.
7. **🟢 Заглушка `proxy` в assemble.** assemble возвращал `proxy:{0,0,0}`, index перезатирал. Фикс: assemble → `Omit<BundleResult,"proxy">`, proxy добавляет index.
8. **🟢 `collectSpices` без pre-limit.** best/swipe/fact возвращают все строки (union раздувается), но MMR/DEDUP всё режут — оставлено осознанно (объёмы стабильны).

**Мораль:** при едином пуле критично, чтобы **все** шаги (dedup/gate/depletion/MMR) применялись к одному и тому же выжившему набору; любой «сырой» вход (core/spices) мимо фильтров ломает всю воронку.
