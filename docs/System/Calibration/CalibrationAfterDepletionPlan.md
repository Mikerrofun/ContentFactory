---

**Дата:** 31.12.2026
**Теги:** #calibration #regeneration #validation #groundedness #plan
**Статус:** 📋 План не реализован (финальная спецификация зафиксирована 31.12.2026)

---

# CalibrationAfterDepletionPlan — спецификация доработок после прогона `CASE_0065`

> **Зачем этот документ:** Зафиксировать реальный кейс, где `high groundedness` доехал до `finalBody` после `Regeneration`, подтверждённые по коду причины и **согласованную спецификацию** доработок (диагностическая двойная валидация, `claim`, `<fixes>`, мягкий `Quote-Survival Guard`, точечный `Number-Lock`, `assistant + user` ретраи и правки промптов).

---

## 1. Зафиксированный кейс (живой прогон, `CASE_0065`)

### Исходный чанк
`data/chunks/case/CASE_0065.json` (`type: "case"`, `pillar: "PROOF"`):
- `START`: `кто: Силов, участник бесплатного семинара; занимается недвижимостью`, `было: нет`, `ограничения: нет`.
- `ACTIONS`: посетил бесплатный семинар и конспектировал ключевые мысли; отметил как наиболее полезные блоки выбор ниши и планирование проекта; планирует внедрять рекомендации.
- `RESULT`: `цифра/факт: нет`, `срок: нет`.
- `KEY INSIGHT`: «монетизацию ожидает как следующий важный блок».
- `REPEATABLE STEP (что читателю повторить)`: «На любом обучении вести конспект и сразу после занятия оформить 1-страничный план: выбранная ниша → план проекта → следующий вопрос (в кейсе --- монетизация).»

> Дополнительно: в JSON `depletion: 1`, фактура крайне тонкая (отзыв без цифр результата и без исходной точки «было»).

### Что нашла валидация и что осталось в `finalBody`

| Замечание | Severity | Тип | Цитата исходника | Итог в `finalBody` | Диагноз |
|---|---|---|---|---|---|
| `P1 / C1 / [I1]` | **high** | `groundedness` | «На бесплатном семинаре познакомился с одним человеком» | **Осталось дословно** | Полный пропуск самого приоритетного замечания (ломало завязку от 1-го лица). |
| `P2 / C4 / [I2]` | medium | `groundedness` | «когда дошли до выбора ниши и планирования проекта» | Исправлено | Хронология убрана. |
| `P3 / C5 / [I3, I4]` | medium | `ai_tells`, `groundedness` | «Не «как заработать миллион», а выбор ниши и план.» | Поверхностно | «Миллион» убран, но осталась та же конструкция отрицания («Именно выбор ниши и план, а не что-то другое.»). |
| `P5 / C11 / [I5]` | medium | `groundedness` | «он ведёт конспект и сразу после занятия собирает одностраничный план» | **Поверхностно** | Убрано «сразу после занятия», но **главная причина осталась**: `REPEATABLE STEP` всё так же приписан как реальное действие Силова. |
| `P5 / C13 / [I6]` | low | `voice_tone` | «У него дальше монетизация.» | Дрейф фактуры | Стало «У него следующий шаг — заработок на проекте.», тогда как в чанке Силов монетизацию только *ожидает*. |
| `P7 / C17–C19 / [I7–I9]` | med / med / low | `groundedness` | «Многие говорят мне…», «разбираться целиком и не нужно», «Достаточно зафиксировать…» | Исправлено | Старый `P7` переписан/убран. |

### Дополнительная ручная находка (не была поймана в Round 1)
- Фрагмент **«Один ушёл с эмоцией. Второй — с планом на одну страницу и понятным следующим шагом.»** остался в финальном посте и усиливает неподтверждённый тезис, что Силов реально выполнил одностраничный план. Это прямой тест **recall** чекера `groundedness` на втором проходе валидации.

### Что дополнительно проверить в БД по этому `pipelineRunId`
- `RegenerationRun.model` и `RegenerationRun.promptVersion` (не было ли fallback на слабую модель, актуальна ли версия `Regeneration_Prompt` в `PromptGenerationsFiles`).
- `RegenerationRun.usedFullBundle` (ожидается `true`, т.к. `seriousCount = 6 >= 3` → режим `deep`).
- `RegenerationRun.inputIssues` (фактическое значение `agreedByBoth` у `P1 / C1` — в скопированном UI бейдж `x2` не отображался).

---

## 2. Подтверждённый аудит причин (по коду и промптам)

1. **Гвард `checkRegenerationGuards` не проверяет закрытие конкретных замечаний (`src/features/regeneration/steps/guard.ts`).**
   - Проверка факта правки: `normalize(regeneratedText) !== normalize(oldText)`. Если из 8 замечаний исправлены 5, а `P1 (high)` не тронут вообще — гвард пропускает текст.
   - `Number-Lock` полностью отключается при любом `groundedness`-замечании (`if (!hasGroundednessIssues)`), даже если замечание не про числа.
2. **Однопроходный конвейер без обратной связи (`src/features/pipeline/index.ts`).**
   - После `Regeneration` текст сразу идёт в `punctuation` (защищён `word-guard` / Левенштейном, факты не меняет) → `title` → `finalBody` → `depletion`.
   - При этом в БД и в коде **уже есть** enum `ValidationTargetKind.regenerated` (миграция `20261226160500_before_learning_refactoring`, индекс `@@index([pipelineRunId, targetKind])`, `runValidation({ targetKind })`), но он нигде не вызывается.
3. **Нет по-пунктовой отчётности редактора (`docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md`).**
   - Выход — только `<regenerated_post>...</regenerated_post>`. При 5–10 замечаниях в одном проходе модель молча теряет пункты или правит только формулировку (тайминг), не устраняя смысл замечания.
4. **Конфликт инструкций и неудачный порядок контекста (`src/features/regeneration/steps/prompt.ts` + `Regeneration_Prompt.md`).**
   - Инвариант #1 требует сохранять *«главную мысль, сюжет и угол подачи»*, а исправление `P1 C1` ломает саму завязку («познакомился» → «отзыв участника»). Модель защищает хук первого абзаца вопреки приоритету `groundedness`.
   - `buildRegenerationMessages` ставит `BEST`-эталоны и полный бандл *до* поста и JSON-замечаний; `claimId` / `claims[]` аналитика выбрасываются.
5. **Ретраи `Regeneration` теряют предыдущий ответ модели (`src/features/regeneration/index.ts`).**
   - При отказе гварда передаётся только `lastError` в конце `user`-сообщения без `assistant`-ответа (в отличие от уже исправленного паттерна `assistant + user` в `depletion`).
6. **Перекос в `PILLARS.md` (`PROOF`) и отсутствие правила про `REPEATABLE STEP` в `BodyGeneration`.**
   - В `docs/Info_ForGeneration/generation/core/PILLARS.md` (строки 64–69) все 4 стиля `PROOF` завязаны на результат/цифру/поворот.
   - В промптах генерации не указано, что `REPEATABLE STEP` — это не действие героя.
   - `VOICE_FINGERPRINT.md` и `GUARDRAILS.md:112` проверены дословно — они **не** требуют выдумывать сцены, их не трогаем.
7. **Рассинхрон документации:** `docs/System/Peregeneration/feature/PeregenerationFeature.md` указывает `REGENERATOR_DEEP_ISSUES_THRESHOLD = 5`, в коде (`src/features/regeneration/config/regeneration.config.ts`) — `3` + добавлен `REGENERATOR_DEEP_TOTAL_ISSUES_THRESHOLD = 5`.

---

## 3. Утверждённая спецификация доработок

### 3.1. Диагностическая двойная валидация (сразу в `runPipeline`, без 2-го прохода `Regeneration`)
- В `src/features/pipeline/index.ts` после успешного `Regeneration` (когда `regeneration.status === "done"` и есть `regeneratedText`) вызываем `runValidation` повторно по `regeneratedText` с:
  - `targetKind: "regenerated"`;
  - `generatedPostId: undefined` (обязательно, т.к. `ValidationRun.generatedPostId` имеет `@unique`);
  - тем же `pipelineRunId`, `pillar`, `topic`, `bundleContext`.
- **Строго диагностический режим:**
  - второй проход `Regeneration` не запускаем;
  - сбой повторной валидации не роняет `PipelineRun` (изолированный `try/catch` + лог / `stepErrors`);
  - **изоляция SSE `onEvent`:** не передавать общий `emit` Round 1 во второй проход валидации (иначе события перезатрут прогресс/состояние Round 1 в UI);
  - цель — статистика и наглядная картина: **Residual** (что не починил `Regeneration`), **Regression** (что сломал `Regeneration`), **Validator variance** (что чекеры нашли/потеряли на неизменённом тексте, вкл. «Второй — с планом на одну страницу…»).
- Проверено по коду: все текущие выборки `ValidationRun` (`src/app/api/pipeline/run/route.ts`, `src/app/api/validation/route.ts`, `src/features/statistics/server/{queries,sync}.ts`, `src/features/pipeline-run/server/run-from-db.ts`) уже фильтруют `targetKind: "generated"`, поэтому вторая строка `targetKind: "regenerated"` не смешается со статистикой и старым UI. Дополнительно сделать явный вывод/сравнение Round 2 там, где это нужно для диагностики.

### 3.2. Передача `claim` из паспорта аналитика в `Regeneration`
- Прокинуть в `Regeneration` `claimId` и соответствующую запись `ClaimRecord` (`type`, `text`) из паспорта аналитика (`ValidationRun.analysis.claims[]`):
  - `type`: `fact | episode | conclusion | evaluation | promise`;
  - `text`: суть утверждения отдельно от дословной формулировки.
- В `src/features/regeneration/steps/prompt.ts` включать `claimId`, `claimType` и `claimText` в объект каждого замечания (если привязка есть).
- Зачем: модель правит **смысл утверждения** (а не обрезает одно слово, как в `P5 C11`), различает тип дефекта (`episode` — убрать/перестроить завязку, `fact` — сверить с бандлом или убрать, `promise` — снять обещание) и получает стабильный ключ для `<fixes>`.

### 3.3. Блок `<fixes>` и новая колонка `RegenerationRun.fixes`
- В `prisma/schema.prisma` добавить nullable-колонку `fixes Json?` в `model RegenerationRun` (миграция вручную по протоколу `docs/DB_MIGRATIONS.md`).
- Формат ответа LLM в `Regeneration_Prompt.md` — два XML-блока:
  1. `<fixes>` — краткий структурированный отчёт по каждому замечанию (`id`, `claimId?`, `paragraph`, `severity`, `action: removed | rewritten | corrected_from_bundle | kept_low`, короткая заметка о том, какую **причину** устранили);
  2. `<regenerated_post>` — чистый итоговый текст поста.
- В `src/features/regeneration/steps/parse.ts`:
  - вырезать `<fixes>` (в `regeneratedText`, `punctuation`, `title`, `finalBody` и `depletion` попадает только `<regenerated_post>`);
  - мягкий парсинг с нормализацией (`trim`, lowercase `action`);
  - **страховка против ложных падений (Вариант А):** жёсткий retry **только** если блок `<fixes>` отсутствует/не парсится **или** пропущен обязательный **`high`**-пункт; пропуски/шероховатости по `medium`/`low` пишутся как warning (не ронять прогон из-за мелочей).
- Сохранять распарсенный массив `fixes` в `RegenerationRun.fixes`, отдавать через `GET /api/regeneration` и показывать в `RegenerationBlock` рядом с diff.

### 3.4. Мягкий `Quote-Survival Guard` (жёсткий блок только на `high`)
- В `src/features/regeneration/steps/guard.ts` добавить проверку выживания цитат:
  - нормализация обеих строк: нижний регистр, `ё → е`, снятие кавычек/пунктуации, схлопывание пробелов;
  - **жёсткий блок (retry), чтобы не замыкать систему:** только для замечаний с **`severity === "high"`**, при **длине нормализованной `quote` ≥ 3 слов или ≥ 15 символов**, и только при **дословном** сохранении этой `quote` в `regeneratedText` (в тексте ошибки: убрать или переписать без выдумки, сохранив живость и связность абзаца). Короткие `high`-цитаты понижаются до предупреждения, чтобы 1–2 слова не вызвали ложный блок;
  - **мягкая диагностика (без отклонения попытки):** проверка перекрытия значимых слов (уровень Б против косметических правок вроде `P5 C11`), короткие `high`-цитаты и дословное выживание `medium groundedness` пишутся как предупреждения (в лог / поле предупреждений) и сверяются по двойной валидации.

### 3.5. Точечный `Number-Lock` при `groundedness`
- В `src/features/regeneration/steps/guard.ts` не выключать `Number-Lock` целиком при `hasGroundednessIssues === true`:
  - если `hasGroundednessIssues === false` — как сейчас (`numberTokens(oldText) ∪ numberTokens(factContext)`);
  - если `hasGroundednessIssues === true` и передан полный бандл (`contextKind === "full"`) — считать разрешёнными `numberTokens(factContext) ∪ numberTokens(cleanOldText)`, где `cleanOldText` — абзацы без `groundedness`-замечаний (плюс исключение проблемных `quote`); любые новые цифры вне этого множества отклоняются на retry;
  - если `hasGroundednessIssues === true` и `factContext === null` — оставить fallback с `console.warn`.

### 3.6. Диалоговый retry `assistant + user`
- В `src/features/regeneration/index.ts` перевести ретраи (до `RETRY_DEFAULTS.validateAttempts`) на диалог `[...baseMessages, { role: "assistant", content: lastAssistantText }, { role: "user", content: ... }]` (по образцу `depletion`).
- При сетевом/транспортном `throw` сбрасывать `lastAssistantText = null` и повторять с чистыми `baseMessages`.

### 3.7. Промпты (`Regeneration_Prompt.md`, `Body_Base_Prompt.md`, `PILLARS.md`)
- **`Regeneration_Prompt.md` + `src/features/regeneration/steps/prompt.ts`:**
  - явный приоритет: `groundedness`/`compliance` (`high`/`medium`) важнее сохранения завязки/сюжетной рамки;
  - прямая установка: **сохранять живость и связность текста, не превращать в сухой конспект**, но не выдумывать и не делать косметическую правку (убрать саму причину замечания);
  - поднять сводку обязательных замечаний (`high` / `groundedness`) выше исходного поста (не прятать в хвосте после 3 `BEST` и бандла);
  - пересидить `Regeneration_Prompt` в `PromptGenerationsFiles` после правок.
- **`Body_Base_Prompt.md`:**
  - жёсткая граница по фактам: **не додумывать вообще** (никаких выдуманных личных знакомств, обращений аудитории, хронологий или цифр) — раскрывать только те данные, которые реально есть, живо и в нужном стиле;
  - по `REPEATABLE STEP`: это **не** выполненное действие героя; простой уместный совет читателю иногда допустим, но не должен тащиться в каждый пост по умолчанию.
- **`PILLARS.md` (`PROOF`):**
  - добавить простое направление **разбор мысли** (без «стиля отзывов» — прямой живой разбор наблюдения/мысли из материала, когда в карточке нет цифр результата).
- **Пересид в БД:** после правок пересидить изменённые файлы в `PromptGenerationsFiles`.
- **Тонкие `case`-карточки (`было: нет`, `RESULT: нет`):** на роль `anchor` **оставляем как есть**.
- **Не трогаем:** `VOICE_FINGERPRINT.md` и `GUARDRAILS.md:112`.

---

## 4. Чек-лист реализации

- [ ] Миграция БД (`RegenerationRun.fixes Json?`) по протоколу `docs/DB_MIGRATIONS.md` + `prisma generate`.
- [ ] Подключить диагностический `runValidation({ targetKind: "regenerated", generatedPostId: undefined })` в `src/features/pipeline/index.ts` (с изолированным `onEvent`, без затирания SSE Round 1).
- [ ] Передать `claims[]` / `claimId` в `Regeneration` (`pipeline/index.ts` → `regeneration/types` → `steps/input.ts` → `steps/prompt.ts`).
- [ ] Реализовать `<fixes>` в `steps/parse.ts` (жёсткий retry только при отсутствии блока или пропуске `high`, по `medium`/`low` — warning), сохранение в `RegenerationRun.fixes`, отдачу в API и вывод в `RegenerationBlock`.
- [ ] Обновить `steps/guard.ts`: мягкий `Quote-Survival Guard` (жёсткий блок только на дословный `high` с `quote` ≥ 3 слов или ≥ 15 символов; остальное — предупреждения) + точечный `Number-Lock` при `groundedness`.
- [ ] Перевести ретраи в `src/features/regeneration/index.ts` на `assistant + user` со сбросом после throw.
- [ ] Обновить `Regeneration_Prompt.md`, `Body_Base_Prompt.md`, `PILLARS.md` и пересидить в `PromptGenerationsFiles`.
- [ ] Актуализировать порог `REGENERATOR_DEEP_ISSUES_THRESHOLD` (`5 → 3`) в `PeregenerationFeature.md`.
- [ ] Добавить unit-тесты на `<fixes>`, мягкий `Quote-Survival`, точечный `Number-Lock`, `claim`-проброс и `assistant + user` ретрай; прогнать живую серию с двойной валидацией и разобрать находки.
