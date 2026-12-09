---

**Дата:** 30.11.2026
**Теги:** #features #retrieval #rag

---

> **Архив (устаревшая копия).** Копия фичи от 30.11.2026, расходится с кодом v6. Актуально: `docs/System/Retrieval/feature/RetrievalV6Feature.md`.


## 1. Зачем

Якорь — готовый чанк ядра (`case`/`knowledge`), отдельная строка-вход не нужна: тема берётся из полей якоря. Задача — собрать **бандл контекста вокруг якоря** за один вызов: ядро (фактурные соседи) + обвязка (эталон стиля, морф-шаблон, факты-гарды, язык аудитории), в бюджете и без мусора.

Архитектура: **единый честный отбор** для `knowledge/case/best/swipe/fact` (вектор + per-type RRF + гейт + MMR), `audience` — по `emotion`/`fearType` (без вектора). Rerank — только `best/swipe`. v1: без FTS, без записи в БД, без джокеров.

## 2. Где/что уже было

Переиспользовано (новой инфраструктуры нет): `shared/lib/net/with-retry`, `db/prisma`, `config/env`, `lib/embed/*` (образец SQL к `chunkEmbedding`, векторы читаем — не считаем), `lib/llm/*` (образец rerank-клиента). Схема БД не менялась; применена только миграция данных `UPDATE "Chunk" SET "depletion"=0`.

```ts
// src/features/retrieval/lib/retry.ts
export { withRetry, RetryableError, isRetryableStatus, isRetryableError } from "@/shared/lib/net/with-retry";
// src/features/retrieval/lib/prisma.ts
export { prisma } from "@/db/prisma";
```

## 3. Реализация

### 3.0 Структура (FSD)

```
src/features/retrieval/
  index.ts  run.ts
  config/  types/  lib/{retry,prisma,rerank,matching,rrf}.ts
  steps/  anchor/ profile/ recall/ fusion/ depletion/ mmr/ rerank/
          spices/{spices,common,best,swipe,fact,audience,caseProof}.ts
          assemble/
```

Шаги не импортируют друг друга; общий честный скор — в `lib/rrf.ts` (его используют и ядро, и специи).

### 3.1 Контракт и роли

```ts
// types/retrieval.types.ts
export type Role = "anchor" | "donor" | "case_proof" | "best" | "swipe" | "fact" | "audience";
// config/roles.config.ts — статика (best/fact/swipe) выше исчерпываемого case
export const ROLE_PRIORITY = { anchor:0, donor:1, best:2, fact:3, swipe:4, case_proof:5, audience:6 };
```

Роль по типу: `knowledge→donor` (высоко), `case→case_proof` (низко). `case_proof` — 2-3 case-соседа по `fearClosed`.

### 3.2 Профиль якоря (+embedding) и выбор якоря

`buildProfile` читает поля + `text` + `chunkEmbedding`. Якорь выбирается `pickAnchor()` — взвешенно-случайно по `(1−depletion)^α` из ядра (все 0 → равномерно).

```ts
// steps/anchor/anchor.ts
const weights = rows.map((r) => Math.pow(1 - r.depletion, alpha));
// …взвешенный случайный выбор id…
```

### 3.3 Recall (ядро) + честный RRF

Ядро: косинус к `profile.embedding`, гейт `≥0.55`, K=120. Честный скор — общий `lib/rrf.ts`: приоры = **взвешенное среднее по применимым к типу полям** (не сумма), база отдельно.

```ts
// lib/rrf.ts
export function rrfScore(rank, anchor, cand) {
  const base = 1 / (RRF_K + rank);
  const dims = applicableDims(anchor, cand);           // только заполненные у обоих
  const wsum = dims.reduce((s,d)=>s+d.w,0);
const prior = wsum ? dims.reduce((s,d)=>s+d.w*d.value,0)/wsum : 0; // 0..1
  return base * (1 + PRIOR_K * prior)
       + RRF_WEIGHTS.fresh * Math.pow(1 - cand.depletion, FRESH_ALPHA);
}
// presence — ОТНОСИТЕЛЬНЫЙ бонус (applyPresence): (filled−min)/(max−min) внутри набора,
// т.е. «кто полнее остальных», а не абсолют «больше полей = больше».
```

`applicableDims`: type всегда; pillar/scheme/fear/topic — только если заполнены у обоих. Поэтому knowledge (без pillar/fear) не «проваливается» за пустые поля, и case/knowledge/best/swipe/fact сравнимы. Плюс **относительный presence-бонус** `applyPresence`: `(filled−min)/(max−min)` внутри набора — «кто полнее остальных», небольшой плюс, без абсолютного перекоса.

### 3.4 Depletion + MMR (ядро)

`filterDepletion` (≤0.7) → `selectMMR` (λ=0.7, ~12).

### 3.5 Rerank

- **Ядро** — включён (`RERANK_ENABLED=true`), top-8 по rerank (degrade → RRF).
- **Специи** — включён, **только best/swipe** (`SPICE_RERANK.types`), один общий вызов, degrade → исходный порядок.

```ts
// steps/spices/common.ts
export async function rerankSpices(profile, lists) {
  if (!SPICE_RERANK.enabled) return;
  const all = SPICE_RERANK.types.flatMap((t) => lists[t]); // только best/swipe
  // withRetry(rerank) → relevance_score по индексу; docs обрезаны до RERANK_DOC_CHARS
}
```

### 3.6 Специи (best/swipe/fact — единый честный отбор; audience — emotion/fear)

Все, кроме audience, идут через **тот же `rrfScore`**, что и ядро:

```ts
// steps/spices/best.ts (swipe.ts — аналогично)
const gated = rows.map(toChunk)
  .map((c) => ({ c, sem: semanticScore(profile, c) }))
  .filter((x) => x.sem >= SPICE_SEM_GATE)             // 0.55 для best/swipe
  .sort((a,b) => b.sem - a.sem);
return gated.map((x,i) => ({ ...x.c, score: rrfScore(i+1, profile, x.c) }))
  .sort((a,b) => b.score - a.score).slice(0, SPICE_CAPS.best);
```

- **fact** — без semantic-гейта; фильтр только `canPublish∈{yes,partial}` (контент-фильтрацию «что можно писать» не делаем — это промпт/генерация).
- **audience** — без вектора: `(emotion==anchor.emotion) + (fearType==anchor.fearClosed[0])`, cap 5; если пусто → дефолт 3. emotion есть у всех, fearType — у части.
- **cap'ы** (max, состав не фиксируем): `best 3 / swipe 2 / fact 10 / audience 5`.
- **case_proof** — 2-3 case-донора по пересечению `fearClosed`.

### 3.7 Assemble (бюджет 50k)

`js-tiktoken` (`gpt-4o`), 50000 токенов на бандл. Порядок по приоритету ролей, атомарный дроп по бюджету, `truncated`. Рендер: swipe — text+structure/patterns/doNotCopy; best — text; fact — text+allowedContext/forbidden; audience — фразы; donor/case_proof — text.

### 3.8 Оркестратор / CLI

```ts
// index.ts
const profile = await buildProfile(input.anchorId);
const recall = await recallCore(profile);
const fused = fuseRRF(recall, profile);
const survived = filterDepletion(fused);
const mmr = selectMMR(survived);
const reranked = await rerankCore(profile.text, mmr);
const donors = reranked.slice(0, CORE_DONORS);          // топ-8 по честному скору
const { spices, caseProofIds } = await collectSpices(profile, donors);
return assembleBundle({ profile, donors, caseProofIds, spices, counters });
```

CLI: `npm run retrieve [anchorId]` (без id → `pickAnchor()`).

### 3.9 Что НЕ тронуто / данные

Схема БД без миграций (только `depletion=0`); `case/load create→0`; knowledge facts=5 (перегенерированы); `embed.ts` без правок. Запись бандла/FTS/джокеры — вне MVP.

## 4. UI

Не применимо — CLI/бэкенд.

## 5. Поток данных

```
npm run retrieve [id]
↓ run.ts: id = arg ?? pickAnchor() (по (1−depletion)^α)
↓ buildProfile → AnchorProfile(+embedding)
↓ recallCore: косинус к ядру ≥0.55 → топ-120 (+embedding)
↓ fuseRRF (честный rrfScore) → топ-50 → filterDepletion(≤0.7) → selectMMR(~12) → rerankCore(off)→8
↓ donors = top-8
↓ collectSpices:
    best/swipe: recall → sem≥0.55 → rrfScore → rerank → cap
    fact: canPublish + без money → rrfScore → cap
    audience: emotion+fearType → cap
    case_proof: 2-3 case по fearClosed
↓ assemble (роли, бюджет 50k) → stdout (в БД не пишем)
```

## 6. Почему так

1. **Единый честный скор (lib/rrf)** для ядра и best/swipe/fact — сравнимы, без «у кого больше полей».
2. **Гейты:** ядро/best/swipe — 0.55; fact — canPublish + money-фильтр; audience — emotion/fear (без скора).
3. **Rerank только best/swipe** — у них хорошие тексты; ядро/fact/audience не трогаем.
4. **Без квот и целей** — доноры = топ-8 по скору, специи — cap + релевантность (разные количества ок).
5. **Rerank с degrade**, `withRetry`, атомарный бюджет.

## Преимущества

- ✅ Единый честный отбор (ядро+специи) — knowledge/case/best/swipe/fact сравнимы.
- ✅ Гейты убирают слабые факты/специи (контент-фильтры — на этапе промпта).
- ✅ audience по emotion (есть у всех) + fearType — без шума «только fear».
- ✅ Rerank ядра и best/swipe с degrade; fact/audience — без него.
- ✅ Полное переиспользование withRetry/prisma/env/embed-store; новая зависимость только js-tiktoken.
- ✅ FSD: шаги изолированы, общий скор в lib/rrf; тесты на чистые функции + degrade.

## 7. Что изменилось (v2, относительно первой версии)

- **Единый честный скор** `lib/rrf.ts` теперь и для специй (best/swipe/fact), не только для ядра — сравнимы с case/knowledge.
- **Гейты:** recall 0.55 (ядро) + semantic 0.55 (best/swipe); `fact` — только `canPublish∈{yes,partial}` (без контент-фильтров).
- **audience** — по `emotion` (есть у всех) + `fearType` (если есть), без вектора; cap 5.
- **Rerank** включён **только для best/swipe** (`SPICE_RERANK`), с degrade; ядро/fact/audience — без rerank.
- **cap'ы** вместо «сколько влезет»: best 3 / swipe 2 / fact 10 / audience 5; доноры = топ-8 по скору (без per-type квот).
- **Бюджет** 50k; **без composition targets** (разные количества, ограничение — cap + релевантность).
- **spices.ts** разбит на по-типовые файлы (`best/swipe/fact/audience/caseProof` + `common`), в `spices.ts` — только оркестратор.
- **Якорь** — `pickAnchor()` по `(1−depletion)^α`; миграция `depletion=0`; knowledge facts=5.

### Сравнение прогонов (KNOW-0001)

- Прошлая версия: `docs/System/Retrieval/runs/KNOW-0001.bundle(version retrieve 2).md` (best 5, fact 15, audience 13 — перевес).
- Новая: `docs/System/Retrieval/runs/KNOW-0001.bundle(version retrieve 4).md` (best 3, fact 10, audience 5 — чище).

## 8. Pillar как массив + knowledge pillars

- Колонка `Chunk.pillar` теперь **`Json?` (массив строк)** для всех типов (было `String?`). Миграция без потери данных: `ALTER COLUMN pillar TYPE jsonb USING jsonb_build_array(pillar)`; существующие строки → `["HUMAN"]` и т.п. Отдельной колонки `pillars` нет.
- **knowledge** получает **1–3 пиллара** (multi-label, не все 4) на LLM-проходе (`knowledge/llm-validating`): `KNOWLEDGE_PILLARS=[PROOF,METHOD,TRUST,HUMAN]`, `PILLARS_MIN=1`, `PILLARS_MAX=3`.
- **Дозаполнение старых** knowledge (уже нарезаны, без pillar): режим `--pillars-only` — считает только pillar, facts/topic/factEmbeddings не трогает.
- **Второй источник** `KNOWLEDGE2.md`: полный пайплайн `chunk knowledge2` (id продолжает с `KNOW-0004`), validate → load → embed → llm.
- **Retrieval**: `AnchorProfile.pillars`/`ScoredChunk.pillars` — `string[]`; `matchPillar` = пересечение массивов (cand.pillar ∈ anchor.pillars). `applicableDims` учитывает pillar, если массивы непусты.
- Пути: `knowledge/config.ts` → `docs/Facts:Case:Best/Knowledge/KNOWLEDGE.md` (+ `KNOWLEDGE2.md`).