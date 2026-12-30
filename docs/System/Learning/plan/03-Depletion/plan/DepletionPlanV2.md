> **Статус: РЕАЛИЗОВАНО В КОДЕ (29.12.2026; прогон unit-тестов, калибровочный прогон `last-run-v2.json` и аудит `DepletionCalibrationAuditV2.md` отложены на сторону пользователя).**
> **База:** [DepletionFeature.md](./feature/DepletionFeature.md) (актуальное описание контура) + [DepletionCalibrationAuditV1.md](./audit/DepletionCalibrationAuditV1.md) (аудит V1 на 8 постах, снапшот `tests/depletion/last-run.json`).
> **Граница скоупа:** этот план правит **основной боевой контур `src/features/depletion/`** (конфиг, математику, шаги, промпты, unit-тесты) и синхронизирует read-only калибровочный раннер `tests/depletion/`. План [DepletionAfterPlan.md](./DepletionAfterPlan.md) (`plannedBodyBonus`, миграции БД, `commit/revert/recompute`, `depletionOverlay`, `/dev`, `/studio/stats`, перевод промптов в БД `ValidationFiles`) **на этом этапе не затрагивается**.

---

# `DepletionPlanV2`: калибровка основного контура `Depletion` (устранение коллизии субъектов, префильтр, Guard-нормализация, пороги и промпты)

## 0. Цель и базовые метрики V1 → целевые метрики V2

В прогоне V1 (`tests/depletion/last-run.json`, профиль `base`, 8 постов / 225 пар фактов) ядро системы показало **100% Recall (`0` FN)** и **100% точность на якорях (`29/29`)**, но вскрылись 5 системных проблем:
1. **100% False Positives на `case`-донорах (`8/8` срабатываний ложные)** → 4 из 7 нетронутых чужих кейсов получили ложный `cooldown` (`soft 4d` / `medium 7d`).
2. **Выключенный префильтр (`DEPLETION_PREFILTER_TAU = 0`)** → в LLM летит до 40% шумовых пар.
3. **22.2% слитого бюджета `fact_judge` на ретраях** (`4` ретрая на 3/8 постах) из-за пропуска `none`-пар и двух подряд `user`-сообщений при ретрае; нет post-LLM нормализации регистра/пробелов.
4. **Заниженный `BODY_HIGH_TAU = 0.78` для `case`** (чужой `CASE_0026` с `0` фактов пробил `0.7842` и получил ложный `bodyBonus = +0.10`) + ступень `high >= 0.40` делает `medium (7d)` почти недостижимым для 5-фактовых `knowledge`-якорей.
5. **Искусственный «добор до 12» в `post_facts`** (метафоры, мета-ремарки, общие лозунги) + молчаливая обрезка `> 12`.

| Метрика | V1 (база) | Цель V2 |
|---|---:|---|
| **Recall** (реальные факты ядра) | `100.0%` (`0` FN) | Удержать `97–100%` (`0` потерь на чистых TP) |
| **Precision по всем хитам** (строгий / чистый) | `79.1%` / `74.4%` | `>= 93–95%` / `>= 90–93%` |
| **Precision на `case`-донорах** | `0.0%` (`0 / 8`, 8 FP) | **`0` ложных хитов** (`0` ложных `cooldown`) |
| **Ложные `bodyBonus` при `0` фактов** | `1 / 37` (`CASE_0026`) | **`0`** |
| **Среднее пар в `fact_judge` / пост** | `21.9` (`PREFILTER_TAU = 0`) | `~14–16` (`PREFILTER_TAU = 0.50`) |
| **Ретраи `fact_judge` (`wastedCost`)** | `4` ретрая (`22.2%` цены чекера) | **`0`** |
| **Средняя цена 1 поста (`base`)** | `$0.002059` | `~$0.0012–0.0015` |

---

## 1. Сводка изменений и проверяемых гипотез V1 → V2 (для сравнения на аудите)

> **Важно для аудитора V2:** ниже явно разделены **обязательные исправления дефектов** и **калибровочные гипотезы**, влияние которых нужно отдельно проверить в отчёте V2 против базы V1 (`tests/depletion/last-run-v1.json`) — и при ухудшении откатить точечно.

### 1.1. Конфигурация основной системы (`src/features/depletion/config/depletion.config.ts`)

| Параметр | V1 | V2 | Тип правки | Что именно проверить на аудите V2 |
|---|---|---|---|---|
| `DEPLETION_PREFILTER_TAU` | `0` | **`0.50`** | Калибровка (прод) | Сколько % пар отсечено (`vector_reject`), среднее число пар/пост (цель `~15–17`), **0 потерь** среди реальных `full`/`partial` (проверить `vector_reject` глазами). |
| `W_FACT / W_BODY` | `0.70 / 0.30` | **`0.75 / 0.25`** | **Гипотеза (эксперимент)** | Сравнить с V1: (а) сократилось ли число пустых `anchor=none` в топ-10; (б) не утонули ли образно перефразированные `full`-факты якоря (`KNOW-0005 f#3`, `CASE_0025 f#3`) ниже `0.50` и не выросло ли число `none` выше `min(full)`. **Критерий отката к `0.70 / 0.30`:** если потерян хотя бы 1 чистый TP или заметно ухудшилось разделение `full` vs `none`. |
| `BODY_HIGH_TAU` | `0.78` (единый) | **`BODY_HIGH_TAU_BY_TYPE = { knowledge: 0.78, case: 0.84 }`** | Фикс + калибровка (прод) | `CASE_0026` (`bodySim ~0.784`) и все чужие `donor_case` получают `bodyBonus = 0`; `anchor_case` (`0.85–0.89`) и плотные `anchor_knowledge` (`>= 0.78`) по-прежнему получают `+0.10`. |
| `COOLDOWN_TIERS` (`high`) | `high >= 0.40` (12d) | **`high >= 0.50` (12d)**; `medium >= 0.30` (7d), `soft >= 0.18` (4d) | Калибровка (прод) | `knowledge`-якоря с `2/5` фактов (`plannedDelta = 0.43`, например `ls-03-know-0005`, `ls-04-know-0003`) попадают в `medium (7d)`, а `2.5+` фактов или `2` факта + `bodyBonus` (`>= 0.53`) — в `high (12d)`. |
| `MAX_CHECKER_CANDIDATES` | `25` | `25` *(без изменений)* | Фиксация | Проверить, остались ли посты с `truncated_cap` после `tau = 0.50` и нет ли хитов в `26+`. |
| `BODY_HIGH_BONUS` | `0.10` | `0.10` *(без изменений)* | Фиксация | — |
| `SPICE_COOLDOWN_DAYS` | `4` (`soft`) | `4` *(без изменений)* | Фиксация | — |

### 1.2. Архитектурные, контрактные и промптовые правки

| Область | V1 | V2 | Что проверить на аудите V2 |
|---|---|---|---|
| **Устранение коллизии субъектов `case`** | Плоский source-blind список `{ id, chunkFact, postFact }` | **Source-Aware группировка `sources[]`** (`sourceId: "S1".."Sk"`, `sourceType: "case" \| "knowledge"`) + компактный 1-строчный **`entityPassport`** (только для `case`, из `Chunk.text` `START`/`RESULT`) | Ушли ли все `8/8` FP на `case`-донорах (`CASE_0002`, `CASE_0045`, `CASE_0010`, `CASE_0042`, `CASE_0049`) без падения Recall на `case`-якорях (`CASE_0025`, `CASE_0022`, `CASE_0024`) и без потерь на `knowledge`-донорах (`KNOW-0004`, `KNOW-0007`, `KNOW-0009`). |
| **Контракт нижнего регистра + Post-LLM Guard** | Жёсткий `z.enum(["none","partial","full"])` и точный `expectedIds.has(id)` без нормализации | В промпте строго нижний регистр `level` + в кодовом Guard канонизация (`level`: `trim().toLowerCase()`, `id`: `trim()` + case-insensitive маппинг к `P1..Pn`) | `0` ошибок валидации из-за регистра/пробелов. |
| **Ретраи `fact_judge` и `post_facts`** | 4 ретрая из-за пропуска `none`-пар; два `user`-сообщения подряд при ретрае | Явный запрет пропуска `none` в промпте + user-сообщении; корректный диалог `assistant + user` при ретрае (в обоих шагах) | Снижение `fact_judge` ретраев с `4` до **`0`** (`wastedCost = $0`). |
| **Промпт `Depletion_Fact_Checker_Prompt.md`** | Мягкая граница `partial` («абстрактный намёк»); нет примера коллизии кейсов | Раздельные правила для `case` vs `knowledge`; жёсткая граница `none` vs `partial`; 2 новых калибровочных примера `none` | Исчезновение ложных `partial` по одному слову/теме (`KNOW-0004 f#3` в `db-01`, `CASE_0010 f#2`, `CASE_0049 f#4`) при сохранении честных `partial`. |
| **Промпт `Depletion_Post_Facts_Prompt.md` + `extract-post-facts.ts`** | Добор до ровно 12 фактов во всех 8/8 постах; молчаливый `.slice(0, 12)` | Явный запрет «добивать до 12» метафорами/мета-ремарками/лозунгами + запрет додумывания причинных связей; `console.warn` при срезке `> 12` | Качество `postFacts` на коротких постах (`ls-03-know-0005` — без «витрины пустого магазина» и оторванных мета-фактов), честное число фактов `7–12`, отсутствие потерь покрытия. |

---

## 2. Архитектурное решение по Удару №1 (коллизия субъектов в `case`-донорах)

### 2.1. Почему нельзя делать плоский список и почему НЕ нужно передавать `contextFacts`

1. **Что показала мировая практика (NLP / RAG Fact Verification):**
   - В работах **Molecular Facts** (*Gunjal & Durrett, EMNLP 2024*), **DnDScore** (*Wanner et al., EMNLP 2025*) и архитектурах многоисточниковой атрибуции (**CAMS / Source-Aware NLI Attribution**) описан ровно наш дефект — **Source-Blind Attribution Fallacy + Decontextualization Failure**.
   - Когда факты от разных сущностей на одну тему (4 разных кейса заработка на сайтах) сливаются в один плоский список без привязки к источнику, даже сильный LLM-судья не отличает безликий факт чужого героя (*«Автор кейса — бывший сисадмин»*, *«Он работал параллельно с настройкой сайтов»*) от героя поста.
   - Два базовых принципа решения из *Molecular Facts*: **Decontextuality** (у факта есть однозначная привязка к субъекту) + **Minimality** (добавляется строго *минимальный* идентификатор субъекта, без перегруза полным текстом источника или дублирования других фактов).
2. **Почему нет «асимметрии» со стороны сгенерированного поста:**
   - Судья **уже получает полный `ТЕКСТ ПОСТА` (`finalBody`) целиком** — вся биография, город, профессия, цифры и история героя поста у него уже перед глазами.
   - Асимметрия в V1 была только на стороне чанков-источников: пост передавался целиком, а кейсы-источники — разрозненными однострочными ошмётками без понимания, какие строки принадлежат одному человеку.
3. **Почему `entityPassport` лучше, чем передача отфильтрованных `contextFacts`:**
   - Не раздувает промпт списками «лишних» фактов и не путает судью тем, что нужно оценивать, а что — «просто контекст».
   - Работает стабильно **даже если `DEPLETION_PREFILTER_TAU = 0.50` отсёк 4 из 5 фактов чужого кейса**, и в чекер попал единственный безликий факт (*«Он работал параллельно с настройкой сайтов»*).
   - В нашей таблице `Chunk` у `case`-чанков поле `text` уже структурировано: проверка по всем **68 карточкам** `data/chunks/case/CASE_*.json` показала:
     - `64 / 68` содержат секцию `START (контекст)` (`кто:` в `63 / 68`, `было:` в `64 / 68`);
     - `67 / 68` содержат `RESULT (что получил)` (`цифра/факт:` в `67 / 68`);
     - для оставшихся 4 карточек без `START` (`CASE_0005`, `CASE_0018`, `CASE_0027`, `CASE_0046`) чистый fallback берёт `facts[0]` + `цифра/факт` из `RESULT`.
   - Примеры 1-строчного `entityPassport` (детерминированно из `Chunk.text`, `0` LLM-вызовов, `0` миграций БД):
     - `CASE_0002`: `бывший сисадмин; было: 50 000 руб/мес; итог: 500 000 руб/мес`
     - `CASE_0025`: `из Молдовы; сисадмин и 1С-программист; было: 450$ работа / 100$ сайты; итог: 100 000 руб/мес`
     - `CASE_0045`: `Владимир, 27–28 лет, Тюмень; было: 0 руб/мес; итог: 60 000 руб/мес с 2 сайтов`

### 2.2. Контракт входа судьи (`check-facts.ts`) с сохранением 100% слепоты к `anchor` / `donor`

Вместо плоского массива `blindPairs` в user-сообщение передаётся JSON-объект `sources`:

```json
{
  "sources": [
    {
      "sourceId": "S1",
      "sourceType": "case",
      "entityPassport": "бывший сисадмин; было: 50 000 руб/мес; итог: 500 000 руб/мес",
      "pairs": [
        {"id": "P7", "chunkFact": "...", "postFact": "..."},
        {"id": "P12", "chunkFact": "Автор кейса — бывший сисадмин.", "postFact": "..."}
      ]
    },
    {
      "sourceId": "S2",
      "sourceType": "case",
      "entityPassport": "из Молдовы; сисадмин и 1С-программист; было: 450$ / 100$; итог: 100 000 руб/мес",
      "pairs": [
        {"id": "P1", "chunkFact": "...", "postFact": "..."}
      ]
    }
  ]
}
```

**Инварианты слепоты и чистоты:**
1. **Нет ролей и реальных ID:** `anchor`/`donor` и `CASE_0025`/`KNOW-0004` в промпт **не попадают** — только обезличенные `S1..Sk`.
2. **Нейтральный порядок `S1..Sk`:** группы источников сортируются лексикографически по `chunkId` (а не по `role` и не по максимальному `pairScore`), чтобы `S1` не коррелировал с якорем. Внутри каждой группы пары идут в порядке исходного `pairId` (`P1..Pn`).
3. **`entityPassport` передаётся ТОЛЬКО для `sourceType === "case"`:** для `sourceType === "knowledge"` поле `entityPassport` опускается (все `knowledge`-чанки описывают методологию/опыт одного автора — Романа, поэтому их факты проверяются независимо, и заимствование из `knowledge`-донора не должно блокироваться).
4. **Контракт ответа не меняется:** судья по-прежнему возвращает плоский `{"results": [{"id": "P1", "level": "full"}, ...]}` ровно по всем входным `id` из всех групп `sources[].pairs[]`.

> **Заметка на будущее (вне скоупа V2):** вторая половина индустриального паттерна *Molecular Facts* — при будущей перегенерации `Chunk.facts` для `case` (`src/scripts/chunking/case/llm-validating/`) требовать привязывать дескриптор героя прямо в формулировку факта (убрать «Он...» / «Автор кейса...»). В V2 БД не переиндексируется — `entityPassport` закрывает проблему на уровне верификации без единой перезаписи `Chunk`.

---

## 3. Контракт нижнего регистра и Post-LLM Guard (обязательное правило реализации)

Чтобы полностью исключить потери и ретраи из-за расхождения регистра, лишних пробелов и пропуска `none`-пар, вводим двусторонний контракт:

### 3.1. Сторона промпта (`Depletion_Fact_Checker_Prompt.md` + user-сообщение `check-facts.ts`)
- В `## Контракт выхода` и в user-сообщении прямо зафиксировать:
  - все JSON-ключи (`results`, `id`, `level`) и все значения `level` пишутся **строго в нижнем регистре**: `"none"`, `"partial"`, `"full"` (запрещены `"NONE"`, `"Full"`, `"Partial"` и любые синонимы);
  - `id` переносится строго как во входе (`"P1"`, `"P2"`, ...);
  - **ОБЯЗАТЕЛЬНО** вернуть объект для **каждого** входного `id` из всех групп `sources[].pairs[]`, включая все пары со статусом `"level": "none"`. Пропуск `none`-пар запрещён — длина `results` должна быть строго равна `N`.

### 3.2. Сторона кода — Post-LLM Guard (`src/features/depletion/steps/check-facts.ts`)
Сразу после `JSON.parse(jsonText)` и **до строгой проверки контракта** выполняется детерминированная нормализация к единому каноническому виду:
- В Zod-схеме `factCheckerSchema`:
  - `id`: `z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().min(1))`
  - `level`: `z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["none", "partial", "full"]))`
- Сопоставление `id` с ожидаемым списком:
  - Строится `expectedIdByLower = new Map(candidates.map((c) => [c.pairId.toLowerCase(), c.pairId]))`.
  - Для каждого элемента `row` берётся `canonicalId = expectedIdByLower.get(row.id.toLowerCase())`:
    - если `canonicalId` найден и ещё не записан в `byPairId` → `byPairId.set(canonicalId, row.level)` (уже гарантированно в нижнем регистре `"none" | "partial" | "full"`);
    - неизвестные `id` и дубликаты игнорируются (сохраняется первый валидный вердикт);
    - если после прохода остались отсутствующие `expectedIds` → ретрай с точным списком пропущенных `id`.

### 3.3. Корректный диалог при ретрае (`check-facts.ts` и `extract-post-facts.ts`)
В обоих файлах заменить текущую дописку второго `user`-сообщения подряд:
- Хранить `let lastAssistantText: string | null = null`.
- Перед вызовом `chat(messages)`:
  - если `attempt === 1` **или** `lastAssistantText === null` (прошлая попытка упала с сетевым/транспортным исключением) → передавать `baseMessages`;
  - если `attempt > 1` **и** `lastAssistantText !== null` (прошлая попытка вернула текст, не прошедший Guard/Zod) → передавать `[...baseMessages, { role: "assistant", content: lastAssistantText }, { role: "user", content: retryMessage }]`.
- После успешного ответа `llm = await chat(messages)` записывать `lastAssistantText = llm.text`; в `catch` сбрасывать `lastAssistantText = null`.

---

## 4. Детальный план изменений по файлам

### Шаг 1. Конфигурация и типы основной системы
- **[`src/features/depletion/config/depletion.config.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/config/depletion.config.ts):**
  - `W_FACT = 0.75`, `W_BODY = 0.25` (с комментарием, что это калибровочная гипотеза V2 против V1 `0.70 / 0.30`).
  - `DEPLETION_PREFILTER_TAU = 0.5` (включён в основном контуре).
  - Заменить скаляр `BODY_HIGH_TAU = 0.78` на:
    ```ts
    export const BODY_HIGH_TAU_BY_TYPE: Readonly<Record<CoreType, number>> = {
      knowledge: 0.78,
      case: 0.84,
    };

    export function getBodyHighTau(type: CoreType): number {
      return BODY_HIGH_TAU_BY_TYPE[type];
    }
    ```
  - В `COOLDOWN_TIERS` изменить порог `high` с `0.4` на `0.5` (`medium: 0.3`, `soft: 0.18`, `none: 0`, `SPICE_COOLDOWN_DAYS = 4` без изменений).
  - В `buildThresholdsSnapshot()` заменить `bodyHighTau` на `bodyHighTauByType: { ...BODY_HIGH_TAU_BY_TYPE }`.
- **[`src/features/depletion/types/depletion.types.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/types/depletion.types.ts):**
  - В `DepletionThresholdsSnapshot`: `bodyHighTau: number` → `bodyHighTauByType: Record<CoreType, number>`.
  - В `CoreChunkForDepletion`: добавить опциональное поле `entityPassport?: string | null` (заполняется для `type === "case"`).
  - В `ScoredFactCandidate`: добавить `chunkType: CoreType` и `entityPassport?: string | null`.

### Шаг 2. Детерминированный `entityPassport`, скоринг и расчёт износа
- **Новый маленький модуль или функция в [`src/features/depletion/lib/math.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/lib/math.ts)** — чистая функция `buildCaseEntityPassport(text: string | null | undefined, facts: readonly string[]): string | null`:
  - Парсит из `text` до 3 коротких полей:
    - `кто:` из секции `START (...)` (если есть);
    - `было:` из секции `START (...)` (если есть);
    - `цифра/факт:` из секции `RESULT (...)` (если есть).
  - Очищает служебные хвосты источников `(страница кейса)`, `(puzat.ru)`, `(Пузат)`, `(интервью...)`, `(00:..--00:..)`, `\\$`, двойные пробелы/переносы.
  - Если `кто:` не найден (4 карточки без `START`), подставляет `facts[0]` как описание субъекта + `итог:` из `RESULT`.
  - Склеивает в 1 строку вида `кто; было: ...; итог: ...`, обрезая до `<= 240` символов без разрыва слова. Возвращает `null`, если данных нет.
- **[`src/features/depletion/lib/math.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/lib/math.ts):**
  - В `scoreCoreFactCandidates`: прокидывать `chunkType: chunk.type` и `entityPassport: chunk.type === "case" ? (chunk.entityPassport ?? null) : null` в `ScoredFactCandidate` (включая `no_embedding_fallback`).
  - В `buildCoreDepletionPlan`: заменить `BODY_HIGH_TAU` на `getBodyHighTau(chunk.type)`.
- **[`src/features/depletion/index.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/index.ts):**
  - В `loadBundleChunksFromDb`: добавить в `SELECT` выражение `CASE WHEN type = 'case' THEN text ELSE NULL END AS text` (не гоняет текст `knowledge`/`fact`/`swipe` по сети).
  - При сборке `coreChunks`: для `row.type === "case"` вычислять `entityPassport: buildCaseEntityPassport(row.text, facts)` (для `knowledge` — `null`).

### Шаг 3. Шаги `check-facts.ts` и `extract-post-facts.ts`
- **[`src/features/depletion/steps/check-facts.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/steps/check-facts.ts):**
  - Собрать сгруппированный вход `buildGroupedSources(candidates)`:
    - группировка по `chunkId`;
    - нейтральная сортировка групп по `chunkId` (`a.chunkId.localeCompare(b.chunkId)`) → присвоение `sourceId = "S1".."Sk"`;
    - для `sourceType === "case"` при непустом `entityPassport` добавлять `entityPassport`, для `knowledge` — не добавлять;
    - внутри группы `pairs: [{ id, chunkFact, postFact }]`.
  - Внедрить Post-LLM Guard (§3.2): `z.preprocess` для `id` и `level` (`trim().toLowerCase()`) + `expectedIdByLower` маппинг.
  - Обновить user-сообщение: передавать `ИСТОЧНИКИ И ПАРЫ ДЛЯ ПРОВЕРКИ (JSON):` (`JSON.stringify({ sources })`) + явное требование строго нижнего регистра `level` (`"none" | "partial" | "full"`) и обязательного возврата всех `${candidates.length}` id включая `"none"`.
  - Исправить цикл ретраев (§3.3): `assistant + user` при ошибке валидации, чистый `baseMessages` при сетевом сбое.
- **[`src/features/depletion/steps/extract-post-facts.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/depletion/steps/extract-post-facts.ts):**
  - Исправить цикл ретраев (§3.3): `assistant + user` при ошибке валидации, чистый `baseMessages` при сетевом сбое.
  - При `unique.length > POST_FACTS_MAX` логировать `console.warn(\`[depletion] post_facts: извлечено \${unique.length} фактов (> \${POST_FACTS_MAX}), обрезано до \${POST_FACTS_MAX}\`)`.

### Шаг 4. Обновление обоих промптов (на диске, без сида в БД)
- **[`docs/Info_ForGeneration/validation/depletion/Depletion_Fact_Checker_Prompt.md`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/Info_ForGeneration/validation/depletion/Depletion_Fact_Checker_Prompt.md):**
  - Обновить `## Что входит в запрос`: описать структуру `sources[]` (`sourceId: "S1".."Sk"`, `sourceType: "case" | "knowledge"`, опциональный `entityPassport` для `case`, массив `pairs[]`), подчеркнув, что `S1..Sk` обезличены и порядок не отражает важность источника.
  - Добавить отдельный блок **`## Раздельные правила по sourceType`** (или расширить секцию `### none` + `## Независимость пар`):
    - **`sourceType: "case"` — обязательная проверка тождества героя:** все пары внутри одного `S_k` и его `entityPassport` описывают одного конкретного человека/кейс. Сначала проверь, идёт ли в `ТЕКСТЕ ПОСТА` речь именно об этом герое (`entityPassport` и совокупность фактов `S_k` совпадают по биографии/цифрам/городу/имени). Если `S_k` — **другой человек** (другие стартовые/итоговые суммы, город, имя вроде «Олег» или «Владимир», которого нет в посте, другая биография), то **любые** типовые совпадения в `S_k` (*«бывший сисадмин»*, *«работал параллельно»*, *«делегировал команде»*, случайное попадание в широкий диапазон вложений) **обязательно оцениваются как `none`**.
    - **`sourceType: "knowledge"` — независимая проверка фактов:** все заметки относятся к методологии/опыту одного автора, поэтому каждый факт проверяется самостоятельно — отсутствие других фактов того же `S_k` в посте не мешает ставить `full`/`partial`.
  - Уточнить границу **`partial` vs `none`** (убрать слишком мягкую трактовку «абстрактный намёк»): совпадение одного тематического слова или общей идеи без уникальной сути исходного факта (*«стройка»* для кейса на 60 статей, *«увеличение числа статей»* для плана на 11 000 текстов и 1 млн, *«правила меняются»* про РСЯ вместо продажи ссылок в поиске) — это **`none`**, а не `partial`.
  - Добавить **2 калибровочных примера `none`**:
    1. Коллизия субъектов `case` (`entityPassport` другого героя с другими цифрами/именем vs совпавшее общее утверждение *«бывший сисадмин»* / *«совмещал с работой»* → `none`).
    2. Составной специфичный факт (`1 млн, 11 000 текстов за 4 месяца, KPI`) vs одна абстрактная фраза в посте (*«планировал расти через увеличение числа статей»* → `none`).
  - В `## Контракт выхода` и `## Самопроверка`:
    - явно прописать **строго нижний регистр** ключей и значений `level` (`"none"`, `"partial"`, `"full"`);
    - капсом/жирным выделить запрет на пропуск `none`-пар: **вернуть ровно `N` объектов — по одному на каждый входной `id` из всех `sources[].pairs[]`, включая все `"level": "none"`**.
- **[`docs/Info_ForGeneration/validation/depletion/Depletion_Post_Facts_Prompt.md`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/Info_ForGeneration/validation/depletion/Depletion_Post_Facts_Prompt.md):**
  - В `## Контракт выхода` и `## Игнорируй`: явно запретить искусственно «добивать до 12» за счёт художественных метафор (*«витрина пустого магазина»*), оторванных мета-ремарок без фактуры (*«в интервью 2021 года автор рассказывал...»*), лозунгов/принципов и финальных CTA — лучше вернуть 7–9 плотных проверяемых фактов, чем 12 с водой.
  - Усилить правило 2: запретить контекстные связки без раскрытия (*«После этого эпизода...»*, *«Параллельно...»*).
  - Усилить правило 4: не додумывать причинно-следственную связь между соседними абзацами, если её нет в тексте.

### Шаг 5. Синхронизация калибровочного раннера `tests/depletion/` с основной системой
- **[`tests/depletion/lib/loader.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/tests/depletion/lib/loader.ts):**
  - В `loadBundleChunksReadOnly`: добавить `CASE WHEN type = 'case' THEN text ELSE NULL END AS text` и вычислять `entityPassport: buildCaseEntityPassport(row.text, facts)` для `case` (полный паритет с `src/features/depletion/index.ts`).
- **[`tests/depletion/run-calibration.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/tests/depletion/run-calibration.ts):**
  - В `checkTruncatedTail`: пробрасывать `chunkType: p.chunkType` и `entityPassport` (из `coreChunks`) в `ScoredFactCandidate`.
- **[`tests/depletion/lib/stats.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/tests/depletion/lib/stats.ts):**
  - Заменить `BODY_HIGH_TAU` на `getBodyHighTau(plan.chunkType)` в `buildBodySimByGroup` (строка 209), чтобы статистика по группам считалась строго по боевому порогу типа чанка.
- **[`tests/depletion/lib/formatter.ts`](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/tests/depletion/lib/formatter.ts):**
  - В `formatRunHeader`: печатать `bodyHighTau(knowledge=${thresholds.bodyHighTauByType.knowledge}, case=${thresholds.bodyHighTauByType.case})`.

### Шаг 6. Unit-тесты основного контура (`src/features/depletion/__tests__/`)
Создать компактный набор unit-тестов (с DI-моками `chat` без сети и БД), проверяющий все изменения V2:
1. `buildCaseEntityPassport`: извлечение `кто` + `было` + `цифра/факт`, чистка служебных ссылок, fallback на `facts[0]` при отсутствии `START`, обрезка длины.
2. `scoreCoreFactCandidates`: отсечка `DEPLETION_PREFILTER_TAU = 0.50`, веса `W_FACT = 0.75 / W_BODY = 0.25`, проброс `chunkType` и `entityPassport`, обход префильтра для `no_embedding_fallback`, кап `25`.
3. `buildCoreDepletionPlan`: раздельный `BODY_HIGH_TAU_BY_TYPE` (`case` `0.784` → `bodyBonus = 0`, `case` `0.85` → `0.10`, `knowledge` `0.79` → `0.10`) и обновлённый `COOLDOWN_TIERS` (`0.43` → `medium 7d`, `0.53` → `high 12d`).
4. `checkFactCandidates`:
   - группировка по анонимным `S1..Sk` без утечки `anchor`/`donor` и реальных `chunkId`, нейтральная сортировка, `entityPassport` только у `case`;
   - **Post-LLM Guard нормализация:** `{"results": [{"id": " p1 ", "level": "FULL"}, {"id": "P2", "level": " Partial "}, {"id": "p3", "level": "None"}]}` проходит с 1 попытки и возвращает канонические `"full" | "partial" | "none"`;
   - невалидный `level` (`"maybe"`) или пропущенный `id` запускает ретрай с корректной парой сообщений `{ role: "assistant" }` + `{ role: "user" }`;
   - сетевой throw на попытке 1 запускает попытку 2 с чистыми `baseMessages` (без второго `user`).
5. `extractPostFacts`: корректный `assistant + user` при ретрае и предупреждение при срезке `> POST_FACTS_MAX`.

---

## 5. Протокол верификации и контрольного аудита V1 → V2

### 5.1. Автоматические проверки (выполняет агент-реализатор)
1. `npm run typecheck` — `0` ошибок TypeScript по всему репо.
2. Прогон новых unit-тестов `src/features/depletion/__tests__/` + регрессия смежных сьютов (`npm run test:pipeline`, `npm run test:retrieval`).
3. **Перед калибровочным прогоном V2 сохранить базу V1:** скопировать `tests/depletion/last-run.json` → `tests/depletion/last-run-v1.json`, чтобы не перезаписать эталон V1.
4. Запустить калибровочный прогон V2 в строго read-only режиме на тех же 8 постах:
   ```bash
   npx tsx --env-file=.env tests/depletion/run-calibration.ts --check-truncated --save-json=tests/depletion/last-run-v2.json
   ```
   *(проверить, что в `DepletionRun` и `ChunkDepletionLedger` по-прежнему `0` новых записей от калибровки).*

### 5.2. Чек-лист сравнения V1 → V2 (для агента-аудитора)
При аудите `last-run-v2.json` против `last-run-v1.json` обязательно дать ответ по **каждому из 5 пунктов**:
1. **Эффект `W_FACT / W_BODY = 0.75 / 0.25` (гипотеза):**
   - Изменились ли ранги и `pairScore` пограничных чистых `full` (`KNOW-0005 f#3` в `ls-03`, `CASE_0025 f#3` в `db-02`) и доноров?
   - Упало ли число `anchor=none` в топ-10? Выросло ли число `none` выше `min(full)`?
   - **Вердикт аудитора:** оставить `0.75 / 0.25` или откатить на `0.70 / 0.30`?
2. **Эффект `DEPLETION_PREFILTER_TAU = 0.50`:**
   - Ручная проверка всех пар со статусом `vector_reject`: действительно ли `0` потерянных чистых TP (`Recall`)?
   - Сколько пар/пост в среднем дошло до `fact_judge` и сколько постов упёрлось в кап `25`?
3. **Эффект `sources[]` + `entityPassport` + обновлённого `Depletion_Fact_Checker_Prompt.md`:**
   - Сколько осталось FP на `case`-донорах (в V1 было `8/8` FP и `4` ложных `cooldown`)?
   - Сохранился ли 100% Recall на `case`-якорях (`CASE_0025`, `CASE_0022`, `CASE_0024`) и на реальных `knowledge`-донорах (`KNOW-0004`, `KNOW-0007`, `KNOW-0009` в `ls-01-know-0005`)?
   - Ушли ли ложные `partial` по одному слову/теме (`KNOW-0004 f#3` в `db-01`)?
4. **Эффект `BODY_HIGH_TAU_BY_TYPE` (`0.78 / 0.84`) и `COOLDOWN_TIERS.high = 0.50`:**
   - `0` ложных `bodyBonus` на `donor_case` (`CASE_0026`)?
   - Адекватны ли итоговые `plannedDelta` и `cooldown` по всем 8 якорям и 37 донорам (включая `medium 7d` для `2/5` `knowledge`-якорей)?
5. **Эффект Post-LLM Guard, запрета пропуска `none`, фикса ретраев и `Depletion_Post_Facts_Prompt.md`:**
   - Стало ли число ретраев `fact_judge` равно `0` (`wastedCost = $0`)?
   - Как изменились средняя цена 1 поста и латентность (цель `~$0.0012–0.0015`, `~14–16s`)?
   - Ушли ли метафоры/мета-ремарки из `postFacts` (в т.ч. `ls-03-know-0005`) и перестала ли модель искусственно добивать ровно до `12` на коротких постах?

### 5.3. После реализации V2
- Обновить статус `DepletionPlanV2.md` в [PROJECT_MAP.md](../../../PROJECT_MAP.md) (`📋 План не реализован` → `✅ Реализован`) и актуализировать [DepletionFeature.md](./feature/DepletionFeature.md).
- Зафиксировать результаты аудита V2 в `docs/System/Learning/plan/03-Depletion/audit/DepletionCalibrationAuditV2.md`.
- Только после утверждения метрик V2 переходить к [DepletionAfterPlan.md](./DepletionAfterPlan.md) (включая сид финализированных промптов в БД `ValidationFiles`).
