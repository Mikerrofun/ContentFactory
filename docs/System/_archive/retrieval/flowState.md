> **Архив.** Стадии fusion/donors в текущем `retrieval/index.ts` отсутствуют. Актуально: `docs/System/Retrieval/feature/RetrievalV6Feature.md`.

# Retrieval — Flow State

Состояние на каждом шаге — это **список кандидатов + их `score`**. Якорь `AnchorProfile` — это «запрос»: с ним сравниваются все кандидаты. Ниже — что с чем сравниваем, как набиваются скоры и как в итоге собирается бандл.

## 1. Сравнения (что с чем)

| Сравнение | Где | Что берётся |
|---|---|---|
| **Якорь ↔ кандидат** (сходство) | recall, fusion, spices | поля якоря vs поля кандидата (embedding + type/pillar/scheme/fear/topic) |
| **Кандидат ↔ уже выбранные** (разнообразие) | MMR | `chunkEmbedding` (косинус) |
| **Якорь ↔ документ** (релевантность) | rerank | `text` якоря vs `text` кандидата (модель) |
| **Кандидат ↔ кандидат** (дубли/роль) | assemble | `id` (дедуп), роль |

## 2. Состояния по шагам

| Шаг | Вход | Состояние/выход | Как считается score |
|---|---|---|---|
| 0 profile | `anchorId` | `AnchorProfile` (+embedding, pillars[]) | — |
| 1 recall (ядро) | anchor.embedding | `ScoredChunk[]` (core, top-120) | `score = 1 − (anchor <=> cand)` (косинус), гейт `≥0.55` |
| 2 fusion | recall | top-50 | `base·(1+PRIOR_K·prior) + presence·rel + fresh` |
| 3 depletion | fused | выжившие | фильтр `depletion ≤ 0.7` |
| 4 MMR | выжившие | ~12 | `λ·rel − (1−λ)·max_sim` (итеративно) |
| 5 rerank (ядро) | ~12 | 8 | `relevance_score` модели; degrade → RRF |
| 6 donors | reranked | top-8 | по итоговому score |
| 7 spices | profile, donors | best/swipe/fact/audience + caseProofIds | см. §4 |
| 8 assemble | всё | `BundleResult` | роль + бюджет (§5) |

## 3. Как набиваются скоры

**Честный RRF (`lib/rrf.ts`), общий для ядра и best/swipe/fact:**
```
base    = 1 / (RRF_K + rank)                       // rank — позиция в recall (по косинусу)
dims    = только заполненные у ОБОИХ (type/pillar/scheme/fear/topic)
prior   = Σ(w_i·match_i) / Σ(w_i)                  // взвешенное СРЕДНЕЕ, 0..1 (не сумма!)
presence= (filled − min) / (max − min)             // ОТНОСИТЕЛЬНАЯ заполненность в наборе, 0..1
fresh   = w_fresh · (1 − depletion)^α
score   = base·(1 + PRIOR_K·prior) + w_presence·presence + fresh
```
Почему так: `prior` нормируется по применимым полям → knowledge (без pillar/fear) не «проваливается»; `presence` относительный → «кто полнее остальных», без абсолютного перекоса «больше полей = больше».

**MMR:** `value = λ·relevance − (1−λ)·max_sim`; `relevance = score/maxScore`; итеративно берём max, пока ~12.

**Rerank:** модель возвращает `relevance_score` по индексу → пересортировка; при ошибке/выключении — исходный RRF-порядок (degrade).

## 4. Специи (best/swipe/fact/audience)

Скоринг специй (best/swipe/fact) = **вектор (recall по `chunkEmbedding` якоря) + честный `rrfScore` (сравнение по полям, заполненным у ОБОИХ) + относительный `presence`** (более заполненные в наборе — в выигрыше). **Rerank — только у best/swipe** (у fact/audience его нет).

- **best/swipe:** recall → semantic-гейт `≥0.55` → `score = rrfScore(rank)` + относительный `presence` → **rerank** → cap (best 3 / swipe 2).
- **fact:** recall → **без** semantic-гейта и **без** rerank → фильтр `canPublish∈{yes,partial}` → `rrfScore` + `presence` → cap 10.
- **audience:** без скора/вектора/rerank; `(emotion==anchor.emotion) + (fearType==anchor.fearClosed[0])`; cap 5.
- **case_proof:** 2-3 из доноров (type=case) по пересечению `fearClosed` с якорем.

## 5. Сборка бандла и выбор «самого верного»

1. **Единицы**: якорь + доноры (knowledge→`donor`, case→`case_proof`) + специи (best/fact/swipe/audience).
2. **Сортировка**: приоритет роли (`anchor > donor > best > fact > swipe > case_proof > audience`) → затем `score` ↓.
3. **Дедуп** по `id`.
4. **Бюджет 50k, атомарно**: блок не режется; `used + tokens > 50k` → отбрасываем целиком, `truncated=true`, идём к следующему.
5. **Рендер** по типу: swipe — text+structure/patternsToBorrow/doNotCopy; best — text; fact — text+allowedContext/forbidden; audience — фразы; donor/case_proof — text.
6. **Итог**: `context` + `chunks[]` (id/type/role/score) + `composition` (счёт по типам) + `counters` (recall→rrf→depletion→mmr→rerankIn→rerankOut→context) + `truncated`.

**«Самое верное»** = кандидаты с максимальным `score` после всех стадий, ограниченные гейтами, cap'ами, бюджетом и приоритетом ролей.