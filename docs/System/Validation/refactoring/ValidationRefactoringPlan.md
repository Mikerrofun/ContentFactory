> **Статус: ✅ ПЛАН РЕАЛИЗОВАН (16.12.2026).** Отчёт о реализации — [ValidationRefactoringFeature.md](./ValidationRefactoringFeature.md), статус в `docs/PROJECT_MAP.md` обновлён на `✅ Реализован`. (Живые контрольные прогоны из шага 8 выполняются отдельно при ручной проверке.)

# План рефакторинга этапа валидации (Validation v1.5)

## 0. Контекст и цели

В этапе валидации уже реализованы главный аналитик (`analyst`) и 5 субагентов-чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) в режиме Shadow. По итогам первых прогонов выявлены четыре системные проблемы:

1. **Неверный статус на карточках чекеров в UI:** при `score = 1.00` (или `0.96` без ошибок) карточка чекера показывает `итог warn`, потому что UI передаёт в каждую карточку общий `verdict` всего `ValidationRun`, а не локальный статус конкретного субагента.
2. **Нестабильный и рассинхронизированный `score` от LLM:** модели плохо калибруют числа — ставят `< 1.0` при пустом `issues[]`, либо `0.70` при множестве `medium`-замечаний; вдобавок фильтрация битых цитат (`droppedQuotes`) в коде не пересчитывает `score` модели. Правила шкалы продублированы в 5 промптах.
3. **Последовательное выполнение независимых чекеров:** в `src/features/validation/Validation/index.ts` все 5 чекеров выполняются по очереди через `await`, хотя все читают один и тот же текст и паспорт аналитика. Это кратно замедляет этап.
4. **Плавающие прогоны (нестабильный recall):** один и тот же чекер на одном посте иногда находит проблему, а иногда пропускает её — особенно на объёмных промптах вроде `Validation_Structure_Prompt.md` (842 строки / ~96 KB).

**Что НЕ входит в этот план:**
- Субагент-синтезатор (`synthesizer`, §3.4 `ValidationPlan.md`), редактор-оркестратор, второй раунд и перегенерация заголовка — не трогаем.
- Миграции схемы Prisma не требуются: формат `ValidationRun.checks` (JSON) остаётся обратно совместимым.

---

## 1. Локальный вердикт на каждом субагенте + общий вердикт прогона

### Проблема в коде
В `src/features/pipeline-run/ui/blocks/ValidationChecksBlock.tsx` и `ValidationSubSteps.tsx` проп `verdict` (итог всего прогона по 5 чекерам) пробрасывается внутрь каждой карточки `CheckerCard` / `CheckerDetails`. В результате чистый чекер с `score: 1.00` и `issues: []` отображается с бейджем `итог warn`, если любой соседний чекер выдал `medium`.

### Решение
1. В `src/features/validation/Validation/steps/checkers/verdict.ts` вынести чистую функцию для одного чекера:
   - `computeCheckerVerdict(check: CheckerEntry): ValidationVerdict | null` (или вызов `computeVerdict([check])` — логика та же: для одного чекера `fail` если `score < VERDICT_FAIL_BELOW` или `high` у `HARD_CHECKERS`, `warn` если `score < VERDICT_WARN_BELOW` или есть `medium`, иначе `pass`).
   - `computeVerdict(checks)` остаётся общим вердиктом этапа: если хотя бы один чекер `fail` → `fail`, иначе если хотя бы один `warn` → `warn`, иначе `pass`.
2. На фронте (`src/features/pipeline-run/`):
   - Бэк и контракт `GET /api/validation` / `CheckerEntry` под это не трогаем: фронт в будущем будет переписываться полностью, поэтому сейчас **просто дублируем** тот же расчёт на клиенте — добавляем локальный helper `computeSingleCheckerVerdict(check)` по тем же порогам (`0.3` / `0.7`) и `HARD_CHECKERS` (`groundedness`, `compliance`).
   - В `CheckerCard` и `CheckerDetails` показываем **локальный вердикт именно этого чекера** (при `issues: []` и `score: 1.00` — всегда зелёный `pass`).
   - В шапке блока `ValidationBlock` оставить **общий вердикт прогона** (если хоть один чекер не прошёл — `warn` или `fail`).

---

## 2. Детерминированный расчёт `score` кодом и чистка промптов

### Принципиальное решение
**Модели-чекеры больше не выставляют `score`.** Задача LLM — найти все нарушения, привязать точную цитату (и `claimId`, где применимо), объяснить механизм и выставить `severity`. Итоговый `score` для каждого чекера вычисляет код детерминированно по валидированному списку `issues[]` (уже после фильтрации `droppedQuotes`).

### 2.1. Формула расчёта `score` в коде
Создать модуль `src/features/validation/Validation/steps/checkers/score.ts` с функцией `computeCheckerScore(checkerId: string, issues: CheckerIssue[]): number`:

- **0 находок (`issues.length === 0`)** → строго **`1.0`** (всегда `pass`).
- **Только `low`-находки** (нет `medium` и `high`):
  - Диапазон `[0.75, 0.95]` (всегда `pass` по порогу `VERDICT_WARN_BELOW = 0.70`).
  - Пример формулы: `max(0.75, round2(1.0 - 0.05 * lowCount))` (1 low → `0.95`, 2 low → `0.90`, 5+ low → `0.75`).
- **Есть `medium` (без `high`)**:
  - Диапазон `[0.35, 0.74]` (верхняя граница `0.74`, пол `0.35` — warn-only чекеры не проваливаются в `fail < 0.30`).
  - Старт от `0.74` при первом `medium`, каждый дополнительный `medium` снижает сильнее (например, `-0.08`), каждый `low` — слабее (например, `-0.02`), с клампом `[0.35, 0.74]`.
  - Примеры: 1 medium → `0.74`, 3 medium → `0.58`, 6+ medium → `0.35`.
- **Есть `high`** (только `HARD_CHECKERS`: `groundedness`, `compliance`):
  - Диапазон `[0.00, 0.59]` (при этом `verdict` для hard-чекера с `high` — всегда `fail`).
  - Старт от `0.55` при первом `high`, далее штрафы за дополнительные `high` (`-0.15`), `medium` (`-0.05`), `low` (`-0.01`), с клампом `[0.00, 0.59]`.
- Результат округляется до 2 знаков (`Math.round(val * 100) / 100`).

> **Важно:** `computeCheckerScore` вызывается **после** `validateCheckerAnswer` (и после внутреннего Summary, см. §4). Поэтому отброшенные битые цитаты (`droppedQuotes`) никогда не снижают `score`.

### 2.2. Изменения в валидаторе ответа (`validate.ts`)
- В `src/features/validation/Validation/steps/checkers/validate.ts`:
  - Убрать проверку `raw.score` как обязательного поля контракта.
  - Если модель по инерции вернёт поле `score`, просто игнорировать его (не считать ошибкой JSON).
  - Проверять только структуру верха (`isRecord(raw)`, `Array.isArray(raw.issues)`) и валидность каждой находки (`quote`, `reason`, `severity`, `claimId?`).
  - Для warn-only чекеров (`!HARD_SET.has(checkerId)`) при желании дополнительно клампить случайный `high` → `medium` или оставлять на совести промпта (зафиксировать в тесте).
  - После валидации возвращать `{ issues }` (без `score`), а `score` досчитывать в раннере через `computeCheckerScore(checkerId, issues)`.

### 2.3. Изменения в промптах и пересид БД
1. **`docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md`:**
   - Переписать последний абзац: убрать упоминание «единственная метрика субагента — его `score` от 0 до 1».
   - Зафиксировать единый базовый контракт для всех чекеров:
     - Субагент возвращает **только** `checkerId` и массив `issues[]` (каждый элемент: `quote`, `reason`, `severity`, опционально `claimId`).
     - Субагент **не выставляет `score`**, не возвращает блок `metrics` и не выносит итоговый вердикт `pass/warn/fail` — оценку и вердикт вычисляет код по найденным замечаниям и их `severity`.
     - Если нарушений нет, возвращается `{"checkerId":"<id>","issues":[]}`.
2. **Все 5 специфичных промптов чекеров:**
   - `docs/Info_ForGeneration/Validation_Groundedness_Prompt.md`
   - `docs/Info_ForGeneration/Validation_Compliance_Prompt.md`
   - `docs/Info_ForGeneration/Validation_Voice_Tone_Prompt.md`
   - `docs/Info_ForGeneration/Validation_AI_Tells_Prompt.md`
   - `docs/Info_ForGeneration/Validation_Structure_Prompt.md`
   - В каждом из них:
     - **Полностью удалить** раздел `## Score` / `## 10. Score` и любые упоминания `score` в шапке, контракте выхода, JSON-примерах и чек-листах самопроверки.
     - Оставить в каждом промпте только его специфику `severity` (hard-чекеры: `high | medium | low`; warn-only: `medium | low`).
     - Обновить JSON-пример выхода: убрать поле `"score": ...`.
3. **Пересид в БД (`ValidationFiles`):**
   - После правок прогнать `npx tsx src/features/validation/scripts/seed-validation-files.ts` (поднимет `fileVersion` у `Validation_SubAgents_Base_Prompt` и всех 5 изменённых чекеров, плюс создаст новую запись для промпта Summary из §4).

---

## 3. Параллельный запуск субагентов-чекеров

### Проблема в коде
В `src/features/validation/Validation/index.ts` чекеры `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure` запускаются последовательно через `await`.

### Решение
1. После завершения аналитика запускать все 5 чекеров **одновременно через `Promise.all`**.
2. **Общий `AbortController` на группу чекеров (fail-fast):**
   - Если любой чекер падает окончательно (после всех ретраев и всех уровней fallback — что на практике означает падение OpenRouter/сети), в `catch` немедленно вызывается `groupController.abort()`.
   - Каждый чекер получает комбинированный сигнал `AbortSignal.any([stepCtrl.signal, groupCtrl.signal])` (свой дедлайн + общая отмена группы). Остальные 4 чекера не тратят время и токены впустую.
3. **Детерминированный порядок и учёт цены:**
   - Собирать результаты кортежем `const [grounded, compliant, voiceTone, aiTells, structured] = await Promise.all([...])` и формировать `checks` в фиксированном порядке.
   - `checkerCost` аккумулируется в `tracked` по факту каждого завершённого ответа LLM — при падении одного из чекеров уже потраченные деньги остальных не теряются и пишутся в `recordCost("validation", failedCost)`.
4. **Live-статусы для UI (SSE):**
   - Убедиться, что при старте `Promise.all` все 5 подэтапов переходят в `active`, а по завершении каждого — независимо в `done` (или `error`). `ValidationSubSteps.tsx` уже поддерживает несколько одновременных `active`-строк.

---

## 4. Стабилизация прогонов: x2 на разных моделях + внутренний Summary чекера

### Идея
Чтобы избавиться от «плавающих» пропусков (когда модель в одном прогоне замечает ошибку, а в другом проскакивает мимо), каждый чекер «за ширмой» делает **2 параллельных прогона на разных моделях**, а затем **внутренний Summary-вызов** сводит их в единое заключение чекера. В БД (`ValidationRun.checks`) и на фронт уходит **один итоговый `CheckerEntry` на чекер** — внешняя архитектура и будущий `synthesizer` (§3.4) не меняются.

### 4.1. Реестр моделей: Слот A + общий Слот B + Summary (`src/config/model-registry.ts`)
Запуск одной и той же модели дважды при `temperature: 0` даёт одинаковые слепые зоны. Поэтому **для каждого из 5 валидаторов** прогон идёт парой «Слот A + Слот B» на моделях разных семейств/провайдеров:

- **Слот A (Прогон 1)** — текущие per-checker кейсы в `MODEL_REGISTRY` (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure` — у всех `primary: DEEPSEEK_1214`, `fallback: DEEPSEEK` / `GLM`). Они уже прописаны и остаются как есть.
- **Слот B (Прогон 2)** — **один общий кейс** в `MODEL_REGISTRY` (например, `validation_ensemble_b`) **для всех 5 чекеров**: `primary: GLM` (`z-ai/glm-5.3-flash`), `fallback: INKLING` (`thinkingmachines/inkling-2-small`), `fallback2: DEEPSEEK` (`deepseek/deepseek-v4.1-flash-1017`). Так как модели у всех чекеров и так одинаковые, один общий Слот B гарантирует, что для каждого чекера второй прогон идёт на альтернативном семействе моделей без дублирования 5 лишних кейсов.
- **Слот Summary (`checker_summary`)** — один общий кейс для всех 5 чекеров (`primary: DEEPSEEK_1214`, `fallback: DEEPSEEK`, `fallback2: GLM`).

> **Конфигурируемость:** добавить флаг в `validation.config.ts` (например, `CHECKER_ENSEMBLE_ENABLED = true`), чтобы в тестах или при отладке можно было переключать режим без переписывания раннера.

### 4.2. Поток внутри `runChecker` («за ширмой») и учёт стоимости
```
                  ┌──► Прогон 1 (Слот A, temp 0) ──► validateCheckerAnswer ──► issuesA, costA
Вход чекера ─────┤                                                                             ├──► Fast-path / Summary LLM (costSummary) ──► validateCheckerAnswer ──► computeCheckerScore ──► 1 CheckerEntry (cost = costA + costB + costSummary)
                  └──► Прогон 2 (Слот B, temp 0) ──► validateCheckerAnswer ──► issuesB, costB
```

1. **Два параллельных прогона (`Promise.all`):**
   - Оба прогона получают один и тот же `system` (`base + [extra] + specific`) и `user`-сообщение.
   - Оба проходят стандартный цикл ретраев и `validateCheckerAnswer` (проверка JSON, дословных цитат, `claimId`).
   - Промежуточные списки находок `issuesA` и `issuesB` отдельно **не сохраняются** в БД и **не показываются** в UI — нам важен только итоговый результат после Summary.
   - Если один из двух прогонов окончательно упал после всех ретраев и фолбэков — падает чекер (сохраняем строгое правило честного падения).
2. **Fast-path (экономия на чистых постах):**
   - Если `issuesA.length === 0 && issuesB.length === 0` → Summary LLM **не вызывается**. Сразу возвращаем `{ issues: [], score: 1.0, cost: costA + costB }`.
3. **Внутренний Summary-вызов (один общий агент для всех 5 чекеров):**
   - Один общий промпт `docs/Info_ForGeneration/Validation_Checker_Summary_Prompt.md` → таблица `ValidationFiles` (`seed-validation-files.ts`).
   - **Вход Summary:**
     - роль/название чекера (`checkerId`) и допустимые `severity` (hard vs warn-only);
     - текст поста с префиксами `[P1]`, `[P2]`… (чтобы Summary мог сверить цитаты и отсечь явные галлюцинации);
     - два валидированных массива `issuesA` и `issuesB` (со всеми `quote`, `claimId?`, `reason`, `severity`).
   - **Задача Summary:**
     - **Union + дедуп:** если обе модели нашли одно и то же место (пересекающиеся цитаты или один `claimId`/смысл) — объединить в один пункт, взяв наиболее точное, полное и доказательное объяснение (`reason`), без потери деталей.
     - **Уникальные находки (нашла только одна модель):** сохранить, если замечание конкретно, опирается на цитату и соответствует области чекера; отбросить, если это явная придирка/галлюцинация, противоречащая тексту поста.
     - **Конфликт `severity` по одному месту:** выбрать более обоснованный по тексту (при равной убедительности — более строгий, чтобы не скрывать проблему).
     - Вернуть строгий JSON `{ "checkerId": "...", "issues": [...] }` (без `score`).
   - Ответ Summary проходит `validateCheckerAnswer` (те же ретраи и проверка дословных цитат + `claimId`), затем код считает `score = computeCheckerScore(checkerId, summaryIssues)`.
4. **Учёт денег и запись в `ValidationRun.checks` (контракт не меняется):**
   - Все внешние контракты (`CheckerEntry`, `ValidationRun.checks`, `PipelineRun.costs`) остаются **прежними** — по факту внутри чекера просто выполняется двойная генерация + Summary, поэтому расходуется ~2x+ токенов.
   - **Сложение стоимости:** внутри `runChecker` (на выходе после Summary или fast-path) суммируются все три слагаемых:
     - `totalCost = costA + costB + costSummary` (включая стоимость всех ретраев каждого из трёх вызовов).
   - Итоговый `totalCost` записывается в `CheckerEntry.cost` и попадает в общий `checkerCost` шага валидации → `recordCost("validation", ...)`. При падении любого прогона накопленная стоимость уже завершившихся запросов также не теряется и уходит в `failedCost`.
   - В `ValidationRun.checks` пишется **ровно один `CheckerEntry` на чекер**:
     - `score` — посчитан кодом по `summaryIssues`;
     - `issues` — итоговый массив после Summary;
     - `cost` — `costA + costB + costSummary`;
     - `model` — компактная строка связки (например, `modelA + modelB -> summaryModel`, при fast-path `modelA + modelB`), чтобы в логах и UI было видно, какие модели участвовали.

---

## 5. Облегчение `Validation_Structure_Prompt.md`

Сейчас [Validation_Structure_Prompt.md](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/Info_ForGeneration/Validation_Structure_Prompt.md) занимает **842 строки (~96 KB)**. Такой объём размывает внимание модели и дополнительно снижает стабильность находок.

### Что сокращаем (бережно, без потери критериев)
1. **Удаляем весь раздел `## 10. Score`** и все упоминания `score` (в рамках §2 этого плана).
2. **Убираем многократное дублирование запрета на редактуру:** сейчас «ты диагност, не редактор, не предлагай правки и `fixHint`» повторяется в преамбуле, §1, §4, §11, чек-листе §12 и финальном абзаце. Оставить один жёсткий блок в начале и 1 пункт в чек-листе.
3. **Сжимаем «воду» в методологическом разделе §2** (RST, Centering/Entity Grid, Theme–Rheme, QUD, Reverse outline): перевести из академического пересказа в компактные прикладные правила-проверки.
4. **Убираем дублирование базового промпта:** всё, что уже задано в `Validation_SubAgents_Base_Prompt.md` (формат JSON, полнота `reason`, отсутствие `metrics`), не пересказывать заново.
5. **Что обязательно сохраняем целиком:**
   - главный принцип «не навязывай тексту композицию»;
   - тест разумного прочтения (§1.3);
   - все **8 маркеров С01–С08** с их «Что проверять», «Тест оформления» и «Не оформляй»;
   - законные композиционные исключения и границы с соседними чекерами;
   - правила работы с паспортом аналитика и приоритет текста поста.
6. **Ориентир:** сократить размер примерно на **25–35%** (до ~550–600 строк), затем пересидить в `ValidationFiles`.

---

## 6. Порядок выполнения задач

| Шаг | Что делаем | Файлы |
|---|---|---|
| **1** | Кодовый расчёт `score` + обновление `validateCheckerAnswer` (убрать требование `score` от LLM) + `computeCheckerVerdict` | `steps/checkers/score.ts`, `validate.ts`, `verdict.ts`, `run-checker.ts`, юнит-тесты |
| **2** | Починить локальный вердикт на карточке каждого чекера в UI (общий `verdict` оставить только в шапке) | `ValidationChecksBlock.tsx`, `ValidationSubSteps.tsx`, `ValidationBlock.tsx` |
| **3** | Обновить `Validation_SubAgents_Base_Prompt.md`, вычистить `score` из всех 5 промптов чекеров, бережно сократить `Validation_Structure_Prompt.md` | `docs/Info_ForGeneration/Validation_*_Prompt.md` |
| **4** | Написать `Validation_Checker_Summary_Prompt.md`, добавить в `seed-validation-files.ts`, прогнать пересид всех промптов валидации в БД | `docs/Info_ForGeneration/Validation_Checker_Summary_Prompt.md`, `seed-validation-files.ts` |
| **5** | Добавить вторую модельную цепочку и кейс `checker_summary` в `model-registry.ts` + `docs/models.md` | `src/config/model-registry.ts`, `docs/models.md` |
| **6** | Внедрить x2-прогон + fast-path + Summary «за ширмой» внутри `runChecker` | `steps/checkers/run-checker.ts`, `validation.config.ts`, тесты чекеров |
| **7** | Перевести 5 чекеров в `runValidation` на параллельный `Promise.all` с общим `AbortController` | `Validation/index.ts`, `pipeline-isolation.test.ts` |
| **8** | Прогнать тесты, `typecheck`, сделать 2–3 живых контрольных прогона на одном посте для проверки стабильности и времени, оформить `ValidationRefactoringFeature.md` и обновить `docs/PROJECT_MAP.md` | `__tests__/`, `docs/System/Validation/refactoring/` |

---

## 7. Критерии приёмки (валидация результата)

1. **Локальный вердикт в UI:** на прогоне, где 4 чекера чистые (`issues: []`) и 1 дал `medium`, у 4 чистых карточек стоит `score 1.00` + зелёный `pass`, у 1 проблемного — `warn`, в шапке всего этапа — общий `warn`.
2. **Детерминированный `score`:**
   - ни один промпт чекера не содержит секции `Score` и поля `score` в JSON-контракте;
   - `issues: []` всегда даёт `score: 1.00`;
   - 5+ `medium`-находок дают заметно более низкий балл (ближе к `0.35–0.45`), а не `0.70`;
   - при `droppedQuotes > 0`, если все цитаты отброшены, `score` равен `1.00`.
3. **Параллельность:** время выполнения этапа 5 чекеров сокращается в ~3–4 раза по сравнению с последовательным; при принудительном падении одного чекера остальные отменяются через `AbortSignal`.
4. **Стабильность (x2 + Summary):** на 2–3 повторных прогонах одного и того же поста список ключевых находок стабильно воспроизводится; в `ValidationRun.checks` по-прежнему ровно 5 записей (по одной на чекер); на чистом чекере (`issuesA = []`, `issuesB = []`) Summary не вызывается.
5. **Все юнит-тесты** (`src/features/validation/Validation/__tests__/**`) и `tsc --noEmit` зелёные.
