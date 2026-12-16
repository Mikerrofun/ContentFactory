> **Статус: 📋 ПЛАН НЕ РЕАЛИЗОВАН (создан 16.12.2026).** После реализации рядом создаётся отчёт `SynthesizerFeature.md`, а статус в `docs/PROJECT_MAP.md` обновляется на `✅ Реализован`. Внутренняя уборка `checker_summary` из `run-checker.ts` выполняется отдельно вне этого плана.

# План агента-синтезатора валидации (`synthesizer`)

## 0. Контекст и роль

В этапе валидации уже реализованы главный аналитик (`analyst`) и 5 параллельных субагентов-чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) в режиме Shadow с x2-ансамблем (два прогона на разных моделях, замечания складываются в `ValidationRun.checks[]`), детерминированным расчётом `score` кодом (`score.ts`) и локальными вердиктами.

**Задача синтезатора** — быть единым сборщиком после всех 5 чекеров раунда:
1. Принять **все** замечания всех 5 чекеров (включая возможные дубли от x2-генерации внутри одного чекера и пересечения между разными чекерами) и текст поста с метками `[P1]..[Pn]`.
2. Объединить дубли и пересекающиеся замечания по одному месту **без потери каких-либо подробностей и причин**, переводя внутренние ссылки на номера правил/маркеров чекеров (`М04`, `С05`, `Правило 21`, `GUARDRAILS §1`) в самодостаточное описание сути проблемы (агент перегенерации эти внутренние коды не получает).
3. При редком прямом неразрешимом конфликте выбрать победителя по жёсткой иерархии приоритетов (`groundedness` > `structure` > `ai_tells` > `compliance` > `voice_tone`), а проигравший пункт убрать из `issues[]` и зафиксировать в `dropped[]` с причиной.
4. Отсеять в `dropped[]` 100% очевидные буквальные галлюцинации (прямое противоречие тексту поста), с жёстким запретом отбрасывать замечания `groundedness`.
5. Выдать строгий валидированный JSON (`{ issues, dropped }`) в `ValidationRun.summary`, который станет одним из входных блоков для будущего агента перегенерации/редактуры.

**Что синтезатор НЕ делает:**
- Не проверяет пост заново и не придумывает новые замечания.
- Не применяет правки, не переписывает текст и не даёт директив «обязательно удалить» (как править — решает следующий агент-редактор).
- Не собирает целиком промпт редактора (в промпте перегенерации будут и другие данные; отчёт синтезатора — один из его подэтапов).
- Не выставляет `score` и не выносит `verdict` (это по-прежнему считает код).

**Целевой порядок дальнейших этапов (вне этого плана, для контекста):**
`Аналитик → 5 чекеров (параллельно, x2) → Синтезатор (этот план) → Редактор/перегенерация → Финальный агент пунктуации (сразу применяет правки пунктуации с кодовым word-guard) → Перегенерация заголовка`.

---

## 1. Место в пайплайне, хранение и прогресс

- **Точка запуска:** в `src/features/validation/Validation/index.ts` сразу после `Promise.all` 5 чекеров и расчёта `computeVerdict(checks)`.
- **Хранение в БД:** результат записывается в уже существующую колонку **`ValidationRun.summary`** (`Json?`, см. `docs/System/Validation/schema.md` §2). Миграции Prisma не требуются.
- **Прогресс и SSE:**
  - Добавить шаг `"synthesizer"` в `ValidationStepId` (`src/features/pipeline/events.ts`) и в `initialValidationProgress()` (`src/features/validation/lib/persist-validation.ts`).
  - По ходу работы `runValidation` пишет статус `active → done/error` в `ValidationRun.progress.synthesizer` и эмитит `validation_step` по тому же контракту, что и чекеры.
- **Учёт цены:** стоимость вызовов синтезатора (включая ретраи) суммируется в общий `cost` шага `"validation"` (`PipelineRun.costs.validation`) и сохраняется внутри `ValidationRun.summary.cost`.
- **Кейс модели:** завести отдельный кейс `"synthesizer"` в `src/config/model-registry.ts` (и зафиксировать в `docs/models.md`), `temperature: 0`, `response_format: { type: "json_object" }`.
- **Промпт в БД:** исходник `docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md` → сид в `ValidationFiles` через `src/features/validation/scripts/seed-validation-files.ts` под именем `Validation_Synthesizer_Prompt` (рантайм читает только БД; `Validation_SubAgents_Base_Prompt` к синтезатору **не** прибавляется — у синтезатора свой самодостаточный контракт).

---

## 2. Подготовка входа (кодовая пре-группировка и сортировка)

Чтобы модели было максимально просто находить дубли (как внутри x2-прогона, так и между разными чекерами), код предварительно подготавливает и упорядочивает все входящие замечания **до** вызова LLM:

1. **Сбор всех замечаний раунда:** обходим все 5 записей `checks[]` (в фиксированном порядке `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) и разворачиваем их `issues[]` в плоский список.
2. **Привязка к локации в тексте:**
   - Текст поста разбивается на абзацы `splitParagraphs(text)` → `[P1]`, `[P2]`, …, `[Pn]`.
   - Для каждой цитаты `quote` через `buildQuoteIndex` / поиск подстроки вычисляется:
     - `paragraph`: метка абзаца (`"P1"`, `"P2"`, …; если цитата охватывает границу абзацев — первый абзац),
     - `charStart`: позиция начала цитаты в тексте (для сортировки внутри одного абзаца).
3. **Сортировка по близости в тексте:**
   - Список сортируется по `(paragraphIndex ASC, charStart ASC, claimId ASC, checkerId ASC)`.
   - В результате все замечания, относящиеся к одному абзацу и к ближайшим/пересекающимся фрагментам текста, идут **строго подряд друг за другом**.
4. **Временная нумерация на лету (`I1..In`):**
   - После сортировки код присваивает каждому замечанию временный ID `I1`, `I2`, …, `In` (только для этого вызова синтезатора — контракты чекеров и БД не меняются).
   - В `user`-сообщение синтезатора передаются:
     1. Текст поста с префиксами `[P1]`, `[P2]`, … (без бандла и без паспорта аналитика).
     2. Отсортированный и пронумерованный JSON-массив всех входящих замечаний:
        ```json
        [
          {
            "id": "I1",
            "paragraph": "P2",
            "checkerId": "ai_tells",
            "severity": "medium",
            "claimId": "C2",
            "quote": "дословная цитата",
            "reason": "полное обоснование чекера"
          }
        ]
        ```

---

## 3. Fast-path (без вызова LLM)

Перед вызовом LLM проверяем количество входящих замечаний `N`:
- **`N === 0`:** LLM не вызывается. Сразу возвращается чистый объект `summary` (`issues: [], dropped: [], model: null, cost: 0, attempts: 0, degraded: false, inputCount: 0`).
- **`N === 1`:** LLM не вызывается (дубли невозможны). Единственное замечание упаковывается кодом в `issues[0]` с `sourceIds: ["I1"]`, `checkers: [issue.checkerId]`, `degraded: false`, `cost: 0`.

---

## 4. Контракт выхода и строгая валидация JSON в коде

### 4.1. Ожидаемая форма JSON от LLM

```json
{
  "issues": [
    {
      "paragraph": "P4",
      "quote": "дословная цитата из поста",
      "claimId": "C3",
      "checkers": ["ai_tells", "structure"],
      "severity": "medium",
      "sourceIds": ["I3", "I4"],
      "reason": "Полное самодостаточное описание всех проблем этого фрагмента с сохранением подробностей из каждого замечания, без ссылок на внутренние номера правил и маркеров."
    }
  ],
  "dropped": [
    {
      "sourceId": "I7",
      "reason": "Буквальное противоречие тексту поста (или: прямой конфликт с I2, приоритет выше)."
    }
  ]
}
```

### 4.2. Строгая программная проверка (`validateSynthesizerAnswer`)

Каждый ответ LLM проходит жёсткий кодовый валидатор. Любое нарушение ниже считается **невалидным ответом** и отправляется на **программный retry** (до `RETRY_DEFAULTS.validateAttempts`, с передачей точного текста ошибки в следующую попытку):

1. **Структура верхнего уровня:**
   - Ответ содержит валидный JSON-объект (`extractJsonObject` + `JSON.parse`).
   - `Array.isArray(raw.issues)` и `Array.isArray(raw.dropped)` — оба поля обязательны (если `dropped` отсутствует, считаем невалидным контрактом, чтобы модель всегда отдавала полную схему).
2. **Валидация каждого элемента `issues[]`:**
   - `paragraph` — непустая строка формата `P<число>` в пределах числа абзацев поста.
   - `quote` — непустая строка, **дословно присутствующая в тексте поста** (проверка через `buildQuoteIndex(text)`, без префиксов `[Pn]`).
   - `claimId` — опционально; если передано, должно присутствовать среди `claimId` входных замечаний из `sourceIds` (придумывать новые `claimId` запрещено).
   - `checkers` — непустой массив валидных `checkerId`, точно совпадающий с множеством чекеров, чьи `sourceIds` указаны в этом пункте (уникальные значения).
   - `severity` — строго из `"high" | "medium" | "low"`, и не ниже максимального `severity` среди объединённых `sourceIds` (либо строго равно максимуму, чтобы модель не занижала серьёзность при слиянии; если все чекеры warn-only, `high` запрещён).
   - `sourceIds` — непустой массив уникальных валидных ID из входного набора `I1..In`.
   - `reason` — непустая содержательная строка.
3. **Валидация `dropped[]`:**
   - `sourceId` — валидный входной ID.
   - `reason` — непустая строка с объяснением причины отсева (буквальное противоречие тексту или прямой конфликт с указанием ID победителя).
   - **Жёсткий запрет для `groundedness`:** если в `dropped[]` попал любой `sourceId`, принадлежащий чекеру `groundedness` → ответ **отклоняется** с ошибкой: *«Замечания groundedness запрещено переносить в dropped (у синтезатора нет бандла, и у groundedness высший приоритет): [I...]»*.
4. **Программный Loss-Check (100% покрытие без потерь):**
   - Собираем множество всех `sourceIds`, упомянутых в `issues[]`, и всех `sourceId` из `dropped[]`.
   - **Ни один ID не должен быть потерян:** если есть входные ID из `I1..In`, не попавшие ни в `issues[].sourceIds`, ни в `dropped[].sourceId` → ответ **отклоняется** с точной ошибкой: *«Потеряны замечания: [I3, I6]. Включи каждое из них в issues (отдельным пунктом или через sourceIds при слиянии) либо явно обоснуй в dropped»*.
   - **Нет пересечения `issues` и `dropped`:** один и тот же `sourceId` не может одновременно находиться и в `issues[]`, и в `dropped[]`.
   - **Нет неизвестных ID:** каждый `sourceId` обязан существовать во входном списке `I1..In`.

### 4.3. Детерминированный Fallback (защита от падения)

В отличие от чекеров, падение LLM-синтезатора после всех ретраев **не должно** ронять весь шаг валидации (см. `ValidationPlan.md` §3.4):
- Если после `RETRY_DEFAULTS.validateAttempts` попыток (или при сетевой/таймаут ошибке) валидный JSON не получен — собираем `summary` **детерминированно кодом**:
  - точный дедуп по нормализованной паре `(quote, checkerId)` (а при совпадении точной `quote` между разными чекерами — склейка `reason` через перенос строки с сохранением обоих `checkers[]` и максимального `severity`);
  - сортировка по `(paragraphIndex, charStart)`;
  - `dropped: []`, флаг **`degraded: true`** и текст ошибки в `error`.
- Все потраченные на попытки деньги сохраняются в `summary.cost` и в `PipelineRun.costs.validation`.

---

## 5. Сохраняемая структура `ValidationRun.summary`

```ts
export interface SynthesizedIssue {
  paragraph: string;          // "P1".."Pn"
  quote: string;              // дословная цитата из поста
  claimId?: string;
  checkers: string[];         // уникальные чекеры-источники
  severity: Severity;         // max severity из слитых замечаний
  sourceIds: string[];        // ["I1", "I3"]
  reason: string;             // самодостаточное объединённое описание без ссылок на номера правил
}

export interface SynthesizedDropped {
  sourceId: string;
  checkerId: string;          // дописывает код по sourceId
  quote: string;              // дописывает код по sourceId
  reason: string;
}

export interface ValidationSummary {
  round: number;
  inputCount: number;         // сколько замечаний пришло на вход
  issues: SynthesizedIssue[];
  dropped: SynthesizedDropped[];
  degraded: boolean;          // true только при кодовом fallback
  error: string | null;       // причина деградации, если degraded=true
  model: string | null;
  cost: number;
  promptVersion: string | null;
  attempts: number;
}
```

---

## 6. Файловая структура и порядок реализации

| Шаг | Что делаем | Файлы |
|---|---|---|
| **1** | Промпт синтезатора + регистрация в сиде `ValidationFiles` | `docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md`, `src/features/validation/scripts/seed-validation-files.ts` |
| **2** | Конфиг и кейс модели `"synthesizer"` | `src/config/model-registry.ts`, `docs/models.md`, `src/features/validation/Validation/config/validation.config.ts` |
| **3** | Типы, пре-группировка/сортировка входа, строгий валидатор с Loss-Check, кодовый fallback и шаг синтезатора | `src/features/validation/Validation/steps/synthesizer/{types.ts,input.ts,validate.ts,fallback.ts,index.ts}` |
| **4** | Встройка в оркестратор `runValidation`, запись `ValidationRun.summary`, шаг прогресса `synthesizer` и SSE | `src/features/validation/Validation/index.ts`, `src/features/validation/lib/persist-validation.ts`, `src/features/pipeline/events.ts`, `src/features/validation/Validation/types/validation-flow.types.ts` |
| **5** | Юнит-тесты: fast-path (0 и 1), пре-сортировка по `[Pn]` и `charStart`, слияние дублей, Loss-Check (потерянный ID → retry), запрет дропа `groundedness`, битая цитата → retry, кодовый fallback `degraded: true` | `src/features/validation/Validation/__tests__/synthesizer/synthesizer.test.ts` |
| **6** | Сид промпта в БД, `npm run test:validation`, `tsc --noEmit`, живой контрольный прогон, отчёт `SynthesizerFeature.md` + обновление `docs/PROJECT_MAP.md` | `docs/System/Validation/SubAgents/SynthesizerAgent/SynthesizerFeature.md`, `docs/PROJECT_MAP.md` |

---

## 7. Критерии приёмки

1. **Zero-loss гарантирован кодом:** на любом прогоне 100% входных замечаний `I1..In` распределены между `issues[].sourceIds` и `dropped[].sourceId`; ни один `groundedness`-пункт не может оказаться в `dropped[]`.
2. **Строгий JSON-контракт:** любое нарушение схемы, битая цитата, потерянный `sourceId` или заниженный `severity` вызывают программный retry с конкретной диагностикой ошибки.
3. **Качество слияния:** дубли от x2-прогона и пересечения разных чекеров по одному фрагменту объединяются в одну запись с сохранением **всех** причин и подробностей (без директив «точно убрать»).
4. **Fast-path и Fallback:** при `0` или `1` замечании LLM не вызывается (`cost = 0`); при отказе LLM шаг не роняет валидацию и возвращает детерминированный `summary` с `degraded: true`.
5. **Все юнит-тесты** `npm run test:validation` и `tsc --noEmit` зелёные.
