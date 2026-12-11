---
**Дата:** 10.12.2026
**Теги:** #generation #cleaner #refactoring #plan
**Ветка:** `PipelineRefactoring`
**Источник решений:** `docs/System/Pipeline/PipelineImprovementPlan.md` (п. 1, вариант «cleaner только по секции 01 + eval»), `docs/System/Generation/data/CleanedPromptsData.md`

---

# CleanerRefactoringPlan — рефакторинг cleaner (G2): только бандл + EvalKit, статика чистится один раз

> **Статус:** выполняется частями: статика (§6) и микропромпт cleaner (§7) — **сделаны** (10.12.2026, файл + БД, сверка пройдена). Код G2 и проброс eval (§§4–5) — **сделаны** (10.12.2026, следующим агентом): cleaner получает только тело секции 01 + смысловую часть EvalKit (метрики + reasoning, без модели/cost/reportPath/error/promptVersion — см. Н2), `CLEANER_MAX_TOKENS=25000`, `percent` floor по 01, fail-fast без eval в pipeline/generation/cleaner; тесты §9 зелёные. Предыдущий план шага G2 (`CleanerAgentPlan.md`, перенесён в эту же папку) реализован частично; его разделы про diff-формат сохранены как история. Актуальное поведение до рефакторинга — `../../feature/GenerationFeature.md` §4.4.

## Требования к исполнению

1. **Файлы для изучения — в начале.** Перед задачами перечислить ключевые файлы, которые исполнителю нужно прочитать, чтобы понять место работы (новый вход/выход G2 и трек чистки статики). См. раздел 1.
2. **Тесты — в конце и минимальные.** Только точечная проверка ключевых мест (извлечение секции 01, пересборка промпта, guard по 01, проброс eval, fail-fast без eval). См. раздел 9.
3. **В задачах — подробный flow, а не готовый код.** Описывать поток данных словами и точки встройки со ссылками на существующие функции/типы/конфиги. Больших фрагментов кода в плане нет и не должно быть.
4. **Документацию в план не включаем.** Обновление feature-доков и карт — отдельной задачей после реализации (требование заказчика).
5. **Типизация — в `types`, константы/конфиг — отдельно от логики (FSD, как принято в проекте).**
6. **Комментарии — только важные и неочевидные.** Не комментировать очевидные действия.
7. **Неопределённости помечены явно** (раздел 10), а не выдаются за факт.

---

## 1. Контекст: файлы, которые исполнитель обязан изучить

### 1.1. Шаг G2 (cleaner) — точка работы

| Файл | Что искать и почему это важно |
|---|---|
| `src/features/generation/Generation/steps/cleaner/index.ts` (`cleanPrompt`) | Текущий цикл: `loadPromptDraft` + `loadCleanerPrompt` → `buildCleanerMessages` → `parseDiffBlocks` → `applyDiffBlocks` → `checkGuard`, ретраи через `RETRY_DEFAULTS.validateAttempts`. Сюда встраивается новый вход (только 01 + EvalKit) и fail-fast без eval. |
| `src/features/generation/Generation/steps/cleaner/input.ts` | `loadPromptDraft(generatedPostId)` читает `GeneratedPost.promptDraft` из БД; `loadCleanerPrompt()` читает микропромпт `Generation_Cleaner_Prompt` + версию. Здесь появится извлечение секции 01 из `promptDraft` и сборка входного текста cleaner. |
| `src/features/generation/Generation/steps/cleaner/prompt.ts` (`buildCleanerMessages`) | Сборка сообщений (system = микропромпт, user = инструкция + assembled). Здесь инструкции вокруг бандла заменяются блоком EvalKit и текстом только секции 01. |
| `src/features/generation/Generation/steps/cleaner/diff.ts` (`parseDiffBlocks`) | Парсер Aider SEARCH/REPLACE. Формат выхода не меняется — переиспользуем как есть. |
| `src/features/generation/Generation/steps/cleaner/applicator.ts` (`applyDiffBlocks`) | Exact-match + whitespace-flexible regex. Не меняется: теперь применяется только к тексту секции 01. |
| `src/features/generation/Generation/steps/cleaner/guard.ts` (`checkGuard`) | Guard длина ≤30% / цифры ≤12% + спец-случай «все блоки отклонены». Здесь меняется только то, что входом становится секция 01, а не весь промпт; процент потери округляется вниз до целого. |
| `src/features/generation/Generation/steps/cleaner/types.ts` | `DiffBlock`, `ApplyResult`, `GuardResult`, `CleanerResult{ text, ok, blocks?, percent?, version?, maxTokens? }`, `CleanerDeps`, `CleanerMessageInput`. Сюда — новый тип входного контекста eval и поля входа cleaner. |
| `src/features/generation/Generation/config/generation.config.ts` | `CLEANER_PROMPT_FILE`, `CLEANER_MAX_TOKENS = 45000`, `cleanerLossRatio`, `STEP_TIMEOUTS.cleaner` (10 мин), `CLEANER_MAX_LEN_DROP = 0.3`, `CLEANER_MAX_DIGIT_DROP = 0.12`. Здесь снижаем maxTokens до 25000 и округляем `percent` вниз. Модельный кейс cleaner не трогаем (GLM→Qwen в `src/config/model-registry.ts`, кейс `cleaner`). |
| `src/features/generation/Generation/index.ts` (`runGeneration`) | Оркестратор G1..G7: G1 `assembleStep` → `createGeneratedPost(promptDraft)` → G2 `cleanPrompt` в `withStepDeadline("cleaner", ...)` → `persistPrompts(prompt, status="cleaned")` только при `ok` → событие `cleaned` → G3 берёт `flow.cleanPrompt`. Сюда добавляется приём EvalKit-контекста и fail-fast, если его нет. |
| `src/features/generation/Generation/types/generation-flow.types.ts` | `RunGenerationInput`, `GenerationDeps`, `FlowState`. Здесь расширяются вход runGeneration и DI-контракт `cleanPrompt` под новый вход. |

### 1.2. Сборка промпта (G1) и секция 01

| Файл | Что искать и почему это важно |
|---|---|
| `src/features/generation/Generation/steps/assemble/index.ts` (`assembleStep`) | Точка входа G1: `loadPromptFiles()` → `buildSections()` → `assemblePrompt()`. Порядок шагов не меняется. |
| `src/features/generation/BodyGeneration/lib/prompt-files.ts` (`loadPromptFiles`) | Единственный источник статики в рантайме — БД `PromptGenerationsFiles` (`name → text`). Редактирование `.md` без пересида эффекта не даёт — важно для трека чистки (раздел 6). |
| `src/features/generation/BodyGeneration/prompt/assemble.ts` (`buildSections`, `assemblePrompt`, `renderSection`) | Секции 00–09, рендер `<section id=".." source="..">`, склейка через `\n\n`. Каноничный вид секции 01: извлечение и пересборка воспроизводят тот же формат дословно. |
| `src/features/generation/BodyGeneration/prompt/base/sections.ts` | Кодовые секции: `roleSection` (00), `bundleSection` (01), `fewShotSection` (08, заглушка), `outputSection` (09), `staticSection`. Трек чистки правит 00/08/09 здесь (6.4), секцию 01 не трогает. |
| `src/features/generation/BodyGeneration/config/generation.config.ts` | `SECTION_ORDER`, `SECTION_SOURCES` (02–07 → 16 имён в БД), `SECTION_HEADERS`. Карта статики. |
| `src/features/generation/BodyGeneration/types/generation.types.ts` | `GenerationInput`, `PromptSection`, `AssembledPrompt`; `bundle.context` — готовый текст бандла retrieval без обёрток 00/08/09. |

### 1.3. Retrieval, бандл и EvalKit

| Файл | Что искать и почему это важно |
|---|---|
| `src/features/retrieval/steps/assemble/assemble.ts` (`assembleBundle`, `renderUnit`) | Как строится `bundle.context`: роли anchor/donor/best/swipe/fact/audience, заголовки `## Якорь (тема)`, `## Фактура-донор [ID]`, `## Эталон стиля (few-shot, копировать можно)`, `## Морф-шаблон …`, `## Факты (number-guard)`, `## Язык аудитории`; бюджет 50k токенов, атомарный отброс блоков. Cleaner видит ровно этот текст внутри секции 01. |
| `src/features/retrieval/steps/assemble/assemble.config.ts` | Заголовки ролей. Метка «копировать можно» в `best` — кандидат на правку в треке чистки (6.4, п. 9 общего плана, см. Н3). |
| `src/features/retrieval/eval/index.ts` (`evalRetrieve`) | Гейт `EVAL_KIT_ENABLED`/`force` → tracker → `judgeBundle` → `FinalReport` → запись `EvalRun` + файл-отчёт → `EvalResult`. При сбое judge возвращает `{ok:false, metrics:null, reasoning:null, error}` и **не бросает** — fail-fast без eval делается в pipeline/generation, не внутри eval. |
| `src/features/retrieval/eval/types.ts` | `JudgeScores{coherence, coverage, legibility, noise}` 0–3 («3 = лучше», noise 3 = чище), `JudgeAnswer` + `reasoning` по шкалам, `EvalMetrics` (+composite), `EvalResult{ok, metrics, reasoning, judgeModel, error, reportPath, cost}`. В cleaner уходит **только** `metrics` + `reasoning` (см. Н2). |
| `src/features/retrieval/eval/judge.ts`, `src/features/retrieval/eval/config.ts` | Judge-промпт и `JUDGE_PROMPT_VERSION` (пишется в `EvalRun`). Происхождение reasoning; менять не требуется. |

### 1.4. Пайплайн и проброс eval → generation

| Файл | Что искать и почему это важно |
|---|---|
| `src/features/pipeline/index.ts` (`runPipeline`) | Порядок: pickAnchor → createRun → retrieve → saveBundle → `evalRetrieve(force:true)` → событие eval → `runGeneration(...)`. Сейчас в generation пробрасываются только `{chat, onEvent, recordCost}` — результата eval нет. Здесь проверка eval и проброс контекста в `runGeneration`. Порядок не меняется. |
| `src/features/pipeline/types.ts` (`PipelineDeps`) | DI-контракты, подменяемые `eval` и `runGeneration`. При смене сигнатуры `runGeneration` проверить совместимость (`pipeline.test.ts` стабит `runGeneration`). |
| `src/features/pipeline/events.ts` | `CleanedEvent{type:"cleaned", ok, percent, version, maxTokens, blocks}`. Контракт UI не меняем; `percent` теперь доля потери только по секции 01, округлённая вниз до целого процента. |
| `src/features/pipeline-run/ui/blocks/CleanedBlock.tsx`, `src/features/pipeline-run/model/types.ts`, `src/features/pipeline-run/config` (`formatPercent`) | Потребители `percent`/`blocks` (бейдж «потеря %», DiffView). Меняется только семантика percent (по 01); структура не меняется. |

### 1.5. БД, сид и трек чистки статики

| Файл | Что искать и почему это важно |
|---|---|
| `prisma/schema.prisma` (модели `PromptGenerationsFiles`, `GeneratedPost`, `PromptFileUsage`, `EvalRun`) | `PromptGenerationsFiles{name @unique, text, fileVersion, order}`; `GeneratedPost{promptDraft, prompt, status}`; `PromptFileUsage{name, version}`. Схему не меняем. |
| `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` | Единственная доставка статики в БД: `FILES[{name, path}]` (20 строк), upsert по `name`, `order=i+1`; **версию не бампит**. Здесь — бамп `fileVersion` изменённых файлов и режим «только перечисленные имена» (6.3). |
| `src/features/generation/BodyGeneration/scripts/clean-prompt-files.ts` | Механическая чистка `.md` (DOCX-эскейпы, пустые строки), по умолчанию 3 файла. Не путать с cleaner-шагом. |
| `src/features/generation/lib/prompt-file-usage.ts` (`configuredPromptFileNames`, `collectUsedPromptFiles`) | «Использованные» имена (SECTION_SOURCES + title) и версии в `PromptFileUsage`. После бампа версии старых прогонов остаются аудируемы. |
| `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md` | Источник микропромпта cleaner. **Расходится с БД** (в БД v2 есть защита секции 01, в файле нет) — сначала синхронизировать как базу правки (раздел 7). |
| `docs/System/Generation/data/CleanedPromptsData.md` | Диффы G1→G2 по CASE_0042 / CASE_0053 / KNOW-0006 (209/184/247 строк) + состав входа cleaner. Карта повторяющихся правок статики. Полные тексты — `docs/System/Generation/runs/generation-path-3.md` (секции 01 на строках 1169/6364/12743…). |
| `docs/System/Pipeline/PipelineImprovementPlan.md` | Общий план: п. 1 (cleaner), п. 9 (few-shot конфликт). Этот план — п. 1 в варианте заказчика + п. 9 в треке чистки. |
| `docs/System/Shared/Refactoring/RetryDefaultsRefactoring.md` (§§5–6) | Почему eval-контекст был **осознанно удалён** (`2ea1160`): проброс удалён, порядок строгий `bundle → eval → G1 → G2`. Новый дизайн возвращает проброс намеренно — прочитать, чтобы не вернуть параллельную схему. |
| Коммит `618ba16` (git history) | Старый проброс eval в cleaner (метрики+reasoning). Референс формата блока, не копировать вслепую: тогда чистился весь промпт, теперь только 01. |

---

## 2. Утверждённые решения (не пересматривать без заказчика)

1. **Новый вход cleaner — ровно три компонента:** текст бандла (секция 01), смысловая часть ответа EvalKit по этому бандлу (`metrics` + `reasoning`), микропромпт `Generation_Cleaner_Prompt`. Больше cleaner ничего не получает: ни секций 00/02–09, ни сырого `bundle.context` в обход сборки.
2. **Cleaner правит только бандл.** Статика cleaner больше не видит и не может испортить. Удаления в статике делаются один раз руками в `.md` → пересид в БД (раздел 6).
3. **EvalKit передаётся только смысловая часть.** `metrics` (coherence/coverage/legibility/noise/composite) + `reasoning` судьи по шкалам — как есть. Служебные поля ответа eval (judgeModel, cost, reportPath, error) и версия промпта eval cleaner-у не передаются: они не про чистку бандла (уточнение заказчика, 10.12.2026; см. Н2).
4. **Нет EvalKit → падаем явно.** `ok=false` / `metrics=null` / `reasoning=null` / eval пропущен → generation не стартует, cleaner не вызывается «вхолостую». Тихого fallback «cleaner без eval» нет. (Обоснование: падение eval = упали ключи/модели.)
5. **Паттерн diff сохраняется.** Cleaner возвращает только SEARCH/REPLACE (или `NO_CHANGES`); применяют `diff.ts` + `applicator.ts`; промпт целиком не переписывается.
6. **Что чистим в бандле по EvalKit:** мусор, дубли и near-dup (между чанками и внутри), чужую рекламу конкурентов в эталонах, лишние отступы/разметку, off-topic блоки по reasoning. Факты, цифры, имена, даты, цитаты, ссылки не теряем (микропромпт + guard).
7. **Якорь внутри бандла чистится мягче всех:** только дословные дубли абзацев/предложений; переформулировки и удаления уникальной фактуры якоря запрещены микропромптом. Факт структуры 01: `Якорь (тема): …` + `Тема: …` + `Фактура-бандл …` + `bundle.context`, где `bundle.context` снова начинается с `## Якорь (тема)` + текст якоря — якорь продублирован уже сборкой; дословный дубль второго вхождения — кандидат на разрешённую мягкую чистку (Н4).
8. **Guard локализован на секцию 01:** потеря длины >30% или цифр >12% относительно исходной 01 → fail попытки + повтор diff с ошибкой и прошлым diff. `percent` в результате/UI — округление **вниз до целого** процента.
9. **`CLEANER_MAX_TOKENS`: 45000 → 25000.** Кейс модели `cleaner` (GLM→Qwen) и дедлайн 10 мин не меняются.
10. **Порядок пайплайна не меняется:** `pick → retrieve → saveBundle → eval(force) → G1 → G2 → G3 → judge → title`. Меняется только вход/выход G2.
11. **Статика чистится по всему, что раньше летело в cleaner, кроме бандла:** 16 файлов 02–07 + кодовые 00/08/09. Заголовки не удаляем. Удаляем **только дубли** (по диффам + поиск новых; новые — только после утверждения заказчика). Раздел 6.
12. **Цена `cleaned` и событие `cleaned` сохраняются**; семантика `percent` — по секции 01.
13. **Валидацию прогонами в план не включаем** (C3): исполнитель — unit-тесты (раздел 9). Критерии по composite/noise задаёт заказчик отдельно.

---

## 3. Текущий flow (факты из кода, до рефакторинга)

1. `runPipeline`: `retrieveBundle` → `saveBundle` → `evalRetrieve(bundle, trace, {}, {force:true, pipelineRunId})` → статус `evaluated` → `runGeneration({…, bundle, trace}, {chat, onEvent, recordCost})`. Результат eval в generation **не передаётся**.
2. G1: `loadPromptFiles()` → `buildSections()` (00 роль, 01 бандл, 02–07 статика, 08 заглушка, 09 output) → `assemblePrompt()` → `GeneratedPost{promptDraft, status=assembled}`.
3. G2 (`cleanPrompt`): `promptDraft` **целиком** + микропромпт из БД. Сообщения: system=микропромпт, user=инструкция + весь assembled 00–09. Модель (case `cleaner`, 45000 ток., дедлайн 10 мин) → только SEARCH/REPLACE → `parseDiffBlocks` → `applyDiffBlocks` → `checkGuard` по **всему** промпту (длина ≤30%, цифры ≤12%), повторы с ошибкой+прошлым diff. Итог ок → `{text, blocks, percent по всему, version, maxTokens}`; исчерпание → `{assembled, ok:false}`; оркестратор пишет `prompt` только при ok, G3 берёт `cleanPrompt`, цена пишется один раз, событие `cleaned`.
4. G3–G7 без изменений.

Проблемы: cleaner каждый прогон перечитывает ~148 747 симв. статики 02–07 (~37k токенов) — одноразовая работа оплачивается каждый раз; микропромпт файла разрешает править 00–09, версия БД запрещает 01 (DRIFT); eval уже посчитан до генерации, но не используется там, где нужен — в чистке бандла.

---

## 4. Целевой flow (после рефакторинга)

### 4.1. Сквозной поток

1. `runPipeline`: retrieve → saveBundle → **eval (как сейчас, force)** → `EvalResult`. **Новая проверка:** eval отсутствует или `ok=false` (`metrics`/`reasoning` null) → прогон **падает явно** (ошибка с причиной eval, run=failed существующим механизмом; generation не стартует, цена eval уже записана). Успешный eval → полный результат уходит в `runGeneration` дополнительным полем входа рядом с `bundle`.
2. G1 без изменений: сборка 00–09 → `promptDraft` (статика уже вычищена разделом 6 — cleaner её не видит).
3. G2 (новый контракт):
   - **Вход:** `generatedPostId` + EvalKit-контекст из шага 1 + микропромпт cleaner из БД.
   - **Извлечение:** из `promptDraft` кодом извлекается тело секции 01 дословно (теги `<section id="01" source="bundle">…</section>` из `renderSection`). Секция не найдена/пуста → явная ошибка шага, не no-op.
   - **Сообщения:** system = новый микропромпт (раздел 7); user = инструкция + **EvalKit-контекст (метрики + reasoning)** + **только тело секции 01**. Других частей промпта во входе нет.
   - **Модель:** case `cleaner` (GLM→Qwen), `maxTokens=25000`, дедлайн 10 мин. Вызов — через существующий tracked-обёртку (цена `cleaned`).
   - **Diff-контур:** `parseDiffBlocks` → `applyDiffBlocks(только тело 01)` → `checkGuard(исходная_01, очищенная_01)` (длина ≤30%, цифры ≤12%, процент floor). Повтор при провале — с ошибкой и прошлым diff, попыток как сейчас. `NO_CHANGES`/ноль применённых блоков при той же длине = успех без правок.
   - **Итог:** `{text: очищенный_промпт_целиком, ok, blocks, percent(по 01, floor), version, maxTokens}`; все попытки провалены → `{assembled, ok:false}` (откат как сейчас).
4. G3–G7 без изменений (вход G3 — `flow.cleanPrompt`).

### 4.2. Пересборка промпта после G2 (критично)

- Очищенное тело 01 вставляется **в исходный `promptDraft` на место старой секции 01**; остальное — байт-в-байт как было. Не пересобирать из `buildSections` (иначе разойдёмся со статикой G1 и потеряем аудит «что ушло в G3»).
- Реализация на выбор исполнителя: сплайс по позициям извлечённой секции либо повторный рендер секции той же функцией, что в `prompt/assemble.ts`, с подменой одного блока. Инвариант: вне 01 — без изменений.
- `promptDraft` в БД не переписывается (аудит G1); очищенный пишется в `GeneratedPost.prompt` при `ok`. `PromptFileUsage` не меняется.

### 4.3. Контракты (типы)

- EvalKit-контекст cleaner: тип `EvalContext { metrics: EvalMetrics; reasoning }` в `steps/cleaner/types.ts` (переиспользует `EvalMetrics`/`JudgeScores` из `src/features/retrieval/eval/types.ts`); тонкий маппер `EvalResult → EvalContext` — `toEvalContext` в `src/features/pipeline/types.ts` (берёт только `metrics`+`reasoning`, при `ok=false`/null возвращает `null` → fail-fast в pipeline).
- `CleanerDeps`/`CleanerMessageInput`: вход `assembled` заменяется на тело 01 + eval-контекст (promptDraft остаётся источником извлечения). DI-стабы тестов без БД/сети сохраняются по духу.
- `RunGenerationInput` + `GenerationDeps.cleanPrompt`: проброс EvalKit-контекста `pipeline → runGeneration → cleanPrompt`; стабы в тестах (`costs.test.ts`, `pipeline.test.ts`) актуализируются в рамках раздела 9.
- `CleanerResult` форма та же; `percent` — только 01, floor (отметить комментарием в типе).

### 4.4. Fail-fast без EvalKit

- Первичная проверка — в `runPipeline` сразу после eval (4.1.1). Страховка — в `runGeneration`/`cleanPrompt`: контекст отсутствует/неуспешен → явный throw до первого LLM-вызова (в т.ч. DI/CLI-вызовы без pipeline падают громко, а не чистят «вслепую»).

---

## 5. Модульные изменения (точки встройки, без кода)

1. **`steps/cleaner/input.ts`** — `loadPromptDraft` остаётся; рядом чистая тестируемая функция извлечения тела 01 (строка → тело или ошибка). Микропромпт — без изменений.
2. **`steps/cleaner/prompt.ts`** — `buildCleanerMessages(tело_01, evalContext, …)`: user = инструкция + блок «Заключение EvalKit по бандлу» + блок бандла. Ретрай-ветка (ошибка guard + прошлый diff) по смыслу сохраняется.
3. **`steps/cleaner/index.ts`** — структура цикла та же; вход = (promptDraft → тело 01) + eval; applicator/guard только по 01; при успехе — пересборка (4.2); fail-fast до первого вызова.
4. **`steps/cleaner/guard.ts`** — логика та же, вход — пара текстов 01; пороги 0.3/0.12 без изменений.
5. **`steps/cleaner/types.ts`** — поля входа по 4.3; `BuildCleanerMessages` синхронно.
6. **`Generation/config/generation.config.ts`** — `CLEANER_MAX_TOKENS = 25000`; `cleanerLossRatio` — floor до целого процента (решить форму так, чтобы UI `formatPercent` не двоил округление; зафиксировать тестом).
7. **`Generation/index.ts`** — принять EvalKit-контекст, передать в `doClean`; отсутствует/неуспешен → throw до G2. Событие `cleaned`, цены, статусы — контракты прежние.
8. **`Generation/types/generation-flow.types.ts`** — расширить `RunGenerationInput` и сигнатуру `GenerationDeps.cleanPrompt`; `FlowState` при необходимости.
9. **`pipeline/index.ts`** — при успехе eval пробросить результат в `runGeneration`; при отсутствии/`ok=false` — generation не вызывать, пробросить ошибку (существующий catch переведёт run в failed). Локальный тип `Evaluation` привести к ближайшему полному виду либо маппить явно рядом.
10. **`pipeline/events.ts` / UI `CleanedBlock`** — контракт события тот же; `percent` по 01. Подпись «потеря %» при желании уточнить до «потеря по бандлу»; структуру не менять.
11. **`diff.ts` / `applicator.ts`** — без изменений (переиспользование 1:1).

---

## 6. Трек чистки статики (16 файлов + кодовые секции) ✅ СДЕЛАНО (10.12.2026: 9 файлов `.md` + кодовые 00/08/09 и метка эталона правлены; точечный пересид в БД с бампом до v2; сверка БД↔файлы пройдена)

Цель: cleaner больше никогда не нужен для статики — она приходит в G1 уже чистой. Бандл (01) и retrieval-данные не трогаем.

### 6.1. Состав

Секции 02–07 из `SECTION_SOURCES`, 16 файлов:

| Секция | Имена в БД | Файлы в репозитории |
|---|---|---|
| 02 | `GUARDRAILS`, `PRODUCT_FACTS`, `LESSONS`, `humanizer`, `anti_markers` | `docs/Facts:Case:Best/GUARDRAILS.md`; `docs/Info_ForGeneration/PRODUCT_FACTS.md`, `LESSONS.md`, `Skills/SKILL.md`, `Markers/anti_markers.md` |
| 03 | `VOICE`, `VOICE_FINGERPRINT` | `docs/Facts:Case:Best/VOICE.md`; `docs/Info_ForGeneration/VOICE_FINGERPRINT.md` |
| 04 | `PILLARS`, `STYLE_TRANSLATION` | `docs/Facts:Case:Best/PILLARS.md`; `docs/Info_ForGeneration/STYLE_TRANSLATION.md` |
| 05 | `STANDARD`, `CONTENT_LEVELS`, `TOPICS` | `docs/Facts:Case:Best/STANDARD.md`; `docs/Info_ForGeneration/CONTENT_LEVELS.md`; `docs/Facts:Case:Best/TOPICS.md` |
| 06 | `copy-writing` | `docs/Info_ForGeneration/Skills/copy-writing-principles.md` |
| 07 | `biomarkers`, `emotional_markers`, `fear_markers` | `docs/Info_ForGeneration/Markers/*.md` |

Кодовые секции (6.4): 00/08/09 в `BodyGeneration/prompt/base/sections.ts`; метка эталона в `retrieval/steps/assemble/assemble.config.ts`. НЕ входит: `title-examples`, `title-skill`, `Generation_Judge_Rules` и корпус чанкинга (кроме 5 перечисленных файлов по месту).

### 6.2. Правила чистки

- Удаляем **только дубли** (дословные повторы и одно правило разными словами). Каждому правилу — одно каноническое место; приоритет при конфликте: `GUARDRAILS` > `VOICE` > `STANDARD` > `LESSONS`, далее по владельцу смысла. Заголовки разделов сохраняем.
- Опора: повторяющиеся диффы из `CleanedPromptsData.md` (GUARDRAILS §2/§5/§6, VOICE §11, STANDARD §9, TODO в PRODUCT_FACTS и др.) + собственный поиск новых дублей по 16 файлам. **Новые кандидаты вне диффов не удаляем без утверждения заказчика** — список «предлагаю удалить как дубль: …» и ок по каждому.
- LLM-диффы **не применяем буквально**: варианты расходятся (сжатия CASE_0053 против полных удалений CASE_0042/KNOW-0006), а KNOW-0006 снёс «Чего НЕ обещаем» в PRODUCT_FACTS — это потеря фактов. Решение по каждому блоку семантическое; при сомнении — оставить и вынести на утверждение.
- Спорное (требуется «ок» заказчика, см. Н1): `TODO(Роман): подтвердить…` в PRODUCT_FACTS — рекомендовано удалить (мета-заметки не инструкции; запрет выдумывать цены остаётся в GUARDRAILS); `LESSONS L2 «у каждого поста заголовок»` — удалить (заголовок делает G6, правило противоречит); `VOICE §11 SYSTEM-PROMPT` — удалить целиком как дубль роли+гардов (3/3 прогона). Без утверждения эти блоки остаются.

### 6.3. Источник истины и доставка в БД

1. Правим `.md` в репозитории по месту (включая 5 файлов в `docs/Facts:Case:Best/` — сырьё будущей пере-нарезки, чистый текст ей на пользу).
2. До пересида — бэкап текущих текстов БД (`PromptGenerationsFiles` целиком) вне репозитория/git-артефакта.
3. Только изменённые имена: режим «пересидить перечисленные» в `seed-prompt-files.ts` (CLI-аргумент или явный список — выбор исполнителя; не пересиживать всё молча) с **бампом `fileVersion` (+1)** у изменённых, `order` сохранить. Неизменённые не трогаем.
4. Сверка: текст БД === тексту файла по каждому изменённому имени; версии выросли ровно у изменённых. Несовпадение → стоп.
5. `Generation_Cleaner_Prompt` — только в составе раздела 7, не здесь.

### 6.4. Кодовые секции 00/08/09 (+ метка эталона)

- 00 (`roleSection`): задача сейчас «по типу/пиллару и бандлу фактуры», якорь не назначен главным. Текст роли: «раскрыть якорь из секции 01; бандл — поддержка, тему оттуда не брать» (только текст роли, без нормализации якоря в `bundleSection`).
- 08 (`fewShotSection`): заглушку «(few-shot примеры не заданы)» убрать из выдачи (пустой body), наполнение из best — отдельный шаг. Выбор зафиксировать комментарием.
- 09 (`outputSection`): смысл оставить; сокращать только дословные дубли с ролью.
- Метка `best` («копировать можно»): переформулировать в «копировать стиль и структуру, не содержание» (п. 9 общего плана). Это строка бандла — правит код сборки, не G2.

---

## 7. Переписывание микропромпта `Generation_Cleaner_Prompt` ✅ СДЕЛАНО (10.12.2026: файл `Generation_Cleaner_Prompt.md` переписан под целевой контракт — только тело секции 01 + полный EvalKit; пересид в БД с бампом до v4, текст БД === файлу; near-dup суммируется/срезается, ссылки и рекламный мусор вычищаются внутри блоков без сноса эталонов целиком; код G2 не тронут и ещё шлёт весь assembled — это §§4–5 ниже, другой агент)

- База — **текст из БД (v2)**, не файл (файл отстаёт: нет защиты 01 в актуальном виде). Сначала синхронизировать файл с БД как есть, затем править файл. ✅ синхронизация выполнена при переписывании (базой был текст БД v2).
- Новая редакция — только под новую архитектуру: вход = бандл (01) + EvalKit; задача = чистка бандла по заключению; выход = только SEARCH/REPLACE или `NO_CHANGES`.
- Обязательные элементы: (а) карта eval→права: noise низкий → дубли/near-dup/мусор резать смелее, включая абзацы/блоки с заголовками `[ID]`; coverage высокая → уникальную фактуру не резать; coherence низкая → off-topic прочь; legibility низкая → роли и заголовки-разделители не сливать; (б) якорь — мягкий режим (решение 7); (в) инвариант фактов: числа/имена/даты/цитаты/ссылки ровно по разу, без потерь; реклама конкурентов в эталонах — мусор по eval; (г) суммарные правки в пределах guard 30%/12% (предупредить модель: guard отрежет попытку); (д) запрет выходить за бандл.
- Убрать всё про «секции 00..09», «защиту 01», «порядок секций».
- Доставка: файл → пересид одного имени с бампом версии (механика 6.3, отдельно от статики тела).

---

## 8. Порядок выполнения работ

1. Изучить раздел 1; зафиксировать спорные точки Н1–Н3 (раздел 10) и получить решения заказчика **до** правок статики и микропромпта.
2. Трек статики (6.1–6.3): правки `.md` по 16 файлам + кодовые 00/08/09 и метка эталона (6.4); бэкап БД; точечный пересид с бампом; сверка БД↔файлы. Новые дубли вне диффов — только после утверждения (6.2). ✅ СДЕЛАНО (10.12.2026).
3. Микропромпт cleaner: синхронизация файл↔БД, новая редакция (раздел 7), пересид с бампом. ✅ СДЕЛАНО (10.12.2026).
4. Код G2: типы/контекст eval (4.3), извлечение 01, сообщения, guard-округление, `CLEANER_MAX_TOKENS=25000`, пересборка (4.2), fail-fast (4.4).
5. Проброс pipeline→generation (5.9) и сигнатуры DI; актуализация стабов тестов только где ломается контракт.
6. Тесты раздела 9; `npm run typecheck` и `npm run lint` по затронутым файлам.

Документационные правки в план не входят — отдельной задачей после реализации.

---

## 9. Тестирование (минимум, в конце)

Стиль как существующий: `node:test` + `node:assert/strict`, DI-стабы без сети/БД. `Generation/__tests__/cleaner.test.ts` обновить под новый вход (не переписывать целиком); дистрибутив тестов — существующие файлы, новые только при необходимости группировки.

1. **Извлечение 01:** из assembled с 00/01/02… извлекается ровно тело 01; нет 01 → ошибка; кейс с `</section>`-подобным текстом внутри данных бандла — поведение детерминировано.
2. **Пересборка:** после правок только по 01 секции вне 01 байт-в-байт как в `promptDraft`; SEARCH-блок вне 01 не применяется в статику (не находится в теле 01 / rejected) — зафиксировать ожидаемое поведение.
3. **Guard по 01:** длина >30% → fail+повтор; цифры >12% → fail; малые правки → ok; `percent` floor (29.9% → 29%).
4. **Fail-fast без EvalKit:** нет контекста или `metrics/reasoning=null` → throw до вызова chat (chat-стаб не вызван); `runGeneration` без контекста не доходит до G2.
5. **Проброс pipeline:** успешный eval → `runGeneration` получает контекст (стаб в `pipeline.test.ts`); `ok=false` → generation не вызвана, run failed.
6. **Не ломаем прежнее:** откат при исчерпании попыток, `NO_CHANGES`, ретрай после guard-fail — на входе «только 01».

---

## 10. Неопределённости и решения заказчика до старта

- **Н1 (статика, спорное):** TODO(Роман) в PRODUCT_FACTS, LESSONS L2, VOICE §11 — рекомендовано удалить (6.2); без явного «ок» не трогать, остальные дубли по диффам правим.
- **Н2 (форма EvalKit в cleaner):** ЗАКРЫТА заказчиком (10.12.2026) — в cleaner уходит **только смысловая часть** ответа eval: `metrics` (coherence/coverage/legibility/noise/composite) + `reasoning` по 4 шкалам. Модель судьи, cost, reportPath, error и версия промпта eval не передаются — это служебные данные, не про чистку бандла. Реализовано в §§4–5: `EvalContext` в `steps/cleaner/types.ts`, маппер `toEvalContext` в `src/features/pipeline/types.ts`; микропромпт v4 поправлен под этот состав (файл; пересид в БД — отдельной правкой, см. §7).
- **Н3 (кодовые секции):** минимум по 6.4 (роль + пустая 08 + метка эталона) — рекомендация; наполнение 08 из best — отдельный шаг.
- **Н4 (якорь-дубль в 01):** сборка дублирует якорь дважды внутри 01 (решение 7). Удаление второго дословного вхождения — мягкая чистка cleaner; сборку (`bundleSection`/`assembleBundle`) в этом плане не трогаем без отдельного решения.
