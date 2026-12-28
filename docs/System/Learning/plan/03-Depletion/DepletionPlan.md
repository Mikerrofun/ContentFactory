> **Статус: НЕ РЕАЛИЗОВАНО (план архитектуры и потоков данных, выделен из `DepletionAndCronPlan.md` 26.12.2026; детальная спецификация перед реализацией будет доуточнена).**
> **Этап 3** в системе [LearningPlan.md](../LearningPlan.md) *(перенесён с 4 на 3 — реализуется **следующим**, до `Cron` и `EditorialWorkspace`, 28.12.2026)*. Актуализирует и заменяет ранний черновик [AccountingPlan.md](../../Accounting/plan/AccountingPlan.md), объединяя его с исходной механикой учёта по фактам и штрафов за участие из [MainPlan.md](../../Architecture/plan/MainPlan.md) (§6–§7).
> **Заметка для порядка миграций (`Depletion → Cron → EditorialWorkspace`):** поскольку `ReviewSet` создаётся позже (на Этапе 4 `Cron`), на Этапе 3 поле `ChunkDepletionLedger.reviewSetId` заводится как `String?` (без обязательного FK до появления таблицы `ReviewSet`), а FK добавляется на миграции Этапа 4.
> **Уже готово из Этапа 0 (`BeforeLearning`) и чанкинга:** поля `Chunk.depletion`, `Chunk.facts`, `Chunk.factEmbeddings`, `Chunk.factsUsed`, `Chunk.bundleHits`, `Chunk.useCount`, `Chunk.lastUsedAt`, `Chunk.cooldownUntil`; индексы `Chunk(type, depletion)` и `Chunk(type, isHumanFinal)`; enum `RunSource` (`dev | cron | calibration`); 5 фактов + `factEmbeddings` у ядра (`case` и `knowledge`).

---

# Этап 3. Учёт износа чанков (`depletion`) и `ChunkDepletionLedger`

**Главная цель:** сделать базу ядра (`case` и `knowledge`) честно исчерпаемым ресурсом — считать реальный износ по **использованным фактам** (семантика + LLM в серой зоне) и **штрафам за попадание в бандл**, а в недельном конвейере 7×3 решать две противоположные задачи одновременно:
1. **Учитывать износ уже во время генерации пачки** (чтобы Сеты 2..7 не собирали одинаковые подборки из одних и тех же чанков, пока копирайтер ещё не зашёл).
2. **Не сжигать рейтинг (`depletion`) невыбранных вариантов** — реально списывать износ **только по 1-му месту**, утверждённому копирайтером, а по 2-му и 3-му местам (и `Reject All`) откатывать предварительные записи без потери точности.

---

## 1. Как считается `depletion` (формула и определение использованных фактов)

### 1.1. Политика износа по 6 типам чанков

| Тип чанка | Роль | Как меняется `depletion` при `commit` (1-е место) | Cooldown |
|---|---|---|---|
| **`case`** | Ядро (история/кейс) | **Полноценный `depletion`:** как **якорь** — полный/высокий износ (`+1.0`, одноразовая история); как **донор** в бандле — по доле использованных фактов (`factsUsed / facts`) + малый штраф за присутствие в бандле (`bundleHits`) *(точные веса — в §5)* | Долгий (после использования якорем) |
| **`knowledge`** | Ядро (методология/факты) | **Полноценный `depletion`:** доля использованных фактов (`factsUsed / facts`) + малый штраф за присутствие в бандле (`bundleHits`, с потолком `0.3`) | Нет (пока не исчерпаны факты) |
| **`fact`** | Специя (цифра/факт) | **Без `depletion`** (в формуле износа и отсечке не участвует; только `useCount++` / `lastUsedAt`) | Короткий `cooldownUntil` / ограничение частоты повторов |
| **`swipe`** | Специя (приём/структура) | **Без `depletion`** (в формуле износа и отсечке не участвует; только `useCount++` / `lastUsedAt`) | Короткий `cooldownUntil` / ограничение частоты повторов |
| **`best`** | Золотые эталоны голоса (вкл. `isHumanFinal=true`) | **Без износа** (`depletion` не растёт) | Нет |
| **`audience`** | Банк фраз и страхов аудитории | **Без износа** (`depletion` не растёт) | Нет |

> **Принцип исчерпаемости базы (утверждено):** исчерпаемость ядра (`case` / `knowledge`) за ~2,5–3 месяца при отсутствии пополнения — **осознанная задумка системы**, а не баг. База регулярно пополняется новыми `knowledge` и `case`, поэтому автоматическое «воскрешение» (time-decay) по умолчанию **не включается**.

### 1.2. Формула расчёта износа ядра (восстановлена из `MainPlan.md` §7)

Для чанков ядра (`knowledge`, и для `case` в роли донора) накопленная выработка состоит из **двух частей**:

```text
depletion = min(1.0,  factsRatio + presencePenalty)

где:
  factsRatio      = count(factsUsed == true) / count(facts)   // основная часть (напр. 3 из 5 = 0.60)
  presencePenalty = min(0.30, bundleHits * 0.03)              // малый штраф за участие в бандле с потолком 0.30
```

- **Основная часть (`factsRatio`):** главный сигнал — какая доля атомарных фактов чанка реально ушла в опубликованные посты.
- **Штраф за участие в бандле (`presencePenalty`):** фиксированная добавка (`~0.03` за попадание в бандл, стартовое значение) — даже если из релевантного чанка не взяли ни одного факта, его рейтинг слегка снижается, чтобы система не крутилась вокруг одних и тех же тем.
- **Потолок штрафа (`0.30`):** гарантирует, что чанк-«хаб» (близкий ко многим темам) не вымрет полностью, не отдав ни одного факта.
- **Кейс в роли якоря (`role = "anchor"`, `type = "case"`):** история уже рассказана целиком → `plannedDelta = 1.0` (полный износ) + долгий `cooldownUntil`.

### 1.3. Как определяются использованные факты после генерации (векторы + LLM в серой зоне, из `MainPlan.md` §6)

После генерации поста (на Фазе 1 — по `PipelineRun.finalBody` для оценки `pending`; на Фазе 2 — уточнение по `Post.final` после правок копирайтера) запускается модуль сопоставления фактов для всех чанков ядра из `RetrievalBundle`:

1. Текст поста разбивается на предложения → считаются эмбеддинги предложений (`qwen3-embedding-8b`, та же модель, что у `Chunk.factEmbeddings`).
2. Для каждого ещё неиспользованного факта чанка из бандла (`facts[]` + уже сохранённые в БД `factEmbeddings[]`) вычисляется **максимальное косинусное сходство** с предложениями поста.
3. **Два порога (быстрый детерминированный слой):**
   - сходство `≥ τ_high` → факт **точно использован** (`true`);
   - сходство `< τ_low` → факт **точно не использован** (`false`).
4. **Серая зона (`τ_low ≤ sim < τ_high`):** только спорные факты (обычно 2–5 штук на весь пост) отправляются **одним вызовом дешёвой LLM** с текстом поста → бинарный ответ `used: true | false` по каждому факту.
5. Из новых сработавших фактов + флага `bundleHit = true` считается `plannedDelta` и `plannedFactsUsed` для записи в `ChunkDepletionLedger`.

---

## 2. Хранение и двухфазный учёт: баланс `Chunk.depletion` + выписка `ChunkDepletionLedger`

### 2.1. Архитектура «Баланс + Выписка» (Ledger-First + Materialized Balance)

Принято **оставить `Chunk.depletion` как готовый баланс** и добавить **журнал-выписку `ChunkDepletionLedger`** как источник правды (паттерн банковской карты):
- **`Chunk.depletion`** (плюс `factsUsed`, `bundleHits`, `useCount`, `lastUsedAt`, `cooldownUntil`) — **материализованный баланс**: читается мгновенно за `O(1)` по индексу `Chunk(type, depletion)` без пересчёта многомесячной истории и не ломает существующий код (`pickAnchorByPillar`, `recallCore`, `getChunkStockStats`, `/api/anchors`).
- **`ChunkDepletionLedger`** — **источник правды**: хранит текущие «холды в обработке» (`pending`), историю утверждённых списаний (`committed`) и отклонённые записи (`reverted`).
- **Нет постоянной ручной возни с синхронизацией:** `Chunk.depletion` меняется **только в одном месте** — внутри той же атомарной транзакции, где `ChunkDepletionLedger` переходит `pending → committed` при нажатии «Утвердить пост». Дополнительно предусматривается служебная функция `recomputeChunkDepletion(chunkId?)` для полного пересчёта `Chunk` из `committed`-строк ledger (при смене формулы или аудите).

```text
Модель ChunkDepletionLedger (концепт):
  ├─ id
  ├─ chunkId          → FK на Chunk
  ├─ pipelineRunId    → FK на PipelineRun (nullable на этапе pre-allocation якоря до запуска прогона)
  ├─ reviewSetId      → FK на ReviewSet
  ├─ postId           → FK на Post (заполняется только при commit для 1-го места)
  ├─ role             → "anchor" | "donor" | "spice"
  ├─ plannedDelta     → float (ПОЛНАЯ реальная дельта для ядра case/knowledge; для fact/swipe = 0)
  ├─ plannedFactsUsed → Json? (индексы/флаги новых фактов, найденных семантикой + LLM)
  ├─ plannedBundleHit → Boolean (участие в бандле для инкремента bundleHits)
  ├─ status           → "pending" | "committed" | "reverted"
  ├─ expiresAt        → lease/TTL брони (напр. createdAt + 21 день)
  ├─ createdAt        → когда создана бронь / сгенерирован пост
  └─ resolvedAt       → когда копирайтер утвердил/забраковал сет (или прогон упал)

Индексы:
  • Partial index: (chunkId, reviewSetId) WHERE status = 'pending'  — мгновенный расчёт effectiveDepletion
  • Index: (pipelineRunId, status), (reviewSetId, status)           — идемпотентный commit/revert
```

### 2.2. Двухфазный жизненный цикл и утверждённая формула Фазы 1 (Вариант А: `SUM / 3`)

В `ChunkDepletionLedger` всегда пишутся **полные реальные `plannedDelta`** (никаких дробей в таблице). А при чтении между сетами до выбора человека SQL применяет **Вариант А (`SUM / 3`)**:

```text
ФАЗА 1 — ВО ВРЕМЯ ГЕНЕРАЦИИ СЕТОВ (до захода копирайтера; оркеструется Этапом 4 «Крон»)
  1. Pre-allocation якоря:
     - до старта LLM-пайплайна в ChunkDepletionLedger создаётся pending-строка (role="anchor", expiresAt).
     - якоря с активной бронью (role="anchor", status="pending", expiresAt > now())
       жёстко исключаются из выбора якоря для ДРУГИХ сетов недели.
  2. Сборка бандла следующего поста (retrieval с учётом pending чужих сетов):
     - для каждого чанка ядра (case/knowledge) считается эффективный износ:

         effectiveDepletion(c) = min(1.0,  c.depletion + SUM_other_sets(pending.plannedDelta) / 3.0)

       где SUM_other_sets берётся только по строкам с:
         status = 'pending' AND expiresAt > now() AND reviewSetId != currentReviewSetId.
     - смысл деления на 3: из каждого pending-сета (3 поста) выживет ровно 1 пост:
         • донор попал во все 3 поста сета  → (3 × Δ) / 3 = 1.0 × Δ (100% износ — точно уйдёт в публикацию)
         • донор попал в 2 из 3 постов сета → (2 × Δ) / 3 = 0.67 × Δ
         • донор попал в 1 из 3 постов сета → (1 × Δ) / 3 = 0.33 × Δ (мягкий штраф в fresh, без слепого вырезания)
     - собственные pending текущего reviewSetId игнорируются, чтобы все 3 варианта одного сета
       соревновались на равных.
  3. После завершения прогона:
     - запускается расчёт использованных фактов (§1.3) по PipelineRun.finalBody → пишутся pending-строки
       для доноров ядра (с полным plannedDelta, plannedFactsUsed, plannedBundleHit=true)
       и следы для fact/swipe (plannedDelta=0, под будущий cooldown).
     - если PipelineRun упал (failed / zombie-sweep) → все его pending-строки сразу → "reverted".
     - таблица Chunk на Фазе 1 НЕ меняется!
     - Dev-прогоны (source="dev") в ChunkDepletionLedger вообще НЕ пишут.

        │
        ▼  (проходит 1–7 дней, заходит копирайтер — Этап 5)

ФАЗА 2 — ПОСЛЕ ВЫБОРА И УТВЕРЖДЕНИЯ КОПИРАЙТЕРОМ (строго идемпотентно)
  • 1-е место (утверждённый пост Post.final):
      1. (Опционально / при значимых правках человека HED > порога) уточнить factsUsed по Post.final,
         чтобы учитывать факты, которые копирайтер оставил или удалил.
      2. В одной БД-транзакции:
         UPDATE "ChunkDepletionLedger"
           SET status = 'committed', "postId" = $postId, "resolvedAt" = NOW()
         WHERE "pipelineRunId" = $winnerRunId AND status = 'pending'
         RETURNING ...
         (повторный клик вернёт 0 строк → двойное списание физически невозможно!)
      3. По реально вернувшимся строкам обновить таблицу Chunk:
         - для ядра (case / knowledge):
             Chunk.factsUsed     = merge(Chunk.factsUsed, plannedFactsUsed)
             Chunk.bundleHits   += (plannedBundleHit ? 1 : 0)
             Chunk.useCount     += 1
             Chunk.lastUsedAt    = NOW()
             Chunk.depletion     = recompute(Chunk) // по формуле §1.2 (или 1.0 для case-якоря)
             Chunk.cooldownUntil = NOW() + cooldownByType  // для case
         - для специй (fact / swipe):
             Chunk.depletion НЕ меняется!
             Chunk.useCount     += 1, Chunk.lastUsedAt = NOW()
             Chunk.cooldownUntil = NOW() + shortCooldown
  • 2-е и 3-е места (и все 3 при «Reject All»):
      - UPDATE "ChunkDepletionLedger" SET status = 'reverted', "resolvedAt" = NOW()
        WHERE "reviewSetId" = $setId AND "pipelineRunId" != $winnerRunId AND status = 'pending'
      - Chunk.depletion НЕ меняется!
      - опционально: мягкий soft-cooldown (7–14 дней) для отвергнутых якорей.
  • Протухшие пакеты (предохранитель — Lease):
      - все запросы чтения фильтруют expiresAt > NOW(), поэтому протухшие брони (> 21 дня)
        перестают блокировать чанки автоматически; фоновый cleanup переводит их в "reverted".
```

---

## 3. Как `retrieval` узнаёт о `pending` без импорта `ChunkDepletionLedger` (чистый `overlay`)

### 3.1. Архитектура без `LEFT JOIN`: оркестратор прокидывает `overlay` сверху (связка с Этапом 4 «Крон»)

`retrieval` **не импортирует** `depletion`, **не делает `LEFT JOIN`** к `ChunkDepletionLedger` и **ничего не пишет**. Вся логика леджера живёт исключительно в модуле `src/features/depletion/`, а связывает `depletion` и `retrieval` **оркестратор сверху** (`Cron` Этапа 4 / `runPipeline`) через необязательный входной параметр `depletionOverlay`:

```text
[Этап 4: Cron / Оркестратор] ──(1)──▶ [Этап 3: Depletion (src/features/depletion/)]
     │                                  getPendingDepletionOverlay({ excludeReviewSetId })
     │                                    • 1 крошечный SELECT по ChunkDepletionLedger
     │                                      WHERE status = 'pending' AND expiresAt > NOW()
     │                                        AND reviewSetId != currentReviewSetId
     │                                    • возвращает чистый JS-объект overlay:
     │                                        {
     │                                          lockedAnchorIds: Set<string>,      // pending-якоря чужих сетов
     │                                          softCooldownAnchorIds: Set<string>,// якоря под soft-cooldown (только для роли якоря!)
     │                                          donorPenalty: Map<string, number>, // SUM(plannedDelta) / 3.0 по донорам чужих сетов
     │                                        }
     │
     └──(2)──▶ [runPipeline → pickAnchorByPillar / retrieveBundle(..., { depletionOverlay: overlay })]
                 • retrieval НЕ импортирует ChunkDepletionLedger и НЕ меняет БД
                 • pickAnchorByPillar: исключает lockedAnchorIds ∪ softCooldownAnchorIds,
                   учитывает effectiveDepletion = Math.min(1, chunk.depletion + (overlay?.donorPenalty.get(id) ?? 0))
                 • recallCore / filterDepletion: НЕ блокируют softCooldownAnchorIds (чанк остаётся доступен как донор!),
                   считают effectiveDepletion по той же 1 строчке в JS

     └──(3)──▶ после завершения прогона:
                 • успех → [Depletion].recordPendingDepletion(pipelineRunId, reviewSetId, finalBody)
                 • сбой  → [Depletion].revertPendingDepletion(pipelineRunId)

Для dev-прогонов (source = "dev"), тестов и CLI:
  • overlay просто НЕ передаётся (undefined) → retrieval читает чистый Chunk.depletion, как сейчас.

Сверка расхождений (Reconciliation):
  • модуль Depletion предоставляет reconcileChunkDepletion() — сверяет Chunk.depletion
    с историей committed-строк в ChunkDepletionLedger, находит любые расхождения
    и при необходимости пересчитывает баланс.
```

### 3.2. Поведение при `Reject All` (копирайтер забраковал весь сет или несколько сетов)

- Все 3 кандидата забракованного сета в `ChunkDepletionLedger` переводятся в **`reverted`** — **`Chunk.depletion` не растёт** (хорошие чанки не сгорают зря из-за неудачной генерации).
- **Базовая идея `soft-cooldown` (может быть скорректирована позже) — строго только для роли ЯКОРЯ:**
  - Чтобы при догенерации замены не выпали снова те же 3 забракованных якоря, им вешается небольшой `soft-cooldown`, который **запрещает брать чанк именно как ЯКОРЬ (`role = "anchor"`)**, но **НЕ запрещает использовать его в роли ДОНОРА** в бандлах других постов!
  - Срок `soft-cooldown` зависит от причины брака (Этап 5):
    - *«не тот тон / скучная подача / промах стиля»* → короткий `soft-cooldown` (ориентир 7–14 дней), затем чанк снова может стать якорем под новым углом/промптом;
    - *«слабая фактура / фактическая ошибка в сырье»* → более длинный `soft-cooldown` + пометка чанка на ревью сырья.
- **Предохранитель массового брака:** если за неделю в `Reject All` ушло несколько сетов подряд (ориентир `≥ 3`), система **не запускает** слепую авто-догенерацию по кругу, а поднимает явный сигнал владельцу в статистике — это сразу показывает, что проблема системная (в промпте, профиле моделей или качестве сырья) и «куда бить» перед перезапуском.

### 3.3. Аудит текущих порогов в коде (что нужно привести в порядок при реализации)

Сверка с текущим кодом (`src/features/retrieval/config/retrieval.config.ts`, `steps/depletion/depletion.ts`, `pick-anchor.ts`, `steps/spices/*.ts`):
- **`DEPLETION_TAU = 0.7`** сейчас применяется в `filterDepletion` — это шаг 5 воронки для **кандидатов бандла (доноров)**, а не для якоря.
- **`RECALL_GATE = 0.5`** — это порог **семантической релевантности (`rel`)**, а не `depletion`.
- В **`pickAnchorByPillar`** (`src/features/generation/BodyGeneration/lib/pick-anchor.ts`) жёсткого порога отсечки по `depletion` сейчас вообще **нет** — только мягкий вес `(1 − depletion)^α` (при `depletion = 1.0` вес становится `0`, но `0.85` ещё может выбраться).
- В **`recallCore`** фильтр `depletion` идёт после `LIMIT 120`, а **`cooldownUntil`** и **`factsUsed`** не читаются ни в ядре, ни в специях (`selectFact`/`selectSwipe` вообще не запрашивают `cooldownUntil`).

При реализации Этапа 3 нужно явно развести и зафиксировать пороги отсечки:
- `ANCHOR_DEPLETION_TAU` (порог отсечки для выбора **якоря**, напр. `0.7`)
- `DONOR_DEPLETION_TAU` (порог отсечки для **доноров** в `recallCore` / `filterDepletion`, напр. `0.7` или мягче/жёстче после калибровки)
- и вынести `cooldownUntil`-проверку в SQL для `case`, `fact`, `swipe`.

---

## 4. Статус решений по Этапу 3

### Утверждено
- **Depletion выделен в самостоятельный Этап 3** (следующий шаг после `Statistics`), отдельно от недельного крона (Этап 4) и рабочего места копирайтера (Этап 5).
- **Формула износа ядра (`case` / `knowledge`):** учёт **по фактам** (семантика предложений поста против `factEmbeddings` + дешёвая LLM только в серой зоне) + **малый штраф за участие в бандле (`bundleHits`)** с потолком (`~0.03` за бандл, потолок `0.30`); `case` как якорь получает полный износ (`1.0`) + долгий `cooldown`.
- **Чёткое разделение ролей чанков:** полноценный `depletion` работает **только для ядра (`case` и `knowledge`)**. У специй `fact` и `swipe` **нет `depletion`** — только короткий `cooldown` / ограничение частоты; у `best` и `audience` нет ни `depletion`, ни `cooldown`.
- **Исчерпаемость базы — осознанная норма:** автоматический time-decay по умолчанию не включается; база пополняется новыми `knowledge` и `case`.
- **Чистый `retrieval` через оркестратор и `overlay`:** `retrieval` не импортирует `ChunkDepletionLedger`, не делает к нему `LEFT JOIN` и ничего не меняет — оркестратор (Этап 4 `Cron` / `runPipeline`) запрашивает у модуля `Depletion` лёгкий `depletionOverlay` (`lockedAnchorIds`, `softCooldownAnchorIds`, `donorPenalty` по `SUM / 3`) и прокидывает его параметром в `pickAnchorByPillar` / `retrieveBundle` (подробная связка зафиксирована в §3.1 и в `CronPlan.md` §2.2).
- **Хранение «Баланс + Выписка» + сверка (`reconcile`):** `Chunk.depletion` обновляется **только после выбора копирайтера** (баланс для быстрого `O(1)` SQL), а `ChunkDepletionLedger` хранит дельты (`pending` / `committed` / `reverted`) и используется для поиска расхождений (`reconcileChunkDepletion`).
- **Учёт между сетами на Фазе 1 — Вариант А (`SUM / 3`):** в `ChunkDepletionLedger` пишутся полные `plannedDelta`; `getPendingDepletionOverlay` блокирует якоря чужих `pending`-сетов и суммирует донорские дельты чужих сетов с делением на 3 (собственный `reviewSetId` игнорируется).
- **Обработка `Reject All`:** все 3 варианта → `reverted` (без роста `Chunk.depletion`); базовая идея `soft-cooldown` запрещает брать забракованные чанки **только в роли якоря** (донорство остаётся разрешённым, правило при необходимости можно скорректировать позже) + предохранитель и сигнал владельцу при массовом браке (`≥ 3` сетов).
- **Надёжность и идемпотентность:** `expiresAt` (lease), авто-откат `pending → reverted` при `PipelineRun.status = failed` (вкл. `zombie-guard`), строго идемпотентный `commit` (`UPDATE ... WHERE status = 'pending' RETURNING ...`).
- Dev-прогоны (`source = "dev"`) не пишут в `ChunkDepletionLedger` и не влияют на боевой `depletion`.

### Ещё на уточнении (перед кодом Этапа 3)
- **Пороги семантики фактов (`τ_low` / `τ_high`) для `qwen3-embedding-8b`:** калибровка на 20–30 готовых постах, чтобы точно отделить «явно использован / серая зона / не использован».
- **Стартовые коэффициенты:** штраф за участие `0.03` (потолок `0.30`), пороги отсечки отдельно для якоря (`ANCHOR_DEPLETION_TAU`) и для доноров (`DONOR_DEPLETION_TAU`), а также поведение `case` в роли донора (по 5 фактам как `knowledge` или фиксированный шаг).
- **Пересчёт фактов на Фазе 2 после правок копирайтера:** всегда пересчитывать по `Post.final`, или только если копирайтер существенно изменил текст (`HED > порога`).
- **Длительность `cooldown`:** для `case`-якоря (долгий), для отвергнутых якорей 2–3 места / `Reject All` (7–14 дней или 0) и для специй `fact` / `swipe` (короткий).
