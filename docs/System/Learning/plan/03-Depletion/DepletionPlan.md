> **Статус: НЕ РЕАЛИЗОВАНО (актуализирован 28.12.2026: добавлены точные потоки данных, алгоритм сравнения поста с чанками, формулы и пример расчёта).**
> **Этап 3** в системе [LearningPlan.md](../LearningPlan.md) *(без привязки к Cron — Cron подключается на Этапе 4)*. Актуализирует и заменяет ранний черновик [AccountingPlan.md](../../Accounting/plan/AccountingPlan.md).
> **Пререквизит (делается ДО этого плана):** [EmbeddingCostsReconPlan.md](./EmbeddingCostsReconPlan.md) — вынос `embedBatch` с учётом стоимости в `src/shared/lib/embed/`.
> **Уже готово в БД и коде:** поля `Chunk.depletion`, `Chunk.facts`, `Chunk.factEmbeddings`, `Chunk.factsUsed`, `Chunk.bundleHits`, `Chunk.useCount`, `Chunk.lastUsedAt`, `Chunk.cooldownUntil`; индексы `Chunk(type, depletion)` и `Chunk(type, isHumanFinal)`; 5 фактов + `factEmbeddings` у ядра (`case` и `knowledge`); порог `DEPLETION_TAU = 0.7` в `src/features/retrieval/config/retrieval.config.ts`; строгие контракты `StepCostEntry` / `StepErrorEntry` и `withDbRetry()`.
> **Граница Этапа 3 (утверждено):** реализуем **полный расчёт износа, автономное хранение (`DepletionRun` + кэш-выписку `ChunkDepletionLedger` с `target: dev | cron`) и работу `retrieval` / `pickAnchorByPillar` через кэш и жёсткие фильтры**, **БЕЗ реального списания в таблицу `Chunk`**. Применение к `Chunk` (только для `target = "cron"`) и откат при удалении вынесены в §8 на будущее.

---

# Этап 3. Учёт износа чанков (`Depletion`), кэш-выписка и чистый `retrieval`

**Главная цель Этапа 3:** построить полноценный автономный контур расчёта износа чанков (как надстройку над `PipelineRun`, по аналогии с `ValidationRun`):
1. после каждого успешного `PipelineRun` (включая `dev` — чтобы сразу тестировать и калибровать) извлекать из готового поста (`finalBody`) **вектор поста + атомарные факты поста + векторы фактов** (переиспользуя существующий принцип LLM-извлечения фактов из чанкинга);
2. сравнивать их со **всеми** чанками из `RetrievalBundle.chunks` (разделяя их на **изнашиваемое ядро** `case`/`knowledge` — включая якорь и доноров — и **специи** `fact`/`swipe`) и честно определять, кто участвовал сильно, кто средне, а кто только постоял в бандле;
3. сохранять результат в автономные таблицы **`DepletionRun`** (с собственными `costs` и `stepErrors`) и **`ChunkDepletionLedger`** (`target: dev | cron`, `status = "pending"`) — **не трогая боевую таблицу `Chunk`**;
4. встроить жёсткую отсечку `cooldownUntil` / `depletion > 0.7` **до Top-K / до `rerank`** и чтение кэша (`depletionOverlay`) в `retrieval` и `pickAnchorByPillar`.

---

## 1. Модель износа, шкала и политика по 6 типам чанков

### 1.1. Шкала `depletion` (единая константа `DEPLETION_TAU = 0.7` из `retrieval.config.ts`)

- **`depletion = 0.0`** — абсолютно свежий чанк (износ 0%, свежесть `fresh = 1 - depletion = 1.0`).
- **`depletion = 0.7`** — порог отсечки (`DEPLETION_TAU = 0.7` в `src/features/retrieval/config/retrieval.config.ts`, импортируется в `statistics.config.ts` вместо дубля `FRESH_DEPLETION_THRESHOLD`). Чанк живой, **пока износ ≤ 70% (`depletion ≤ 0.7`, остаток свежести ≥ 30%)**; выше `0.7` — чанк мёртв и отсекается.
- **`depletion = 1.0`** — полностью исчерпан (износ 100%, свежесть `0.0`).
- Автоматического «воскрешения» (`time-decay`) нет: исчерпаемость ядра за ~2,5–3 месяца — осознанная норма, база пополняется новыми `knowledge` и `case`.

### 1.2. Политика по 6 типам чанков

| Тип чанка | Группа в Depletion | Как меняется `depletion` | Cooldown |
|---|---|---|---|
| **`case`** | Изнашиваемое ядро | **Честный подсчёт по фактам** — и для **якоря**, и для **донора** (без хардкода `1.0`!). Якорь без потолка исчерпывается естественно по взятым фактам; для донора потолок штрафа участия `0.35`. | **3-уровневый cooldown** из конфига (`soft` / `medium` / `high`) |
| **`knowledge`** | Изнашиваемое ядро | **Честный подсчёт по фактам** — и для якоря, и для донора (`factsRatio + presencePenalty`, для донора/хаба потолок `presencePenalty = 0.35`). | **3-уровневый cooldown** из конфига (`soft` / `medium` / `high`) |
| **`fact`** | Специя с cooldown | **Без `depletion`** (`plannedDelta = 0`; только `useCount++` / `lastUsedAt`). | Короткий `spice_short` (`7 дн.`) |
| **`swipe`** | Специя с cooldown | **Без `depletion`** (`plannedDelta = 0`; только `useCount++` / `lastUsedAt`). | Короткий `spice_short` (`7 дн.`) |
| **`best`** | Неизнашиваемый эталон | **Игнорируется** (в `ChunkDepletionLedger` не пишется) | Нет |
| **`audience`** | Неизнашиваемый эталон | **Игнорируется** (в `ChunkDepletionLedger` не пишется) | Нет |

---

## 2. Полный алгоритм расчёта: как определяем, какой чанк участвовал сильно, а какой слабо

Ключевая идея: **обе стороны сравниваются в одном и том же представлении** — у каждого чанка ядра в БД уже лежат `chunkEmbedding` + 5 сжатых атомарных тезисов `facts[]` + `factEmbeddings[]`, и из готового поста `finalBody` мы достаём **точно такое же представление**: `postEmbedding` + атомарные факты поста `postFacts[]` + `postFactEmbeddings[]`.

### 2.1. Пошаговый разбор расчёта (6 шагов)

#### Шаг 1. Подготовка входа (из `PipelineRun` + `RetrievalBundle` + `Chunk`)
- Вход: `pipelineRunId`, `target` (`"cron"` если `source === "cron"`, иначе `"dev"`), `finalBody` из `PipelineRun.finalBody`, `chunks[]` из `RetrievalBundle.chunks`.
- По всем `id` из `RetrievalBundle.chunks` загружаем строки из `Chunk` (`id`, `type`, `text`, `facts`, `factEmbeddings`, `factsUsed`, `bundleHits`, `depletion`, `chunkEmbedding`).
- **Ловушка, которую закрываем сразу:** в `RetrievalBundle.chunks[0]` у якоря записано `{ id, type: "anchor", role: "anchor" }` (`assemble.ts:45`), поэтому **реальный `ChunkType` (`case` или `knowledge`) берём из `Chunk`**, а **роль (`anchor` | `donor` | `spice`) — из `RetrievalBundle.chunks`**.
- Разбиваем список чанков бандла на 3 корзины:
  1. **Ядро (`coreChunks`):** все `case` и `knowledge` — **включая якорь (`role = "anchor"`) и всех доноров (`role = "donor"`)**.
  2. **Специи с cooldown (`spiceChunks`):** `fact` и `swipe` (`role = "spice"`).
  3. **Остальные (`best`, `audience`):** отбрасываются, в Depletion не участвуют.

#### Шаг 2. Извлечение фактов финального поста (LLM — переиспользование паттерна чанкинга)
- Один вызов дешёвой LLM (кейс **`depletion_facts`** в `src/config/model-profiles.ts` → `MODEL_CASES`, дешёвая цепочка `base`) получает `finalBody` и возвращает JSON `{ "facts": string[] }` — атомарные факты/тезисы поста в том же стиле, что и в `src/scripts/chunking/{case,knowledge}/llm-validating/`.
- **Важное отличие от чанкинга:** не зажимаем в «ровно 5» — извлекаем **все самостоятельные факты поста (`3–15` штук)**, потому что пост может содержать 4 факта из якоря + 2–3 факта из доноров + 1 цифру из `fact`; обрезка до 5 потеряла бы донорские факты.
- Стоимость фиксируется в `DepletionRun.costs.post_facts` (`StepCostEntry`).

#### Шаг 3. Один батч-эмбеддинг поста и его фактов (1 HTTP-запрос `/embeddings`)
- Собираем один массив строк `[finalBody, ...postFacts]` и вызываем `embedBatch()` из `src/shared/lib/embed/` (`qwen/qwen3-embedding-8b`).
- Получаем за **один запрос**:
  - `postVec = vectors[0]` (вектор всего поста);
  - `postFactVecs = vectors.slice(1)` (векторы каждого факта поста);
  - `embedCost` → пишется в `DepletionRun.costs.embeddings` (`StepCostEntry`).

#### Шаг 4. Векторный матчинг каждого чанка (чистая математика, 0$)
Для **каждого** чанка ядра `c ∈ coreChunks` (и для **якоря**, и для каждого **донора**):
1. **Общий сигнал близости чанка целиком к посту (`chunkSim`):**
   $$\text{chunkSim}(c) = \cos(\text{postVec},\ c.\text{chunkEmbedding})$$
   Показывает, насколько целиком тема/сюжет чанка `c` отразились в посте (сохраняется в `factMatches` для отладки и калибровки).
2. **Пофактовая матрица `chunkFacts × postFacts`:**
   Для каждого **ещё не использованного** факта `i` чанка `c` (где `i ∉ existingFactsUsed` и есть `c.factEmbeddings[i]`):
   $$\text{maxSim}(c, i) = \max_{j=0..M-1} \cos\big(c.\text{factEmbeddings}[i],\ \text{postFactVecs}[j]\big)$$
   Запоминаем лучший совпавший факт поста `bestPostFact = postFacts[j*]` и его `maxSim`.
3. **Разделение каждого факта `(c, i)` по двум порогам (`DEPLETION_SIM_LOW`, `DEPLETION_SIM_HIGH`):**
   - `maxSim ≥ τ_high` (стартовый ориентир `0.78`, уточняется калибровкой) → **`used = true`** (`decision = "vector"`);
   - `maxSim < τ_low` (стартовый ориентир `0.55`) → **`used = false`** (`decision = "none"`);
   - `τ_low ≤ maxSim < τ_high` → попадает в общий список **серой зоны** `greyZoneItems[]`.

Для **специй `fact` / `swipe`** (`c ∈ spiceChunks`):
- Дешёвый диагностический расчёт в памяти (`0$`): `chunkSim = max(cos(postVec, c.chunkEmbedding), max_j cos(postFactVecs[j], c.chunkEmbedding))`.
- В `ChunkDepletionLedger` пишется запись с `role = "spice"`, `plannedDelta = 0`, `plannedBundleHit = true`, `plannedCooldownTier = "spice_short"`, `plannedCooldownDays = 7`, `plannedCooldownUntil = now + 7d` (и `chunkSim` в `factMatches` для аналитики, реально ли цифра/приём пригодились).

#### Шаг 5. LLM-судья серой зоны (0 или 1 вызов LLM на весь пост)
- Если `greyZoneItems.length === 0` → LLM не вызывается (`DepletionRun.costs.fact_judge` = `0/0/0`).
- Если есть спорные факты (обычно 2–6 штук на весь пост) → **один** вызов LLM (тот же кейс `depletion_facts`) получает `finalBody` + пронумерованный список `{ itemId, chunkFact, closestPostFact }` и отвечает строго JSON `{ "results": [{ "itemId": "...", "used": true | false }] }`.
- Ответ валидируется Zod; стоимость пишется в `DepletionRun.costs.fact_judge` (`StepCostEntry`).

#### Шаг 6. Формула `plannedDelta` и 3-уровневого `cooldown` для каждого чанка ядра
Для каждого `c ∈ coreChunks` объединяем векторные + LLM-подтверждённые факты `newlyMatched: number[]`:

```text
existingFactsUsed = parseNumArray(c.factsUsed)          // напр. [1]
mergedFactsUsed   = uniqueSorted(existingFactsUsed ∪ newlyMatched)
newBundleHits     = c.bundleHits + 1

// 1. Доля использованных фактов (guard при пустых facts)
factsRatio = c.facts.length > 0 ? mergedFactsUsed.length / c.facts.length : 0

// 2. Штраф за присутствие в бандле
//    - для доноров (в т.ч. хабов): +0.03 за попадание с потолком 0.35
//    - для якоря: без искусственного потолка (якорь почти всегда отдаёт 3–5 фактов)
presencePenalty = c.role === "anchor"
  ? newBundleHits * 0.03
  : min(0.35, newBundleHits * 0.03)

// 3. Новый баланс и прирост plannedDelta (СТРОГО дельта поверх текущего c.depletion!)
nextDepletion = min(1.0, factsRatio + presencePenalty)
plannedDelta  = max(0, round4(nextDepletion - c.depletion))

// 4. Уровень cooldown по величине отдачи в этом посте (из конфига COOLDOWN_TIERS)
//    Важно: 1 факт из 5 = 0.20, + 0.03 bundleHit = 0.23 → порог medium = 0.25,
//    чтобы 1 взятый факт попадал ровно в medium, а 2+ фактов (≥ 0.40) — в high!
cooldownTier =
  plannedDelta <= 0.10 ? "soft"   (5 дн.)   // 0 фактов (только участие +0.03)
  plannedDelta <= 0.25 ? "medium" (14 дн.)  // ~1 факт из 5 (+0.20..0.23)
                       : "high"   (30 дн.)  // 2+ фактов (≥ 0.40) — сильное участие / якорь
```

### 2.2. Наглядный числовой пример на одном посте (все чанки свежие, `depletion = 0`)

Допустим, пост сгенерирован из бандла: **1 якорь (`CASE_0012`) + 3 донора (`KNOW-0001`, `KNOW-0004`, `CASE_0031`) + 2 специи (`F-0014`, `SW-0008`) + 4 `best` + 2 `audience`**:

| Чанк | Роль | Взято фактов из 5 | `factsRatio` | `presencePenalty` | `nextDepletion` | `plannedDelta` | Тир `cooldown` | Что пишется в `ChunkDepletionLedger` |
|---|---|---:|---:|---:|---:|---:|---|---|
| `CASE_0012` | `anchor` | 4 из 5 (`[0,1,2,4]`) | `0.80` | `0.03` | `0.83` (> `0.7` → мёртв) | **`+0.83`** | `high` (**30 дн.**) | `pending`, `plannedFactsUsed=[0,1,2,4]` |
| `KNOW-0001` (хаб) | `donor` | 2 из 5 (`[1,3]`) | `0.40` | `0.03` (кап `0.35`) | `0.43` | **`+0.43`** | `high` (**30 дн.**) | `pending`, `plannedFactsUsed=[1,3]` |
| `KNOW-0004` | `donor` | 1 из 5 (`[2]`) | `0.20` | `0.03` (кап `0.35`) | `0.23` | **`+0.23`** | `medium` (**14 дн.**) | `pending`, `plannedFactsUsed=[2]` |
| `CASE_0031` | `donor` | 0 из 5 (`[]`) | `0.00` | `0.03` (кап `0.35`) | `0.03` | **`+0.03`** | `soft` (**5 дн.**) | `pending`, `plannedFactsUsed=[]` |
| `F-0014` (`fact`) | `spice` | — | — | — | — | **`0.00`** | `spice_short` (**7 дн.**) | `pending`, `plannedDelta=0` |
| `SW-0008` (`swipe`) | `spice` | — | — | — | — | **`0.00`** | `spice_short` (**7 дн.**) | `pending`, `plannedDelta=0` |
| `BEST-*`, `AUD-*` | — | — | — | — | — | — | — | **Не пишутся** |

> **Что сразу видно из таблицы:**
> - Якорь, из которого взяли 4 факта из 5, **естественно** получает `0.83` (> `0.70`) и больше не выбирается без всякого костыльного хардкода `1.0`. Если же пост взял из якоря только 2 факта — чанк получит `0.43` + `high` cooldown 30 дней и позже сможет ещё раз послужить.
> - Донор-хаб, который реально отдал 2 факта, уходит в `high` cooldown на 30 дней (`+0.43`); донор с 1 фактом — в `medium` на 14 дней (`+0.23`); донор, который просто стоял в бандле и ничего не отдал — получает лишь `+0.03` и короткий `soft` cooldown 5 дней.

---

## 3. Сквозные потоки данных (2 контура: Запись после прогона и Чтение кэша в `retrieval`)

### Поток 1. Расчёт и запись в кэш-выписку (надстройка после `PipelineRun`)

```mermaid
flowchart TD
    PR["PipelineRun завершён (status = generated)\nfinalBody + RetrievalBundle.chunks"] -->|"вызов надстройки\n(target = cron | dev)"| LOAD["1. Загрузка Chunk по IDs из RetrievalBundle\n• реальный type (case/knowledge) берём из Chunk\n• делим на coreChunks / spiceChunks / ignore"]

    LOAD -->|"coreChunks + finalBody"| PF["2. LLM: извлечение postFacts[] (3–15 шт.)\nкейс depletion_facts → DepletionRun.costs.post_facts"]
    PF -->|"finalBody + postFacts[]"| EMB["3. 1 батч embedBatch (qwen3-embedding-8b)\n→ postVec + postFactVecs[]\n→ DepletionRun.costs.embeddings"]

    EMB --> MATCH["4. Векторный матчинг в памяти (0$)\n• chunkSim = cos(postVec, chunkEmbedding)\n• maxSim(c, i) = max cos(factEmb[i], postFactVecs)"]

    MATCH -->|"maxSim ≥ τ_high"| VEC_YES["used = true (vector)"]
    MATCH -->|"maxSim < τ_low"| VEC_NO["used = false (none)"]
    MATCH -->|"τ_low ≤ maxSim < τ_high"| GREY["5. Серая зона (1 вызов LLM)\nкейс depletion_facts → DepletionRun.costs.fact_judge"]

    VEC_YES & VEC_NO & GREY --> CALC["6. Расчёт по каждому чанку\n• plannedFactsUsed (number[])\n• plannedDelta = max(0, nextDepletion - chunk.depletion)\n• cooldownTier (soft 5d / medium 14d / high 30d / spice 7d)"]

    LOAD -->|"spiceChunks (fact/swipe)"| SPICE_ROW["plannedDelta = 0\nspice_short = 7d\n(+ диагностика chunkSim)"]

    CALC & SPICE_ROW --> TX["7. Транзакция БД (withDbRetry)\n• INSERT DepletionRun (costs, stepErrors, statsJson)\n• INSERT ChunkDepletionLedger (status=pending, target=dev|cron)\n⚠️ Таблица Chunk НЕ изменяется!"]
```

### Поток 2. Чтение кэша (`depletionOverlay`) и жёсткие фильтры в `pickAnchorByPillar` и `retrieval`

```mermaid
flowchart TD
    ORCH["Оркестратор / CLI / тест"] -->|"1. getPendingDepletionOverlay({ target, excludeReviewSetId? })"| LEDGER[("ChunkDepletionLedger\nWHERE status='pending'\nAND target=$target\nAND expiresAt > NOW()\nAND reviewSetId IS DISTINCT FROM $exclude")]

    LEDGER -->|"чистый JS-объект\n(без JOIN в retrieval)"| OV["DepletionOverlay\n• lockedAnchorIds\n• softCooldownAnchorIds\n• cooldownCoreIds (plannedCooldownUntil > now)\n• cooldownSpiceIds (plannedCooldownUntil > now)\n• donorPenalty: Map<chunkId, deltaSum / divisor>"]

    OV -->|"2a. pickAnchorByPillar(pillar, overlay)"| PICK["SQL WHERE:\n• type IN (case, knowledge)\n• pillar @> [pillar]\n• depletion <= 0.7\n• cooldownUntil IS NULL OR <= NOW()\nJS: убрать locked/soft/cooldownCore\n• отсечь effectiveDepletion > 0.7\n• вес (1 - effectiveDepletion)^α\n• пусто → throw NoAvailableAnchorError"]

    OV -->|"2b. retrieveBundle({ anchorId, depletionOverlay })"| RET["Параллельный recall"]

    RET --> RC["recallCore (ДО CORE_TOP_K = 8!)\nSQL WHERE:\n• id != anchorId\n• depletion <= 0.7\n• cooldownUntil IS NULL OR <= NOW()\nJS (до slice(0, 8)):\n• убрать cooldownCoreIds\n• effectiveDepletion = min(1, dep + penalty)\n• отсечь > 0.7, пересчитать fresh()"]

    RET --> SP["selectFact / selectSwipe\nSQL WHERE:\n• cooldownUntil IS NULL OR <= NOW()\nJS: убрать cooldownSpiceIds"]

    RET --> BS["selectBest / selectAudience\n(без depletion и без cooldown)"]

    RC & SP & BS --> PIPE["union → dedup → filterDepletion(только ядро)\n→ gate(rel ≥ 0.5) → MMR → rerankCore → assembleBundle"]
```

### Поток 3. Почему `cooldown` отсекается ЖЁСТКО до `rerank` (а не «если очень высоко — возьмём»)

- Если разрешать «высокая релевантность пробивает `cooldown`», то `cooldown` перестанет работать именно на хабовых чанках и универсальных специях — у них всегда самый высокий cosine, и они будут пробивать собственный `cooldown` в каждом втором посте.
- Чёткое разделение двух механизмов:
  - **Мягкое замедление** уже делает `fresh = (1 - effectiveDepletion)^α` в `blendScore` (пока `depletion ≤ 0.7`, чанк теряет приоритет плавно, но может выиграть за счёт высокой релевантности).
  - **Жёсткая пауза от повторов подряд** — это `cooldown` (`soft = 5 дн.`, `medium = 14 дн.`, `high = 30 дн.`, `spice_short = 7 дн.`), который отсекает чанк **до Top-K и до платного `rerank`**.

---

## 4. Схема БД: `DepletionRun` + `ChunkDepletionLedger`

Разделение повторяет автономный паттерн `ValidationRun`: `DepletionRun` хранит стоимость (`costs`), ошибки (`stepErrors`), длительность и сводку 1 раз на прогон (не трогая 7 шагов `PipelineRun.costs`), а `ChunkDepletionLedger` — лёгкую выписку/кэш по чанкам.

```prisma
enum DepletionTarget {
  dev
  cron
}

enum DepletionRunStatus {
  done
  failed
}

enum DepletionLedgerStatus {
  pending
  committed
  reverted
}

enum DepletionChunkRole {
  anchor
  donor
  spice
}

enum CooldownTier {
  none
  soft
  medium
  high
  spice_short
}
```

### 4.1. `DepletionRun` (1 строка на анализ прогона)

| Поле | Тип | Назначение |
|---|---|---|
| `id` | `String @id @default(cuid())` | PK |
| `pipelineRunId` | `String?` | FK → `PipelineRun.id` (`onDelete: SetNull`) |
| `target` | `DepletionTarget` (`dev \| cron`) | Контур; на `dev` запускается всегда для тестов, но не применяется к `Chunk` |
| `status` | `DepletionRunStatus` (`done \| failed`) | Итог анализа |
| `costs` | `Json?` | Строгий `StepCostsMap<"post_facts" \| "embeddings" \| "fact_judge">` (`cost / goodCost / wastedCost`) |
| `stepErrors` | `Json?` | Строгий `StepErrorEntry<"post_facts" \| "embeddings" \| "fact_judge">[]` с обязательным `ErrorCode` |
| `durationMs` | `Int?` | Общее время расчёта |
| `postFacts` | `Json?` | `string[]` — извлечённые факты финального поста (для отладки и калибровки; огромные 4096-dim векторы в БД не храним) |
| `thresholdsSnapshot` | `Json?` | `{ simLow, simHigh, presenceStep, presenceCap, cooldownTiers }` |
| `statsJson` | `Json?` | `{ postFactsCount, coreChunksCount, spiceChunksCount, factsChecked, vectorHits, greyZoneCount, llmHits }` |
| `createdAt` | `DateTime @default(now())` | Время расчёта |

Индексы: `(pipelineRunId)`, `(target, createdAt)`.

### 4.2. `ChunkDepletionLedger` (кэш / выписка по чанкам)

| Поле | Тип | Назначение |
|---|---|---|
| `id` | `String @id @default(cuid())` | PK |
| `depletionRunId` | `String?` | FK → `DepletionRun.id` (`onDelete: Cascade`) |
| `chunkId` | `String` | FK → `Chunk.id` (`onDelete: Cascade`) |
| `pipelineRunId` | `String?` | FK → `PipelineRun.id` (`onDelete: SetNull`) |
| `reviewSetId` | `String?` | Резерв под Этап 4 `Cron` (на Этапе 3 без FK, `nullable`) |
| `postId` | `String?` | FK → `Post.id` (`onDelete: SetNull`; заполняется при будущем `commit`) |
| `target` | `DepletionTarget` (`dev \| cron`) | Разделение тестового (`dev`) и боевого (`cron`) кэша в одной таблице |
| `role` | `DepletionChunkRole` (`anchor \| donor \| spice`) | Роль чанка в прогоне |
| `plannedDelta` | `Float` | Прирост износа (`nextDepletion - existingDepletion`); для `fact`/`swipe` = `0` |
| `plannedFactsUsed` | `Json?` | `number[]` — индексы новых совпавших фактов (`0..N-1`) |
| `plannedBundleHit` | `Boolean` | Участие в бандле |
| `plannedCooldownTier` | `CooldownTier` | `none \| soft \| medium \| high \| spice_short` |
| `plannedCooldownDays` | `Int?` | Длительность cooldown в днях из конфига |
| `plannedCooldownUntil` | `DateTime?` | Вычисленная дата окончания кэшированного cooldown |
| `factMatches` | `Json?` | `{ chunkSim, facts: [{ index, maxSim, decision, matchedPostFact }] }` для калибровки и аудита |
| `status` | `DepletionLedgerStatus` (`pending \| committed \| reverted`) | Статус записи |
| `expiresAt` | `DateTime` | Lease/TTL брони (`createdAt + 21 день`) |
| `createdAt` | `DateTime @default(now())` | Когда создана запись |
| `resolvedAt` | `DateTime?` | Когда переведена в `committed` / `reverted` |

Индексы:
- Partial index (в ручной SQL-миграции): `(target, chunkId, reviewSetId) WHERE status = 'pending'`;
- `(pipelineRunId, status)`, `(reviewSetId, status)`, `(depletionRunId)`.

**SQL-правило для `NULL`:** на Этапе 3 `reviewSetId` равен `NULL`, поэтому в `getPendingDepletionOverlay()` строго используется `"reviewSetId" IS DISTINCT FROM $excludeReviewSetId` (а не `!=`, который при `NULL` возвращает `false`).

---

## 5. Конфиг, модели и контракты

1. **Конфиг Depletion (`src/features/depletion/config/depletion.config.ts`):**
   - `DEPLETION_SIM_LOW` / `DEPLETION_SIM_HIGH` (стартовые `0.55` / `0.78`, уточняются калибровкой);
   - `PRESENCE_PENALTY_STEP = 0.03`, `DONOR_PRESENCE_PENALTY_CAP = 0.35`;
   - `COOLDOWN_TIERS`: `soft` (`≤ 0.10` → `5` дн.), `medium` (`≤ 0.25` → `14` дн.), `high` (`> 0.25` → `30` дн.), `spice_short` (`7` дн.);
   - `PENDING_LEASE_DAYS = 21`;
   - порог отсечки `DEPLETION_TAU = 0.7` **остаётся в `src/features/retrieval/config/retrieval.config.ts`** (не переносится в `depletion`).
2. **Кейс модели (`src/config/model-profiles.ts`):**
   - добавить `depletion_facts` в `MODEL_CASES` (цепочка `base`: `[DS_1214, MISTRAL_NANO]`, независима от `ModelProfile`, чтобы `Depletion` был дешёвым и стабильным).
3. **Автономный контракт стоимости (`src/shared/lib/costs.ts`):**
   - добавить `DEPLETION_COST_STEPS = ["post_facts", "embeddings", "fact_judge"] as const` — читается теми же `normalizeStepCostsMap()` и `sumStepCostBreakdown()`, не затрагивая `PIPELINE_COST_STEPS`.
4. **Интеграция в `runPipeline` (`src/features/pipeline/index.ts`, `types.ts`):**
   - в `PipelineDeps` добавить опциональный `depletionOverlay?: DepletionOverlay` (проброс в `pickAnchor` и `retrieve`) и хук пост-шага;
   - после `status = "generated"` запускается `runDepletionAnalysis(...)` (для `dev` и `cron` всегда), при сбое пишет `DepletionRun(status = "failed")` и не ломает готовый `PipelineRun`. Если сам `PipelineRun` упал раньше — `Depletion` не вызывается.

---

## 6. Синхронизация со Статистикой (`src/features/statistics/`)

1. **`statistics.config.ts`:** заменить захардкоженный `FRESH_DEPLETION_THRESHOLD = 0.7` импортом `DEPLETION_TAU` из `src/features/retrieval/config/retrieval.config.ts`.
2. **`buildInventorySnapshot()` (`snapshots.ts`) и `InventorySection.tsx`:**
   - `availableCount` для `case`/`knowledge`: `depletion <= DEPLETION_TAU AND (cooldownUntil IS NULL OR cooldownUntil <= now())`;
   - `availableCount` для `fact`/`swipe`: `cooldownUntil IS NULL OR cooldownUntil <= now()`;
   - `availableCount` для `best`/`audience`: `total`;
   - `avgDepletion`: `number | null` — считать и показывать **только для `case` и `knowledge`**.
3. **Проверка запаса недели (`checkWeeklyAnchorCapacity`):** проверяет запас свежих якорей по 4 пилларам против недельной схемы `4 разных пиллара + 3 повтора (из пилларов с наибольшим запасом) = 7 постов` — заранее сигнализирует в статистике о нехватке данных до запуска крона.
4. **`RESERVED_LEARNING_SLOTS` (`stats.types.ts`):** актуализировать нумерацию (`Этап 3: Depletion`, `Этап 4: Cron`, `Этап 5: Editorial`, `Этап 6: SelfLearning`).

---

## 7. Калибровка и тестирование Этапа 3

1. **Read-only калибровка (`npm run depletion:calibrate`):** прогоняет детектор на 15–30 готовых `PipelineRun` из БД без записи в БД, выводит распределение `chunkSim` и `maxSim` по фактам якоря и доноров для точного подбора `τ_low` / `τ_high`.
2. **Живые тесты через `target = "dev"`:** каждый `dev`-прогон пишет `DepletionRun` + `ChunkDepletionLedger` (`target = "dev"`, `status = "pending"`), `Chunk` остаётся на `0.0`. Тест проверяет, что `getPendingDepletionOverlay({ target: "dev" })` корректно блокирует чанки на `cooldown` и штрафует/отсекает доноров до `CORE_TOP_K`. Перед выходом в прод `dev`-записи чистятся одним `DELETE WHERE target = 'dev'`.
3. **Unit-тесты (`test:depletion`, `test:retrieval`, `test:statistics`):** формула `plannedDelta` (якорь vs донор, потолок `0.35`, guard `facts = []`, 3 тира cooldown `≤0.10 / ≤0.25 / >0.25`), `recallCore` с `overlay` до `CORE_TOP_K` и `id != profile.id`, `selectFact`/`selectSwipe` с `cooldownUntil`, `NoAvailableAnchorError` + `checkWeeklyAnchorCapacity`, `IS DISTINCT FROM` при `reviewSetId = null`.

---

## 8. На будущее (Этапы 4–5: применение к `Chunk` и откат — на Этапе 3 НЕ реализуем)

1. **Применение (`commit`) к таблице `Chunk` (только `target = "cron"`):**
   - При утверждении 1-го места копирайтером в одной транзакции (`withDbRetry`):
     `UPDATE "ChunkDepletionLedger" SET status = 'committed', "postId" = $postId, "resolvedAt" = NOW() WHERE "pipelineRunId" = $winnerRunId AND target = 'cron' AND status = 'pending' RETURNING ...`
   - По вернувшимся строкам обновляются `Chunk.factsUsed` (merge `number[]`), `Chunk.bundleHits`, `Chunk.useCount`, `Chunk.lastUsedAt`, `Chunk.depletion` (по формуле §2.1) и `Chunk.cooldownUntil` (по `plannedCooldownDays`).
   - 2-е/3-е места и `Reject All` → `pending → reverted` (без изменения `Chunk.depletion`) + опциональный `soft-cooldown` на роль якоря.
2. **Откат (`rollback`) при удалении `Post` / `PipelineRun`:**
   - При удалении `PipelineRun` / `Post`, по которому уже был `commit`, соответствующие строки в `ChunkDepletionLedger` переводятся в `reverted` (или удаляются), затем вызывается **`recomputeChunkDepletion(affectedChunkIds)`**, которая пересчитывает поля `Chunk` строго из оставшихся `committed`-строк. Для этого на `pipelineRunId` и `postId` стоит `onDelete: SetNull`.
3. **Сверка (`reconcileChunkDepletion`):** аудит баланса `Chunk` против `committed`-истории `ChunkDepletionLedger`.
