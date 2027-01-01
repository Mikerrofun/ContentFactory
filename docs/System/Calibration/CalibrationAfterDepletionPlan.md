---

**Дата:** 31.12.2026
**Теги:** #calibration #regeneration #validation #groundedness #plan
**Статус:** 📋 План не реализован (адаптирован под агента-реализатора 31.12.2026)

---

# CalibrationAfterDepletionPlan — план реализации для агента

> **Контекст задачи:** На живом прогоне по карточке `CASE_0065` (`data/chunks/case/CASE_0065.json`) этап `Regeneration` пропустил `high groundedness` в `P1` («На бесплатном семинаре познакомился с одним человеком»), поверхностно поправил `P5 C11` (убрал тайминг, но оставил приписанное герою действие из `REPEATABLE STEP`), внёс смысловой дрейф в `P5 C13` («ожидает монетизацию» → «следующий шаг — заработок на проекте») и заменил «Не X, а Y» в `P3 C5` на «Именно Z, а не что-то другое». Причина — отсутствие контроля закрытия конкретных замечаний в гвардах, отсутствие отчётности редактора по каждому пункту, потеря `claim`-контекста аналитика, отключение `Number-Lock` целиком при любом `groundedness`, ретраи без `assistant`-ответа, конфликт приоритетов в промптах и отсутствие повторной проверки после `Regeneration`.
>
> Цель — закрыть эти дыры **без замыкания системы** (не провоцировать ложные падения `PipelineRun` из-за Варианта А строгости в `runPipeline` и не убивать живость текста).

---

## 1. Контекст проекта (изучить перед началом работы)

Исполнителю необходимо прочитать только следующие модули — именно они определяют контракты, границы ответственности и точки встройки:

- **`docs/DB_MIGRATIONS.md`** — обязательный ручной протокол миграций БД (Prisma CLI по пулеру 6543 висит; рабочий путь: локальный SQL diff → транзакционное применение через `pg` → запись в `_prisma_migrations` → `prisma generate`).
- **`prisma/schema.prisma`** — модели `ValidationRun` (`generatedPostId` имеет `@unique`, enum `ValidationTargetKind` уже содержит `"regenerated"`, есть индекс `@@index([pipelineRunId, targetKind])`) и `RegenerationRun` (сюда добавляется nullable `fixes Json?`).
- **`src/features/pipeline/index.ts`** — оркестратор прогона (шаги `validation` → `regeneration` → `punctuation` → `title` → `final` → `depletion`). Обратить внимание на: (1) уже доступный в памяти `validation.passport?.claims`; (2) Вариант А строгости (`regeneration.status === "failed"` бросает исключение и останавливает весь `PipelineRun`); (3) передачу `emit` в `runValidation` (чтобы второй проход не перезатирал SSE Round 1).
- **`src/features/validation/Validation/steps/analyst/types.ts`** — контракт `ClaimRecord` (`id`, `type`, `text`, `quote`, `paragraphIndex`) и `TextPassport`.
- **`src/features/validation/Validation/steps/synthesizer/types.ts`** — контракт `SynthesizedIssue` (в т.ч. `claimId?`, `severity`, `agreedByBoth`, `checkers`, `paragraph`, `quote`, `reason`).
- **`src/features/validation/Validation/types/validation-flow.types.ts`** — контракт `RunValidationInput` (поля `targetKind?: ValidationTargetKind`, `generatedPostId: string | null`, `pipelineRunId`, `bundleContext`) и `ValidationDeps.onEvent`.
- **`src/features/regeneration/index.ts`**, **`config/regeneration.config.ts`**, **`types/regeneration.types.ts`** — текущий однопроходный цикл ретраев (до `RETRY_DEFAULTS.validateAttempts`), конфигурация порогов (`REGENERATOR_DEEP_ISSUES_THRESHOLD = 3` и др.), контракты `RunRegenerationInput`, `RunRegenerationOutput`, `PersistRegenerationInput`, `RegenerationDiff`.
- **`src/features/regeneration/steps/{input,prompt,parse,guard,diff}.ts`** — подготовка режима/контекста, сборка сообщений (`buildRegenerationMessages`), XML-парсер `<regenerated_post>`, 4 Pre-Flight гварда (и полное отключение `Number-Lock` при `hasGroundednessIssues`), поабзацный LCS-diff.
- **`src/features/regeneration/lib/persist-regeneration.ts`** — запись `RegenerationRun` через Prisma с перехватом `isMissingParentError`.
- **`src/shared/lib/number-tokens.ts`** — уже существующий хелпер `numberTokens`, который переиспользуется в точечном `Number-Lock`.
- **`src/features/depletion/steps/check-facts.ts`** (или `extract-post-facts.ts`) — существующий в проекте образец корректного диалогового retry (`assistant + user` при ошибке валидации/гварда и сброс на чистые `baseMessages` после сетевого `throw`).
- **`src/app/api/regeneration/route.ts`**, **`src/features/pipeline-run/api/regeneration.ts`**, **`src/features/pipeline-run/model/types.ts`**, **`src/features/pipeline-run/model/from-db.ts`**, **`src/features/pipeline-run/server/run-from-db.ts`**, **`src/features/pipeline-run/ui/blocks/RegenerationBlock.tsx`** — полная вертикаль чтения, нормализации, отображения в UI и `/compare` (везде явный список полей `RegenerationRun`, нужно аккуратно добавить `fixes`).
- **`docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md`**, **`docs/Info_ForGeneration/generation/body/Body_Base_Prompt.md`**, **`docs/Info_ForGeneration/generation/core/PILLARS.md`** (раздел `PROOF`, строки 64–69) — промпты, которые правятся и затем пересиживаются в `PromptGenerationsFiles` через **`src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts`**.
- **`src/features/regeneration/__tests__/regeneration.test.ts`** — существующий тестовый файл и паттерны проверок (`npm run test:regeneration`).

> **Что НЕ трогать:** `docs/Info_ForGeneration/generation/core/VOICE_FINGERPRINT.md`, `docs/Info_ForGeneration/generation/core/GUARDRAILS.md` (строка 112) и логику отбора тонких `case`-карточек на роль `anchor` (`pickAnchorByPillar` / `retrieval`).
>
> **Уже проверено (перепроверять не требуется):** все существующие выборки `ValidationRun` (`src/app/api/pipeline/run/route.ts`, `src/app/api/validation/route.ts`, `src/features/statistics/server/queries.ts`, `src/features/statistics/server/sync.ts`, `src/features/pipeline-run/server/run-from-db.ts`) уже фильтруют `targetKind: "generated"`, поэтому запись второй строки `ValidationRun(targetKind: "regenerated")` не смешается со статистикой и старым UI.

---

## 2. Архитектура, переиспользование и организация кода

- **Границы FSD:**
  - Доменная логика перегенерации (`claim`-маппинг, `<fixes>` парсинг, мягкий `Quote-Survival Guard`, точечный `Number-Lock`, диалоговый retry) живёт строго внутри `src/features/regeneration/`.
  - Сборка вызовов `runValidation` → `runRegeneration` → диагностический `runValidation(targetKind: "regenerated")` остаётся в оркестраторе `src/features/pipeline/index.ts`.
  - API-роут `src/app/api/regeneration/route.ts` только проксирует поля из БД; нормализация JSON и UI-представление живут в `src/features/pipeline-run/` (`api/regeneration.ts`, `model/types.ts`, `model/from-db.ts`, `server/run-from-db.ts`, `ui/blocks/RegenerationBlock.tsx`).
- **Что переиспользуем (без дублирования):**
  - `ValidationTargetKind.regenerated` и существующий индекс в `ValidationRun`.
  - `numberTokens` из `src/shared/lib/number-tokens.ts`.
  - `ClaimRecord` из `src/features/validation/Validation/steps/analyst/types.ts` (только `import type`).
  - `splitParagraphs` из `src/features/validation/Validation/steps/analyst/metrics.ts` (для выделения чистых абзацев в точечном `Number-Lock`).
  - `RETRY_DEFAULTS.validateAttempts` из `src/shared/lib/net/with-retry.ts`.
  - UI-примитив `Badge` в `src/features/pipeline-run/ui/common/Badge.tsx`.
  - Паттерн `assistant + user` retry из `src/features/depletion/steps/`.
- **Раскладка типов и конфигурации:**
  - Новые типы (`RegenerationFixAction`, `RegenerationFixItem`, `RegenerationGuardWarning`, `PreparedRegenerationIssue` и др.) и расширение `RunRegenerationInput`, `RunRegenerationOutput`, `PersistRegenerationInput` — в `src/features/regeneration/types/regeneration.types.ts`.
  - UI-типы (`RegenerationFixView` и поле `fixes` в `RegenerationData`) — в `src/features/pipeline-run/model/types.ts`.
  - Все новые пороги и параметры (минимальная длина цитаты для жёсткого блока `Quote-Survival`: `>= 3` слов или `>= 15` символов; порог overlap для диагностического уровня Б; список допустимых значений `action`; список приоритетных чекеров для сводки) — в `src/features/regeneration/config/regeneration.config.ts`, без «магических чисел» внутри `steps/*`.
  - Бизнес-логика проверок остаётся в `steps/parse.ts` и `steps/guard.ts`, без новых лишних слоёв.
- **Требования к комментариям:**
  - Комментировать только важные и неочевидные решения и сложные участки логики: почему `generatedPostId: undefined` при втором проходе валидации, почему `emit` Round 1 не прокидывается во второй проход, почему `<fixes>` даёт жёсткий retry только по `high`, почему короткие `high`-цитаты понижаются до warning, почему `Number-Lock` при `groundedness` объединяет бандл и чистые абзацы, почему при сетевом `throw` сбрасывается `lastAssistantText`. Не комментировать очевидные преобразования и не дублировать код словами.

---

## 3. Поэтапный flow реализации

### Этап 1. Схема БД и миграция (`RegenerationRun.fixes`)
- В `prisma/schema.prisma` в модель `RegenerationRun` добавить nullable-поле `fixes Json?`.
- Применить миграцию строго по протоколу `docs/DB_MIGRATIONS.md` (SQL diff → транзакция через `pg` → запись в `_prisma_migrations` → `prisma generate`).
- В `src/features/regeneration/lib/persist-regeneration.ts` пробросить `record.fixes` в `client.regenerationRun.create` (`Prisma.JsonNull` при отсутствии).

### Этап 2. Проброс `claims[]` из аналитика в `Regeneration`
- **Вход:** в `src/features/pipeline/index.ts` после Round 1 `doValidation(...)` извлекается `validation.passport?.claims` (массив `ClaimRecord[]` или `undefined`/`[]`).
- Передать `claims` в `RunRegenerationInput` (опциональное поле, чтобы не ломать существующие тесты/вызовы).
- В `src/features/regeneration/steps/input.ts` (`prepareRegenerationInput`) построить карту `claimId -> ClaimRecord` и обогатить каждое замечание полями `claimType` и `claimText` (если `issue.claimId` задан и найден в карте; если не найден — поля опускаются без ошибки). Дополнительно каждому замечанию присвоить стабильный локальный идентификатор для контракта `<fixes>` (например, `I1`, `I2`, ... — либо переиспользовать `issue.sourceIds[0]`? **Уточнение:** стабильный локальный `id` вида `F1..Fn` / `R1..Rn` или `issue.sourceIds[0]` — выбрать один детерминированный формат; безопаснее сквозной локальный `F1..Fn` или `issue.paragraph + индекс`, чтобы не конфликтовать при объединённых `sourceIds`).

### Этап 3. Диалоговый retry `assistant + user` в `runRegeneration`
- В `src/features/regeneration/index.ts`:
  - Базовые сообщения `[system, user]` собираются один раз до цикла попыток (`buildRegenerationMessages` без `lastError`).
  - В цикле `1..RETRY_DEFAULTS.validateAttempts`:
    - на попытке 1 (или если `lastAssistantText === null`) отправляются чистые `baseMessages`;
    - при ошибке парсера `<fixes>`/`<regenerated_post>` или отказе гварда сохраняется `lastAssistantText = llm.text`, а в следующую попытку уходит `[...baseMessages, { role: "assistant", content: lastAssistantText }, { role: "user", content: текст конкретной ошибки }]`;
    - если сам вызов `chat(...)` завершился сетевым/транспортным `throw` — сбросить `lastAssistantText = null` и повторить с чистыми `baseMessages` (если политика ретраев доходит до следующего шага, не пробрасывая fatal сразу; если текущий `catch` завершает попытку целиком — зафиксировать поведение сброса для совместимости с DI-ошибками и пробросом `AbortSignal`).

### Этап 4. Сборка сообщений (`steps/prompt.ts`) и контракт `<fixes>` + `<regenerated_post>` (`steps/parse.ts`)
- **Вход промпта (`buildRegenerationMessages`):** изменить порядок и акценты в `user`-сообщении:
  1. Метаданные поста и режим (`surgical` / `deep`).
  2. **Сводка обязательных замечаний** (вынести выше исходного поста, не прятать в самом низу после 3 `BEST` и бандла): перечислить все `high` и `medium` с чекерами `groundedness`, `compliance`, `ai_tells` (вместе с их `id`, `paragraph`, `severity`, `claimId`/`claimType` при наличии).
  3. Исходный пост с нумерацией `[P1]..[Pn]`.
  4. Полный список замечаний (JSON с полями `id`, `paragraph`, `quote`, `checkers`, `severity`, `agreedByBoth`, `reason` и опциональными `claimId`, `claimType`, `claimText`).
  5. Примеры живости (`BEST`) — с явной пометкой, что факты и сюжет отсюда не брать.
  6. Контекст фактуры (полный бандл или только якорь — по текущему правилу `needsFullBundle`).
- **Формат ответа LLM:** два XML-блока подряд:
  1. `<fixes>` — JSON-массив (или строковый структурированный формат; предпочтительно JSON-массив внутри `<fixes>...</fixes>` для предсказуемого парсинга и нормализации): для каждого замечания поля `id`, `claimId?`, `paragraph`, `severity`, `action` (`removed | rewritten | corrected_from_bundle | kept_low`), `note` (какую именно **причину** устранили и как сохранили связность).
  2. `<regenerated_post>` — чистый итоговый текст поста.
- **Логика `parse.ts`:**
  - Извлечь строго один тег `<regenerated_post>...</regenerated_post>` (как сейчас; при отсутствии, дубликате или пустом теле — жёсткий retry).
  - Вырезать и распарсить тег `<fixes>...</fixes>` — содержимое `<fixes>` **никогда** не попадает в `regeneratedText`, `punctuation`, `title`, `finalBody` и `depletion`.
  - Применить мягкую нормализацию к элементам `<fixes>`: `trim` строк, `toLowerCase()` для `action`, игнорирование лишних полей, сопоставление `id` без учёта регистра.
  - **Страховка против ложных падений (Вариант А):**
    - жёсткий retry **только** если блок `<fixes>` вообще отсутствует / не парсится **или** в нём пропущен хотя бы один обязательный **`high`**-пункт;
    - пропуски/шероховатости по `medium` и `low` (а также нераспознанные дополнительные поля) **не** отклоняют ответ, а записываются в `warnings` (`console.warn` + поле диагностических предупреждений).
  - Возвращать `{ ok: true, text, fixes, warnings }` либо `{ ok: false, error }`.

### Этап 5. Мягкий `Quote-Survival Guard` и точечный `Number-Lock` (`steps/guard.ts`)
- Вынести нормализацию цитаты/текста в чистый локальный хелпер: нижний регистр, `ё → е`, снятие кавычек и пунктуации, схлопывание пробелов.
- **Мягкий `Quote-Survival Guard`:**
  - Проходить по `issues`:
    - **Уровень А — жёсткий блок (retry):** запускается **только** если `issue.severity === "high"` **и** нормализованная цитата проходит порог минимальной длины из `regeneration.config.ts` (`>= 3` слов **или** `>= 15` символов) **и** дословно содержится в нормализованном `regeneratedText`. В тексте ошибки прямо просить убрать или переписать фрагмент без выдумки, **сохранив живость и связность абзаца**.
    - **Диагностические предупреждения (без retry):**
      - короткие `high`-цитаты (`< 3` слов и `< 15` символов), если выжили дословно;
      - дословное выживание `medium groundedness`;
      - **уровень Б** (перекрытие значимых слов без стоп-слов для `high` и `medium groundedness` выше порога из `regeneration.config.ts`, например `>= 0.75`) — ловит косметические правки вроде `P5 C11`.
  - Предупреждения пишутся в `console.warn` и возвращаются из гварда вместе с `{ ok: true, warnings }`.
- **Точечный `Number-Lock` при `groundedness`:**
  - Переиспользовать `numberTokens` из `src/shared/lib/number-tokens.ts` и `splitParagraphs`.
  - Ветвление:
    1. `hasGroundednessIssues === false` — прежняя логика: `allowed = numberTokens(oldText) ∪ numberTokens(factContext)`.
    2. `hasGroundednessIssues === true` и `contextKind === "full"` (полный бандл не пустой): собрать `cleanOldText` из абзацев `oldText`, **не задетых** замечаниями `groundedness` (и дополнительно вырезать из него `issue.quote`, если вдруг совпала), и вычислить `allowed = numberTokens(factContext) ∪ numberTokens(cleanOldText)`. Любое число в `regeneratedText`, отсутствующее в `allowed`, отклоняется с перечислением конкретных лишних токенов.
    3. `hasGroundednessIssues === true` и `contextKind !== "full"` (нет полного бандла) — оставить fallback (проверка отключена) с `console.warn`.
- Контракт возврата `checkRegenerationGuards`: `{ ok: true, warnings: RegenerationGuardWarning[] } | { ok: false, reason: string }`.

### Этап 6. UI, API и `/compare` для `<fixes>`
- **Сохранение:** в `src/features/regeneration/index.ts` передавать распарсенный `fixes` в `saveRegenerationRun` (в колонку `RegenerationRun.fixes`; при `skipped`/`failed` без валидного парсинга — `null`). Также возвращать `fixes` и `warnings` (в лог/результат, без новой колонки для warnings, если не потребуется позже).
- **API:** в `src/app/api/regeneration/route.ts` добавить `fixes: true` в `select`.
- **Нормализация и типы клиента (`src/features/pipeline-run/`):**
  - В `model/types.ts` добавить `RegenerationFixView` и опциональное/nullable поле `fixes: RegenerationFixView[] | null` в `RegenerationData`.
  - В `api/regeneration.ts` добавить `normalizeFixes` и пробросить поле в `normalizeRegeneration` (старые записи в БД без `fixes` безопасно нормализуются в `null` или `[]`).
- **UI (`src/features/pipeline-run/ui/blocks/RegenerationBlock.tsx`):**
  - Добавить компактную секцию **«Разбор правок (`<fixes>`)»** (выводится, если `data.fixes` непустой): на каждую запись показывать `id`, `paragraph`, `severity` (цветовым `Badge`), `claimId` (если есть), `action` (`Badge`: `removed` / `rewritten` / `corrected_from_bundle` / `kept_low`) и текст `note`.
  - При `null`/пустом массиве (старые прогоны, `skipped`, `failed`) секция скрывается без поломки вёрстки.
- **`/compare`:** добавить `fixes` в `select`/тип/маппинг в `src/features/pipeline-run/server/run-from-db.ts` (и вывести в текстовом дампе `serializeRunForCompare` рядом с `Diff`) и в `src/features/pipeline-run/model/from-db.ts`.

### Этап 7. Диагностическая двойная валидация в `runPipeline`
- В `src/features/pipeline/index.ts`, сразу после успешного блока `Regeneration` (условие: `regeneration?.status === "done" && Boolean(regeneration.regeneratedText?.trim())`) и **до** `punctuation`:
  - Вызвать `doValidation` повторно по `regeneration.regeneratedText` с параметрами:
    - `text: regeneration.regeneratedText`;
    - `pillar`, `topic`, `bundleContext` — те же, что у Round 1;
    - `pipelineRunId: runId`;
    - `targetKind: "regenerated"`;
    - `generatedPostId: null` (обязательно, иначе упадёт на `@unique` constraint `ValidationRun.generatedPostId`).
  - **Изоляция:**
    - `onEvent` в этот вызов **не** передавать (или передавать no-op), чтобы события `validation_step` / `validated` второго прохода не перезатирали прогресс и результат Round 1 в UI;
    - обернуть весь второй вызов в отдельный `try/catch`: сбой диагностики **никогда** не роняет `PipelineRun` (логируется через `console.warn` и при желании пишется как non-fatal `stepErrors` с `fatal: false`);
    - второй проход `Regeneration` по результатам Round 2 **не** запускается;
    - результат сохраняется автономно в `ValidationRun` со своим `costs` (как и Round 1, в `PipelineRun.costs` не дублируется).
- **Неопределённость (не блокирует реализацию):** отдельный UI-экран/вкладка для просмотра пары `generated` vs `regenerated` на фронте сейчас не требуется — данные пишутся в БД (`ValidationRun WHERE targetKind = 'regenerated'`) для последующей выборки и анализа (`Residual`, `Regression`, `Validator variance`).

### Этап 8. Промпты и пересид в БД
- **`docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md`:**
  - Явно поднять приоритет: **`groundedness`, `compliance` и `ai_tells` (`high`/`medium`) важнее сохранения завязки и сюжетной рамки**. Если выдуманная завязка или AI-конструкция нарушают эти чекеры, перестраивай зачин/абзац целиком.
  - Прямо зафиксировать баланс: **сохранять живость речи, ритм и связность** (не превращать текст в сухой конспект), но **не выдумывать факты** и **не делать косметические полуправки** (устранять саму причину замечания из `reason` и `claimText`, а не обрезать одно слово; не заменять «Не X, а Y» на другую конструкцию с отрицанием).
  - Обновить секцию формата вывода под два блока `<fixes>` + `<regenerated_post>` (с чётким описанием полей `action`: `removed | rewritten | corrected_from_bundle | kept_low` и обязательного покрытия всех `high`-пунктов).
- **`docs/Info_ForGeneration/generation/body/Body_Base_Prompt.md`:**
  - Зафиксировать границу по фактам: **не додумывать вообще** (никаких выдуманных личных знакомств, диалогов, обращений аудитории, хронологий, цифр или действий героя) — раскрывать живо и в нужном стиле только те данные, которые реально есть в якоре/бандле.
  - По `REPEATABLE STEP`: это **не** выполненное действие героя; простой уместный совет читателю иногда допустим, но не должен тащиться в каждый пост по умолчанию.
- **`docs/Info_ForGeneration/generation/core/PILLARS.md` (раздел `PROOF`, строки 64–69):**
  - Добавить простое направление **разбор мысли** (без «стиля отзывов» — прямой живой разбор наблюдения/мысли из материала, когда в карточке нет цифр результата или готовой сцены).
- **Пересид в БД:** после правок пересидить обновлённые файлы (`Regeneration_Prompt`, `Body_Base_Prompt`, `PILLARS`) в `PromptGenerationsFiles` через `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` (рантайм читает только БД; перед пересидом сверить актуальную версию строк в `PromptGenerationsFiles`).

---

## 4. Тестирование (минимальные проверки)

Прогонять существующими скриптами (`npm run test:regeneration`, `npm run test:pipeline`, `npm run test:pipeline-run`):

1. **`src/features/regeneration/__tests__/regeneration.test.ts`:**
   - **Проброс `claim`:** при наличии `claims[]` и `issue.claimId` в user-сообщение попадают `claimType` и `claimText`; при отсутствии совпадения поля опускаются без ошибки.
   - **Парсинг `<fixes>`:**
     - валидные `<fixes>` + `<regenerated_post>` → `<fixes>` вырезается из текста и возвращается распарсенным массивом (с нормализацией регистра/пробелов);
     - отсутствие `<fixes>` или пропуск обязательного `high`-пункта → `{ ok: false }` (retry);
     - пропуск `medium`/`low`-пункта → `{ ok: true }` с warning (не роняет прогон).
   - **Мягкий `Quote-Survival Guard`:**
     - дословное выживание `high` с цитатой `>= 3` слов / `>= 15` символов → `{ ok: false }`;
     - короткая `high`-цитата (`< 3` слов и `< 15` символов), `medium groundedness` и высокий token-overlap (уровень Б) → `{ ok: true }` с warning.
   - **Точечный `Number-Lock`:**
     - при `hasGroundednessIssues === true` и `contextKind === "full"` новое число вне `bundle ∪ cleanOldText` → `{ ok: false }`; число из бандла или чистого абзаца → `{ ok: true }`;
     - при `hasGroundednessIssues === true` и `contextKind !== "full"` → не падает.
   - **Диалоговый retry `assistant + user`:** после ошибки гварда на попытке 2 уходят `assistant` (прошлый текст) + `user` (причина отказа); при сетевом `throw` на следующей попытке `lastAssistantText` сбрасывается и уходят чистые `baseMessages`.
2. **Проверка `pipeline` (`src/features/pipeline/__tests__/`):**
   - После `regeneration.status === "done"` вызывается второй `runValidation` с `targetKind: "regenerated"` и `generatedPostId: null`, без `onEvent` Round 1; сбой второго вызова не роняет прогон; при `regeneration.status === "skipped"` или `"failed"` второй проход не вызывается.
3. **Проверка UI/нормализации (`src/features/pipeline-run/__tests__/`):**
   - `normalizeRegeneration` корректно читает `fixes` (и безопасно возвращает `null` для старых записей без поля).
