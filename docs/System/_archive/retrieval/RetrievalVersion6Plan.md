> **Архив (короткий план v6).** Дубль полного плана. Актуально: `docs/System/Retrieval/plan/RetrievalV6FullPlan.md` + feature.

# Retrieval v6 — план

Продолжение v5. Цель — убрать «грязь» (noise) и дрейф (coherence), подняв composite. Главная идея: **факты используются только для отбора лучшего ядра, дальше — единый пул и общие шаги.**

## Основной поток (то, к чему пришли)

```
1. CORE recall: chunkVec ∪ factVec → score = chunkSim + factSim → top-K (лучшие ядра)   ← ФАКТЫ ТУТ
2. SPICES recall: chunkVec → кандидаты
3. ОБЪЕДИНЯЕМ: лучшие ядра + специи → ОДИН список
4. КРОСС-ДЕДУП (все пары: ядро↔специи, специи↔специи)                                   ← ДЕДУП ОСТАЁТСЯ
5. гейт 0.55
6. MMR (один, по всем)
7. rerank (только best/swipe)
8. cap → assemble
```

Разделение «ядро/специи» живёт **только на шаге 1–2** (факты есть лишь у ядра). После шага 3 система **единая**: один список, один дедуп, один MMR, один rerank, cap, assemble.

## Раскрытие по шагам

### 1. CORE recall (chunk ∪ fact) — факты ТУТ
- **chunkVec** — косинус якоря к `chunkEmbedding` (ядро: knowledge/case).
- **factVec** — косинус `anchor.factEmbeddings` к `factEmbeddings` кандидатов (только ядро; fact-recall в JS, т.к. core маленький и `factEmbeddings` — Json без индекса).
- **merge по id**: один и тот же чанк из обоих источников → `score = chunkSim + factSim` (**сумма**, без гейта 0.55 здесь).
- **top-K** — отбираем лучшие куски ядра (без MMR).
- Смысл: «кто высок и по chunk, и по фактам — лучший; кто высок по фактам, но слаб по chunk — всё равно проходит (сумма вытягивает)».

### 2. SPICES recall
- **chunkVec** по best/swipe/fact/audience → кандидаты (audience — группы фраз).
- Без фактов (у специй их нет).

### 3. Объединение
- `bestCore (из шага 1) + spices (из шага 2)` → **ОДИН список**. Дальше типы не разделяются.

### 4. Кросс-дедуп (все пары)
- Near-dup по косинусу `chunkEmbedding` между **всеми** (ядро↔специи, специи↔специи, ядро↔ядро).
- `fact↔knowledge` — по `factEmbeddings`.
- Пары `> τ` (0.9) → оставляем одну (высший score).
- Это и есть кросс-дедуп — он **не теряется**, применяется ко всему пулу.

### 5. Гейт 0.55
- Режем слабые после дедупа (единая точка).

### 6. MMR (один, по всем)
- `λ·rel − (1−λ)·max_sim`, по всему пулу (не только ядро).

### 7. Rerank (только best/swipe)
- Ядро/fact/audience — без rerank. Degrade → исходный порядок.

### 8. Cap → assemble
- Per-type cap, роли (anchor>donor>best>fact>swipe>case_proof>audience), атомарный бюджет 50k.

## Роль фактов и depletion
- **Факты**: (1) отбор лучшего ядра (шаг 1), (2) учёт/износ (Этап 5). Больше не нужны — специи их не имеют.
- **Depletion**: уже в общем RRF (fresh-вес + фильтр) для всех типов — не отдельный трек, не разделяет систему.

## Шаги реализации (по файлам)
1. `recall.ts` — два источника (chunk + fact), SELECT `factEmbeddings::text`; merge по id (сумма).
2. `lib/rrf.ts` — `combined = chunkSim + factSim` (fact только ядро); honest RRF + presence + fresh.
3. `steps/dedup` — общий near-dup по всем парам (chunkEmbedding) + fact↔knowledge.
4. `spices/*` — отдают кандидатов в общий пул (без отдельного blend-пути).
5. `rerank` — только best/swipe.
6. `audience/chunk.ts` — 3 фразы/чанк (крупнее, для emotion/fearType), dedup + диверсификация.
7. `eval` — прогнать кит, сравнить composite/noise/coherence с v5.

## Метрики
`coherence / coverage / legibility / noise / composite`. Ожидаемо: noise↑ (общий дедуп), coherence↑ (факт-отбор ядра), composite↑.

## Дефолты
- `combined = chunkSim + factSim` (сумма), без гейта на шаге 1.
- dedup `τ = 0.9`.
- гейт `0.55` — на шаге 5.
- audience: 3 фразы/чанк.
- `w_fact` не нужен (сумма, не вес).

## Что НЕ трогаем
- Схему БД (поля `facts/factEmbeddings` уже есть).
- Rerank-модель/транспорт.
- Запись бандла в БД.
- Нарезку knowledge/audience в стиле overlap (audience — 3 фразы, не knowledge-окна).