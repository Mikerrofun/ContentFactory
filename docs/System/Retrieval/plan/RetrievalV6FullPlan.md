> **Статус: план реализован.** Отдельные ссылки (`steps/fusion/*`, `spices/caseProof.ts`) указывают на несуществующие в текущем коде модули — актуальный состав шагов в `../feature/RetrievalV6Feature.md`.

# Retrieval v6 — полный план (FullPlan)

Продолжение v5. Цель — убрать «грязь» (noise) и дрейф (coherence), подняв composite.
Главная идея: **факты используются только для отбора лучшего ядра (шаг 1), дальше — единый пул и общие шаги.**
Разделение «ядро/специи» живёт только на шаге 1–2. После объединения система **единая**: один пул, один скорер, один дедуп, один гейт, один MMR, один rerank (только best/swipe), cap, assemble.

> Документацию (flowState/notes) обновляем ПОСЛЕ полного рефакторинга — в задачах её не трогаем.

## 1. Основные файлы для изучения (контекст и зона работ)

Изучи их в указанном порядке — это даёт полную картину воронки, скоринга, специй, eval и данных.

**Оркестрация и контракты**
- `src/features/retrieval/index.ts` — `retrieveBundle`: порядок шагов, DI-зависимости, сборка `Counters`, trace-флаг. Главная точка, где меняется порядок воронки.
- `src/features/retrieval/run.ts` — CLI: `npm run retrieve <anchorId>`, печать composition/counters/context, вызов `evalRetrieve`.
- `src/features/retrieval/types/retrieval.types.ts` — все контракты: `BundleInput/Result`, `ScoredChunk`, `AnchorProfile`, `Counters`, `Composition`, `Role`, `ChunkType`.
- `src/features/retrieval/config/retrieval.config.ts` — пороги/cap'ы/веса скоринга (единый источник констант).
- `src/features/retrieval/config/roles.config.ts` — `ROLE_PRIORITY` (порядок ролей в сборке).
- `src/features/retrieval/config/models.config.ts` — модели (если есть) для recall/rerank.

**Шаги воронки (по порядку вызова)**
- `steps/profile/profile.ts` — `AnchorProfile` из БД (в т.ч. `embedding`, `factEmbeddings` якоря).
- `steps/anchor/anchor.ts` — выбор якоря взвешенно по `(1−depletion)^α`.
- `steps/recall/recall.ts` — chunk-recall ядра (`chunkEmbedding`, SELECT полей).
- `steps/fusion/fusion.ts` + `lib/rrf.ts` + `lib/matching.ts` — честный RRF: `prior` (взвешенное среднее dims), `presence` (относительная заполненность), `fresh`; `cosine`, `matchType/Pillar/Scheme/Fear/Topic`.
- `steps/depletion/depletion.ts` — фильтр `depletion ≤ τ`.
- `steps/mmr/mmr.ts` — MMR `λ·rel − (1−λ)·max_sim` по `chunkEmbedding`.
- `steps/rerank/rerank.ts` + `lib/rerank.ts` + `lib/retry.ts` — rerank + degrade.
- `steps/spices/spices.ts` — оркестратор специй; `common.ts` (`makeChunk/semanticScore/parseVector`), `best.ts/swipe.ts/fact.ts` (recall+rrfScore+cap), `audience.ts` (emotion/fear), `caseProof.ts` (удаляется), `spices.types.ts`.
- `steps/assemble/assemble.ts` + `assemble.config.ts` — единицы, роли, дедуп по id, атомарный бюджет 50k, рендер по типу.

**Библиотеки**
- `lib/rrf.ts` — honest RRF (ядро+специи), `applyPresence`.
- `lib/matching.ts` — все `match*` + `cosine`.
- `lib/rerank.ts` — вызов модели rerank; `lib/retry.ts` — `withRetry`; `lib/prisma.ts` — singleton.

**Eval Kit (реализован, только читает воронку)**
- `eval/index.ts` — `evalRetrieve` (единственный гейт `EVAL_KIT_ENABLED`, tracker→judge→final→БД).
- `eval/types.ts` — `TraceStage`, `Trace`, `JudgeAnswer` (zod), `EvalMetrics`, `TrackerSnapshot`, `FinalReport`, `EvalRunRow`, `toEvalRunRow`.
- `eval/config.ts` — модели judge, `JUDGE_PROMPT_VERSION`, пути; `eval/judge.ts` — сборка сообщений + zod-валидация; `eval/llm.ts` — fallback-клиент (ключ EVALKIT); `eval/metrics.ts` — composite; `eval/report.ts` — файл-отчёт; `eval/db.ts` — запись `EvalRun`.
- `docs/System/Eval/Feature_EvalKit.md` — как устроен eval (одна таблица `EvalRun`, одна строка на прогон).

**Данные / инфраструктура**
- `prisma/schema.prisma` — модель `Chunk`: `facts/factEmbeddings/factsUsed`, `chunkEmbedding`, `depletion`, `pillar`, `fearClosed`, `emotion/fearType`, `canPublish`; модель `EvalRun`.
- `src/db/prisma.ts`, `src/config/env.ts` (`EVAL_KIT_ENABLED`, `OPENROUTER_API_KEY_EVALKIT`).
- `data/chunks/{knowledge,case}/*.json` — `facts` + `factEmbeddings` (в БД заполнены для ядра); `data/chunks/{best,swipe,fact,audience}/*.json` — поля специй.
- `docs/System/Chunking/database.md` — таблица «где какое поле участвует» (recall/fusion/MMR/rerank/spices/assemble).

**Примеры и справка**
- `docs/System/Retrieval/flowState.md` — как набиваются скоры по стадиям (v5; обновим после рефакторинга).
- `docs/System/Retrieval/PresentationRetrieve.md` — обзор воронки.
- `docs/System/Retrieval/runs/KNOW-0001.bundle(version retrieve 5).md` — пример composition/counters/context.
- `docs/System/Retrieval/eval/{report,tracker,final}/*` — примеры eval-отчётов.
- `docs/System/Metrics/metrics.md` — метрики.

## 2. Итоговый поток (8 шагов)

```
1. CORE recall:  chunkVec ∪ factVec → rel_core=(chunkSim+factSim)/2 → top-K ядра   ← ФАКТЫ ТУТ
2. SPICES recall: best/swipe/fact — chunkVec; audience — emotion/fear
3. UNION:        ядро(top-K) + специи + audience → ОДИН список
4. CROSS-DEDUP:  near-dup τ=0.9 (chunkEmbedding, все пары) + fact↔knowledge (factEmbeddings)
5. GATE:         единый порог (0.5, подобрать 0.45–0.5 после первых eval)
6. MMR:          один, по embedding-кандиатам (ядро+специи); audience — вне MMR
7. RERANK:       ядро (knowledge/case) + best/swipe по якорю-запросу; fact/audience — без rerank
8. CAP → ASSEMBLE: мягкий per-type cap + роли + атомарный бюджет 50k
```

Роли после v6: `anchor > donor > best > fact > swipe > audience` (case → обычный `donor`, `case_proof` убран).

## 3. Единый скоринг (как считаются очки в общем пуле)

Все кандидаты в пуле получают **один `score` в диапазоне 0..1** — взвешенный бленд. Честный RRF сохраняется как `prior`/`fresh`; rank-`base` убран (ранги из двух recall-источников несравнимы); **`presence` убран** (в v5 он уравнивал «страдавшие» типы внутри набора — в смешанном пуле даёт кросс-типовой перекос, не нужен).

```
rel      : ядро   = (chunkSim + factSim) / 2        // среднее, 0..1
                    // ГАРД: если anchor.factEmbeddings пуст → rel = chunkSim (не делим на 2)
           специи  = chunkSim                         // best/swipe/fact, 0..1
           audience = emotionMatch                     // fearMatch добавляем только если fearType есть
                    // ГАРД: fearType == null → rel = emotionMatch (не делим на 2)
prior    : честный RRF-prior — взвешенное СРЕДНЕЕ по применимым dims
           (type/pillar/scheme/fear/topic), 0..1
fresh    : (1 − depletion)^α
score    : W_REL·rel + W_PRIOR·prior + W_FRESH·fresh   (ΣW = 1)   // бленд — ТОЛЬКО для ранжирования
```

- **Гейт (шаг 5) — на `rel`, НЕ на бленде.** `score` (с prior/fresh) — только для порядка. Иначе высокий prior/fresh протащит слабый по смыслу, а сильный с низким prior — отсечётся. Гейт = семантический порог (как в v5 0.55 на косинусе).
- **factSim** (ядро): для каждого `factEmbedding` кандидата берём max-косинус к любому `factEmbedding` якоря, затем среднее по фактам кандидата → 0..1. Симметрично относительно якоря.
- Почему среднее, а не сумма: сумма даёт 0..2 и ломает единый гейт/MMR; среднее держит 0..1.
- `prior` — та же «честность» по типам, что была в специях (knowledge без pillar/fear не проваливается).

### 3.1 Как фиксируем веса `W_*` (без LLM-judge)

Веса `W_REL/W_PRIOR/W_FRESH` — главный рычаг качества. LLM-judge (deepseek/glm) **в RRF не участвует** (это чистая математика) и шумит/дрейфует → подгонять веса под его composite нельзя. Порядок:
1. **Задаём по приоритету** (очевидно, что важнее): `W_REL` (семантика) > `W_PRIOR` (честность по типам) > `W_FRESH` (свежесть). Старт, напр.: `W_REL=0.6, W_PRIOR=0.25, W_FRESH=0.15`.
2. **Проверяем детерминированным прокси** (без LLM, воспроизводимо) — см. §3.2.
3. Если прокси проседает — правим веса точечно (не по judge).

### 3.2 Детерминированный прокси (для тюнинга, не для judge)

Считается из `BundleResult` + данных якоря, без модели:
- **factCoverage** — доля `anchor.facts`, чей `factEmbedding` матчится (cos > τ, напр. 0.6) хоть одним выбранным core-чанком. Высокий = бандл несёт фактическую суть якоря.
- **typeCoverage** — какие роли/типы попали (anchor/donor/best/fact/swipe/audience): число различных не-anchor типов (или взвешенно).
- **nearDupSurvived** — сколько пар `> DEDUP_TAU` осталось (после дедупа ≈ 0).

Как работает: гоняем `retrieve` по N якорям, смотрим распределение прокси. `factCoverage` низкий → поднять `W_REL`/роль фактов; `typeCoverage` низкий → ослабить гейт/cap'ы; `nearDupSurvived` > 0 → ужесточить `DEDUP_TAU`. Считает чистая функция (можно в `eval/` или отдельный tuning-скрипт), печатается рядом с eval. **judge остаётся только для eval-отчётности (coherence/noise), на отбор и веса не влияет.**

**Где считаем и как связываем с eval:** прокси считаем в `index.ts` (там в области видимости эмбеддинги recall-кандидатов и доноров) → кладём в `BundleResult.proxy`. Дальше:
- `TrackerSnapshot` получает поле `proxy` → пишется и в файл-трекер, и в строку `EvalRun` (новая колонка `proxy Json?`; это eval-таблица, не `Chunk`).
- **judge видит прокси + состав чанков** (id/type/role/score уже в `trace`) → eval-набор получает и детерминированные метрики, и список. Judge — только отчётность.

## 4. Шаги реализации (по файлам — флоу, без кода)

> Везде: типы — в `*types.ts`, константы/веса/пороги — в `config/*`, FSD-изоляция (шаги не импортируют друг друга, общий вход — `index.ts`).

### 4.1 `config/retrieval.config.ts` — новые/обновлённые константы
- `RECALL_GATE` → **0.5** (единый гейт на `rel`, шаг 5; подобрать 0.45–0.5 после eval).
- `RECALL_K` — сколько chunk-кандидатов ядра берём (без гейта).
- `CORE_TOP_K` — сколько лучших ядер остаётся после merge chunk+fact (шаг 1).
- `DEDUP_TAU = 0.9` — near-dup порог (шаг 4).
- `MMR_LAMBDA`, `MMR_OUT` — MMR по всему embedding-пулу (OUT заведомо > суммы cap'ов).
- `RERANK_OUT` — сколько reranked-кандидатов (core+best/swipe) шлём в модель (по умолчанию — все).
- Веса скоринга: `W_REL`, `W_PRIOR`, `W_FRESH` (Σ = 1; **`W_PRESENCE` убран**); `FRESH_ALPHA`, `PRIOR_K` — как есть.
- `SPICE_CAPS` — мягкий верхний предел по типам (best/swipe/fact/audience), tunable.
- `BUDGET_TOKENS = 50000`, `TOKENIZER_MODEL` — как есть.
- Убрать/оставить неиспользуемое: `RRF_TOP`, `SPICE_SEM_GATE`, `SPICE_RERANK`, `CASE_PROOF_MAX`, `AUDIENCE_DEFAULT_LIMIT` — ревизия под новый флоу.

### 4.2 `types/retrieval.types.ts` — контракты
- `ScoredChunk` — добавить `chunkSim?`, `factSim?` (0..1), единый `score` (0..1).
- `Role` — убрать `case_proof` (case → `donor`).
- `Counters` — переопределить под стадии v6: `recallCore/recallSpices/union/dedup/gate/mmr/rerankOut/context`.
- `Composition` — без изменений (счёт по типам).
- Добавить `ProxyMetrics { factCoverage: number; typeCoverage: number; nearDupSurvived: number }` и поле `proxy: ProxyMetrics` в `BundleResult` (считает `index.ts`, читает eval).

### 4.3 `steps/profile/profile.ts` — якорь с фактами
- В `AnchorProfile` добавить `factEmbeddings: number[][] | null` (читаем из БД, не считаем).
- SELECT дополнить `factEmbeddings::text` (Json) для якоря.

### 4.4 `steps/recall/recall.ts` — CORE recall (chunk ∪ fact)
- **chunkVec**: как сейчас, но **без гейта**, top-`RECALL_K`; SELECT дополнить `factEmbeddings::text`.
- **factVec** (JS, core маленький): подгрузить `id, factEmbeddings` всех core-чанков (knowledge/case), посчитать `factSim` к `anchor.factEmbeddings` (см. §3).
- **merge по id**: `chunkSim` и `factSim` → `rel_core=(chunkSim+factSim)/2`; `score` — единый бленд (§3).
  - **ГАРД**: если `anchor.factEmbeddings` пуст → `rel_core=chunkSim` (не усредняем с нулём, иначе постоянный штраф /2).
  - `0` при отсутствии источника — **только защитная заглушка** (нормально оба присутствуют; ноль — anti-pattern, ставим как fallback, чтобы не падать).
- **top-K**: `CORE_TOP_K` лучших ядер по `score` (без MMR).
- Ссылка: `lib/matching.ts` (`cosine`), `lib/rrf.ts` (prior/presence/fresh).

### 4.5 `steps/spices/*` — SPICES recall (кандидаты в общий пул)
- `best/swipe/fact`: chunk-recall (без sem-гейта — гейт теперь единый на шаге 5), вернуть кандидатов с `chunkSim`/`score` (единый бленд); **без** cap и **без** отдельного rerank-пути.
- `audience`: выбор по `emotion/fearType` → `rel=emotionMatch (+ fearMatch)`; **ГАРД**: `fearType==null` → `rel=emotionMatch` (не делим на 2); `score` (единый бленд); без вектора.
- `common.ts` — `makeChunk`/`semanticScore`/`parseVector` оставить; `rerankSpices` убрать (rerank уезжает в шаг 7).
- `caseProof.ts` — **удалить** (case_proof упразднён).
- `spices.ts` — отдаёт плоский список кандидатов (best+swipe+fact+audience) в общий пул.

### 4.6 `steps/dedup/dedup.ts` (новый) — кросс-дедуп (два РАЗДЕЛЬНЫХ канала)
- **Канал 1 — `chunkEmbedding↔chunkEmbedding`** (косинус) между всеми парами, где у обоих есть вектор (ядро↔ядро, ядро↔специи, специи↔специи).
- **Канал 2 — `factEmbeddings↔factEmbeddings`** (max-косинус по парам фактов) **только knowledge↔knowledge** (factEmbeddings есть лишь у knowledge; у fact-специй их нет).
- Пары `> DEDUP_TAU` → оставляем одну (высший `score`).
- **audience — вне дедупа** (нет вектора).
- Ссылка: `lib/matching.ts` (`cosine`).

### 4.7 `steps/depletion/depletion.ts` — фильтр (обязателен)
- Оставить `filterDepletion` (`depletion ≤ DEPLETION_TAU`), применить к объединённому пулу (после дедупа, до/вместе с гейтом).
- Depletion также участвует: в выборе якоря (`anchor.ts`, вес `(1−depletion)^α`) и во `fresh` скоринга.

### 4.8 `steps/mmr/mmr.ts` — один MMR по embedding-пулу
- MMR `λ·rel − (1−λ)·max_sim` по кандидатам **с вектором** (ядро+специи); `MMR_OUT` — на весь пул.
- **audience — вне MMR** (добавляется после MMR, до cap).
- Ссылка: `lib/matching.ts` (`cosine`).

### 4.9 `steps/rerank/rerank.ts` — rerank ядра + best/swipe (slot-preserving)
- Rerank-модель вызывается на **ядре (knowledge/case) + best/swipe** общего пула (только эти 4 типа); **якорь — это запрос (query)**, сам не ранжируется; **fact/audience — без rerank**.
- `RERANK_OUT` — сколько reranked-кандидатов шлём в модель (по умолчанию все).
- **КОНТРАКТ сортировки**: модель иногда возвращает hits не по порядку → **сначала сортируем выход по `index` (или `relevanceScore`)**, только потом применяем.
- **Slot-preserving merge**: rerank переупорядочивает 4 reranked-кандидата **только внутри позиций, которые они занимали** в MMR-списке; fact/audience остаются на своих местах. Шкалы не смешиваются (model relevance не сравнивается с blend-скором fact/audience).
  - Пример: `[K1, B1, F1, K2, S1, A1]` → rerank-порядок `K1>K2>S1>B1` → кладём в слоты K/B/K/S → `[K1, K2, F1, S1, B1, A1]`.
- Degrade → исходный MMR-порядок (бандл не рушим).
- Ссылка: `lib/rerank.ts`, `lib/retry.ts`.

### 4.10 `steps/assemble/assemble.ts` + `assemble.config.ts` — cap → сборка
- **Мягкий per-type cap** (страховочный верхний предел, не главный селектор; tunable/удаляемый после eval).
- Роли: `anchor > donor > best > fact > swipe > audience`; `case → donor` (убрать `case_proof` из `roles.config.ts` и рендера).
- **audience**: 1 чанк = ~3 фразы (предполагается после пере-нарезки), рендер одного заголовка на чанк.
- Атомарный бюджет 50k: блок не режется; `used + tokens > 50k` → отбрасываем целиком, `truncated=true`.

### 4.11 `index.ts` — новый порядок
- `profile → recallCore → recallSpices → union → dedup → depletion → gate → mmr(+audience) → rerank(core+best/swipe) → assemble`.
- Собрать `Counters` под новые стадии; trace — по `input.trace` (см. §5).

## 5. Trace + Eval (обновить под v6, eval остаётся тем же)
- `eval/types.ts` — переопределить `TraceStage`: `recallCore | recallSpices | union | dedup | gate | mmr | rerank | cap`; в `TrackerSnapshot` добавить `proxy: ProxyMetrics`; в `EvalRunRow`/`toEvalRunRow` — поле `proxy`.
- `index.ts` — `snap(...)` собирает снапшоты новых стадий из готовых массивов (без пересчёта); считает `ProxyMetrics` → `BundleResult.proxy`.
- `eval/config.ts` — обновить `JUDGE_PROMPT_VERSION` и промпт judge: добавить в сообщение **прокси + компактный список чанков** (id/type/role/score из trace) как доп. сигнал.
- `eval/{judge,report,db,metrics}.ts` — логика та же (читают `BundleResult` + `trace` + `proxy`); БД — одна таблица `EvalRun` + новая колонка `proxy Json?` (eval-таблица, не `Chunk`).
- **Миграция**: добавить `proxy Json?` в `EvalRun` (новый `prisma/migrations/<ts>_add_evalrun_proxy/migration.sql` + `prisma generate`). Старые строки `EvalRun` можно стереть (не нужны) — `DELETE FROM "EvalRun"` до/после миграции.
- Ссылки: `docs/System/Eval/Feature_EvalKit.md`.

## 6. Конфиг/переменные (сводка)
- `RECALL_GATE=0.5` (гейт на `rel`, tune 0.45–0.5), `RECALL_K`, `CORE_TOP_K`, `DEDUP_TAU=0.9`, `MMR_LAMBDA`, `MMR_OUT`, `RERANK_OUT`.
- `W_REL/W_PRIOR/W_FRESH` (Σ=1, **`W_PRESENCE` убран**), `FRESH_ALPHA`, `PRIOR_K`, `DEPLETION_TAU`.
- `SPICE_CAPS` (мягкие), `BUDGET_TOKENS=50000`, `TOKENIZER_MODEL`.
- Веса `W_*` фиксируем по приоритету (rel>prior>fresh) + проверка детерминированным прокси (§3.1–3.2); judge — только eval.
- Eval: `EVAL_KIT_ENABLED`, `OPENROUTER_API_KEY_EVALKIT` — без изменений.

## 7. Принципы
- Типы — только в `*types.ts`; константы/пороги/веса/пути — только в `config/*`; FSD-изоляция шагов.
- Комментарии — только на неочевидном (единый скоринг 0..1, factSim-агрегация, audience вне MMR/дедупа, degrade).
- Ничего не дублируем: шаги читают `ScoredChunk`/`AnchorProfile`, eval читает `BundleResult` + `trace`.
- Схему `Chunk` не трогаем (`facts/factEmbeddings` уже есть). Rerank-модель/транспорт не трогаем. Запись бандла в БД не трогаем. `EvalRun` — только +`proxy Json?`.

## 8. Тесты (минимальные, в конце)
- `lib/rrf.test.ts` — единый `score` 0..1: ядро `(chunk+fact)/2` + гард (нет factEmbeddings → rel=chunkSim), специи `chunkSim`, audience `emotion` (+fear-гард); prior/fresh (без presence).
- `steps/dedup.test.ts` — канал chunkEmbedding (τ=0.9) + канал factEmbeddings (knowledge↔knowledge); audience не дедупится.
- `steps/rerank.test.ts` — slot-preserving: 4 типа переставляются в своих слотах, fact/audience на местах; контракт сортировки выхода по index.
- `retrieval.test.ts` — `retrieveBundle` с мок-шагами: порядок v6, `Counters` по новым стадиям, `trace` 8 стадий.
- `eval/proxy.test.ts` — детерминированный прокси (factCoverage/typeCoverage/nearDupSurvived) — чистая функция.
- Без интеграционных на реальную БД/LLM.

## 9. Что НЕ трогаем
- Схему `Chunk` (поля `facts/factEmbeddings/factsUsed` уже есть).
- Rerank-модель/транспорт.
- Запись бандла в БД.
- Eval-таблицу `EvalRun` (одна строка на прогон; максимум +`proxy Json?`).
- Документацию (flowState/notes) — обновим после рефакторинга.
