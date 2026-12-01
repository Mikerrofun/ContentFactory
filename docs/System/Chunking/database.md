# База чанков: типы, поля, где заполняются и где участвуют

Снимок на 02.12.2026. Модель `Chunk` (Postgres/Prisma, `prisma/schema.prisma`). Один тип = один JSON-файл в `data/chunks/<type>/` + строка в БД.

Легенда статуса: **используется** — поле реально влияет на retrieval/сборку; **будущее** — заполнено/зарезервировано, но в retrieval v1 не участвует.

---

## 0. Общее для всех типов

| Поле | Тип | Заполняется | Участвует |
|---|---|---|---|
| `id` | String (PK) | чанкер (`PF-`, `CASE_`, `BEST-`, `SW-`, `AUD-`, `KNOW-####`) | везде (ключ, дедуп, якорь) |
| `type` | enum ChunkType | чанкер/load | recall (фильтр ядра/специй), assemble (роль) |
| `text` | String | чанкер | recall (эмбеддинг), rerank (док), assemble (рендер) |
| `chunkEmbedding` | vector(4096) | `embed.ts` (OpenRouter) | recall (косинус), MMR, semantic-гейт специй |
| `embeddingHash/Model/Dims` | String/Int | `embed.ts` | **будущее** (кэш/версия эмбеддинга) |
| `sourcePath` | String | чанкер | **будущее** (происхождение/аудит) |
| `depletion` | Float (0=свежий,1=исчерпан) | load (create=0) | fusion (fresh-вес), фильтр `≤0.7` |
| `pillar` | **Json? (массив строк)** | чанкер (single→`["X"]`) / LLM (knowledge 1–3) | fusion `matchPillar`, spices `matchPillar` |
| `llmProcessedAt/Model/PromptVersion` | String/DateTime | LLM-проход | **будущее** (аудит) |

**Pillar — массив.** Для best/swipe/case чанкер кладёт один `["HUMAN"]`; для knowledge LLM даёт 1–3 (`PILLARS_MIN=1`, `PILLARS_MAX=3`, из `PROOF/METHOD/TRUST/HUMAN`).

**depletion:** `0` = свежий, `1` = исчерпан. Retrieval: `+ w_fresh·(1−depletion)^α` и фильтр `depletion ≤ 0.7`. Износ накапливает Этап 5 (пока не реализовано).

---

## 1. `fact` (number-guard) — 98 шт

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (regex-список) | recall, assemble (рендер «Факты») | исп. |
| `canPublish` | чанкер (`yes/partial/no`) | spices `selectFact` фильтр `∈{yes,partial}` | исп. |
| `chunkEmbedding` | embed | recall, semantic | исп. |
| `pillar` | — (0/98) | fusion/spices matchPillar | будущее (не заполнено) |
| `allowedContext` | — (0/98) | assemble (рендер «Можно: …») | будущее |
| `forbidden` | — (0/98) | assemble (рендер «Нельзя: …») | будущее |
| `numberValue` | — (0/98) | number-guard дедуп/учёт | будущее |
| `period` | — (0/98) | number-guard учёт | будущее |
| `depletion` | load (98/98) | fresh/фильтр | исп. |

> Контент-фильтры (что можно/нельзя писать) в retrieval НЕ делаем — это этап промпта.

## 2. `case` — 68 шт

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (regex-блоки START/GOAL/…) | recall, rerank, assemble | исп. |
| `topic` | чанкер (regex) | fusion `matchTopic` | исп. (65/68) |
| `pillar` | чанкер (regex) | fusion/spices `matchPillar` | исп. (68/68) |
| `fearClosed` | **LLM** (`llm:validate case`) — какие страхи закрывает | fusion `matchFear`, `case_proof` (пересечение с якорем) | исп. (68/68) |
| `chunkEmbedding` | embed | recall, MMR | исп. |
| `depletion` | load (0) | fresh/фильтр | исп. |
| `cooldownUntil` | — (0/68) | **будущее** (кулдаун кейса) | будущее |

## 3. `best` (эталон стиля) — 64 шт

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (regex-блоки) | recall, rerank, assemble (рендер «Эталон стиля») | исп. |
| `pillar` | чанкер | fusion/spices `matchPillar` | исп. (64/64) |
| `format` | чанкер (A–M) | fusion `matchScheme`, spices `matchFormat` | исп. (10/64) |
| `sScheme` | **LLM** (`llm:validate best`) | fusion `matchScheme` | исп. (60/64) |
| `closingType` | **LLM** | fusion `matchScheme` | исп. (64/64) |
| `markers` | **LLM** (fear/bio/emotional/anti) | **будущее** (после рефактора в скоринге не участвует) | будущее (64/64) |
| `chunkEmbedding` | embed | recall, semantic-гейт | исп. |
| `depletion` | load (0) | fresh | исп. |

## 4. `swipe` (морф-шаблон) — 56 шт

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (карточка-шаблон) | recall, rerank, assemble (рендер «Морф-шаблон») | исп. |
| `pillar` | чанкер | fusion/spices `matchPillar` | исп. (56/56) |
| `format` | чанкер | spices `matchFormat` | исп. (56/56) |
| `whyItWorks` | чанкер (regex) | assemble (рендер «Приёмы») | исп. |
| `structure` | чанкер | assemble (рендер «Структура») | исп. |
| `patternsToBorrow` | чанкер | assemble (рендер «Приёмы») | исп. |
| `doNotCopy` | чанкер | assemble (рендер «Не копировать») | исп. |
| `chunkEmbedding` | embed | recall, semantic-гейт | исп. |
| `depletion` | load (0) | fresh | исп. |

## 5. `audience` (язык/узнавание) — 118 шт

> Новый паттерн: **1 чанк ≈ 3 фразы одной секции** (склейка переводом строки, `PHRASES_PER_CHUNK=3`). `text` = 3 фразы; `phrases[]` (в JSON-файле) хранит исходные фразы для трассировки.

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (3 фразы/чанк) | assemble (рендер «Язык аудитории») | исп. |
| `emotion` | чанкер (детерминированно из секции) + подтверждает `llm:validate` | spices `selectAudience` (match по emotion якоря) | исп. (118/118) |
| `fearType` | **LLM** (`llm:validate audience`, emotion+fearType) + ручная до-классификация остатка | spices `selectAudience` (match по fearClosed якоря, если есть) | исп. (118/118) |
| `chunkEmbedding` | embed | — (audience без вектора) | не исп. |
| `depletion` | load (0) | — | не исп. |

## 6. `knowledge` (ядро/фактура) — 9 шт

| Поле | Заполняется | Участвует | Статус |
|---|---|---|---|
| `text` | чанкер (скользящее окно 300–600 слов) | recall, rerank, assemble | исп. |
| `topic` | **LLM** (`llm:validate knowledge`) | fusion `matchTopic` | исп. (9/9) |
| `facts` | **LLM** (5 атомарных) | **будущее** (учёт/факт-ретрив, Этап 5) | будущее (9/9) |
| `factEmbeddings` | **LLM-проход** (embedBatch) | **будущее** (факт-уровень) | будущее (9/9) |
| `factsUsed` | — | **будущее** (учёт израсходованных фактов) | будущее |
| `pillar` | **LLM** (1–3 из 4) | fusion/spices `matchPillar` (пересечение массивов) | исп. (9/9) |
| `chunkEmbedding` | embed | recall, MMR | исп. |
| `depletion` | load (0) | fresh/фильтр | исп. |

---

## 7. Как заполняется `pillar` у knowledge (пример)

LLM-проход `llm:validate knowledge` (промпт `knowledge/llm-validating/config.ts`):
- whitelist: `PROOF/METHOD/TRUST/HUMAN`; диапазон `1–3` (не все 4).
- валидация: массив, каждый элемент из whitelist, длина 1–3.
- запись: `pillar = ["HUMAN","TRUST"]` (jsonb).

Дозаполнение старых (уже нарезаны, pillar пуст): `llm:validate knowledge --apply --pillars-only` — считает только pillar, facts/topic/factEmbeddings не трогает.

## 8. Сводка заполненности (снимок)

- **fact 98**: canPublish 98, depletion 98; pillar/allowedContext/forbidden/numberValue/period — 0.
- **case 68**: pillar 68, fearClosed 68, depletion 68, topic 65; cooldown 0.
- **best 64**: pillar 64, closingType 64, markers 64, sScheme 60, format 10, depletion 64.
- **swipe 56**: pillar 56, format 56, whyItWorks/structure/patterns/doNotCopy заполнены, depletion 56.
- **audience 118**: emotion 118, fearType 118 (1 чанк = 3 фразы), depletion 118.
- **knowledge 9**: topic 9, facts 9 (по 5), factEmbeddings 9, pillar 9 (1–3), depletion 9.

## 9. Поля «на будущее» (в retrieval v1 не участвуют)

- `markers` (best) — после рефактора убран из скоринга; вернём при Этапе 2/4.
- `facts/factEmbeddings/factsUsed` (knowledge) — учёт и факт-уровень (Этап 5).
- `numberValue/period/allowedContext/forbidden` (fact) — расширенный number-guard.
- `cooldownUntil` (case) — кулдаун.
- `sourcePath`, `llm*` — аудит/происхождение.
- `chunkEmbedding` у audience — не используется (audience без вектора).

## 10. Где поле участвует в retrieval (сводно)

- **recall:** `type`, `chunkEmbedding`.
- **fusion (RRF):** `type`, `pillar`, `sScheme/closingType/format`, `fearClosed`, `topic`, `depletion`.
- **MMR:** `chunkEmbedding`, `score`.
- **rerank:** `text` (ядро + best/swipe).
- **spices:** `canPublish` (fact), `pillar/format/topic` (best/swipe/fact), `emotion/fearType` (audience), `chunkEmbedding` (semantic-гейт best/swipe).
- **assemble:** `text`, `sScheme/closingType/format` (нет), `allowedContext/forbidden` (fact), `structure/patternsToBorrow/doNotCopy` (swipe), `phrase/text` (audience), `pillar` → роль.