> **Статус: ЧАСТИЧНО РЕАЛИЗОВАНО (обновлено 14.12.2026).** Таблицы `ValidationRun`, `BestPassport` и `ValidationFiles` уже созданы миграциями (`20261212230000_add_validation_run`, `20261214012055_add_validation_files`) и применяются аналитиком и чекерами `groundedness` + `compliance` в Shadow. `summary`/`editorText`/`editorDiff`/`decision` пока остаются `null` до синтезатора и редактора. Источник поведения: `plan/ValidationPlan.md`; первый агент (главный аналитик): `AnalyticAgent/plan/AnalyticAgentPlan.md`.

# Схема БД этапа валидации

Одним абзацем: после сквозной генерации (G1–G7) пайплайн запускает этап валидации. Сначала **главный аналитик** описывает итоговый текст и составляет его **паспорт** (evidence, не вердикт). Дальше по тексту и паспорту работают изолированные субагенты-чекеры, каждый возвращает своё заключение; **последний агент (синтезатор)** собирает все заключения в единый отчёт валидации. Всё это хранится в **одной** таблице `ValidationRun` (1:1 с `GeneratedPost`, по образцу `EvalRun`/`DraftJudge`): исходный текст из `GeneratedPost`, паспорт аналитика по этому тексту, все метрики, заключения каждого субагента в JSON, сборка синтезатора, привязка к `PipelineRun`, даты и id. Вторая таблица `BestPassport` хранит паспорта аналитика от 64 эталонных чанков BEST — основу профилей по пилларам для калибровки. Новых enum для вердикта и пиллара не вводим: переиспользуем существующие `Verdict` (`pass`/`warn`/`fail`) и `PostType` (`human`/`proof`/`method`/`trust`) — точно как в `PipelineRun.type` и `GeneratedPost.type`.

## 1. Привязка к существующей системе

```text
                    PipelineRun (1) ──< RetrievalBundle (1)      [есть]
                    PipelineRun (1) ──< EvalRun (1)              [есть]
                    PipelineRun (1) ──< GeneratedPost (1)        [есть]
                                        GeneratedPost (1) ──< DraftJudge (1)     [есть]
                                        GeneratedPost (1) ──< ValidationRun (1)  [НОВОЕ]
Chunk (type=best) (1) ──< BestPassport (1)                                       [НОВОЕ]
```

- `PipelineRun` — корень прогона (`id`, `type: PostType`, `costs Json?`). `ValidationRun` ссылается на него по `pipelineRunId`.
- `GeneratedPost` — артефакт сквозной генерации G1–G7 (`title`, `body`, `model`, статус `done`). Это основной проверяемый текст; `ValidationRun` ссылается на него по `generatedPostId`, а исходный текст копирует в `inputText` снапшотом (см. §2) — чтобы отчёт был самодостаточен даже если пост позже поправят.
- `Chunk` с `type = best` — эталонные посты (на диске 64; `pillar Json?` несёт список пилларов, в рантайм-типах `Pillar = "PROOF" | "METHOD" | "TRUST" | "HUMAN"`, маппинг в `PostType` — `pillarToPostType`). `BestPassport` ссылается на него по `chunkId`.
- `Verdict` уже есть в `schema.prisma` (`pass` / `warn` / `fail`), используется в `Post.verdict` — валидация его переиспользует.
- Цена: цены шагов уже копятся в `PipelineRun.costs Json?` через `recordPipelineRunCost`. Шаги валидации идут по тому же правилу — новый `CostStep` (например, `"validation"`) добавляется в `src/features/pipeline/events.ts` и в allow-list `COST_STEPS` в `src/features/pipeline/lib/pipeline-run.ts`; внутри `ValidationRun` цена каждого вызова лежит в его JSON-записи (`analysis[].cost`, `checks[].cost`), итог по этапу при необходимости собирается суммой из JSON.

## 2. Таблица `ValidationRun`

Одна строка = один прогон валидации одного текста (раунд 1, раунд 2 и пунктуационный раунд живут **внутри** JSON-блоков с пометкой `round`, отдельных строк не плодим). Строка создаётся в начале валидации (с пустыми `analysis`/`checks` и стартовым `progress`), по ходу обновляется только колонка `progress` (снимок статусов/результатов подэтапов), а после сборки полного отчёта этапа дописываются `analysis`, `checks`, `verdict` и финальный `progress`. Метрик отдельными колонками здесь нет (§2.1).

Порядок полей ниже повторяет ход обработки: привязка и исходный текст → паспорт аналитика (разбор) → заключения субагентов → сборка последним агентом → решение/вердикт.

| Поле | Тип | Что это |
|---|---|---|
| `id` | `String @id @default(cuid())` | Айдишник записи по базе |
| `generatedPostId` | `String? @unique` | Привязка к `GeneratedPost` (onDelete Cascade) — откуда взят исходный текст. Null только для будущих прогонов по финальному тексту копирайтера. `@unique`: один прогон валидации на один сгенерированный пост. Уже в схеме (`prisma/schema.prisma:416`) |
| `pipelineRunId` | `String?` | Привязка к `PipelineRun` (onDelete Cascade). Денормализовано из `GeneratedPost.pipelineRunId` — удобно для выборок по прогону. Индексируется |
| `targetKind` | `String` (`"generated"` \| `"human_final"`) | Метка происхождения текста: `generated` — текст пришёл из генерации (G7, как сейчас); `human_final` — позже тот же прогон по финальному тексту копирайтера (пары «сгенерировано vs принято человеком» для самообучения, ValidationPlan §6). Строка, а не enum |
| `inputText` | `String` | **Исходный текст** — снапшот тела `GeneratedPost` в момент валидации (текст после сквозной генерации G1–G7) |
| `inputHash` | `String` | Хеш `inputText` (например, sha256). Детект повторной валидации того же текста, пропуск дублей |
| `type` | `PostType` | Пиллар прогона (`PROOF→proof` через `pillarToPostType`) |
| `analysis` | `Json` | **Паспорт главного аналитика (разбор текста + кодовые метрики)** по исходному тексту после сквозной генерации, по раундам: массив `{ round, model, cost, passport }`. Состав паспорта — `AnalyticAgent/plan/AnalyticAgentPlan.md` §4. Внутри паспорта — блок `metrics`, который считает код (§4); score там нет — их позже дают чекеры в `checks[].metrics` |
| `checks` | `Json` | **Заключения всех субагентов одним полем**, по раундам: массив `{ checkerId, round, score, issues[], metrics, model, cost, error? }`. У каждого субагента — своя метрика (`score` 0..1) и своё заключение внутри этого массива. Текущая семантика владельца: упавший после ретраев чекер роняет весь шаг валидации исключением, error-entry в `checks[]` не пишется (в отличие от исходной формулировки «упавший помечается error, остальные продолжают») |
| `summary` | `Json?` | **Сборка всех заключений последним агентом** (синтезатором) одним полем: дедуплицированные замечания с источниками, разрешённые конфликты, итоговое заключение. Редактор получает только этот единый отчёт |
| `editorText` | `String?` | Полный исправленный текст редактора (целиком, не SEARCH/REPLACE) |
| `editorDiff` | `Json?` | Diff исходного и исправленного текстов, вычисленный **кодом** (ханки) — для хранения, решения о принятии и показа на фронте |
| `decision` | `String?` (`"accepted"` \| `"rolled_back"` \| `"not_needed"`) | Что сделали с правкой редактора после второго раунда чекеров (ValidationPlan §5): `accepted` — второй раунд не хуже первого, правку оставили; `rolled_back` — стало хуже или появились новые провалы, вернули текст как после G7; `not_needed` — редактор не запускался (пост и так чистый). Null до редактора |
| `verdict` | `Verdict?` | Общий итог по тексту, считает **код** — **не среднее** и не синтезатор: смотрит каждый score чекера отдельно и его severity. Стартовые пороги: fail < 0.3 ≤ warn < 0.7 ≤ pass; high-issue у жёстких чекеров (`groundedness`/`compliance`) = сразу `fail`, даже если остальные score высокие. Уже пишется кодом после groundedness и compliance (см. хронологию в `GroundednessFeature.md` §8); `null` — пустой вход защитная проверка |
| `progress` | `Json?` | **Снимок прогресса подэтапов валидации** по мере выполнения (`analyst` → 5 чекеров): `{ [step]: { status: pending\|active\|done\|error, startedAt?, finishedAt?, error?, model?, cost?, promptVersion?, passport? (analyst), check? (чекеры) } }`. Пишется по ходу `runValidation`; после завершения остаётся финальным снимком. Фронт читает его из БД (`GET /api/validation`). Формат и миграция — `feature/ValidationStepTrackingBackend.md` §2.3 |
| `createdAt` | `DateTime @default(now())` | Дата создания записи |
| `updatedAt` | `DateTime @updatedAt` | Дата обновления (например, при дописывании второго раунда в ту же строку) |

Индексы: `@@index([type, createdAt])`, `@@index([pipelineRunId])`, `@@index([createdAt])` — как у `EvalRun`/`GeneratedPost`. Форма выше уже реализована в `prisma/schema.prisma` (§2.2 — историческая форма миграции, не блокер).

Обратные связи на существующих моделях (все необязательные, FK остаётся на `ValidationRun`):

- `GeneratedPost.validation ValidationRun?`
- `PipelineRun.validations ValidationRun[]` (связь один-ко-многим: на один прогон пайплайна может быть несколько строк валидации — `generated` после G7 и позже `human_final` по финалу копирайтера; поэтому `pipelineRunId` без `@unique`, только обычный индекс)

### 2.1. Одно поле — один блок данных

Отдельных колонок на каждую метрику и каждого чекера **нет**. Числовые метрики живут внутри JSON: кодовые метрики текста — в паспорте аналитика (`analysis[].passport.metrics`, считает код), показатели чекеров — в их заключениях (`checks[].metrics`). Все score (у каждого субагента своя метрика 0..1) — внутри `checks[]`. Скалярными колонками остаются только привязки (`generatedPostId`, `pipelineRunId`), снапшот текста (`inputText`/`inputHash`), пиллар (`type`), служебные выходы этапа (`editorText`, `decision`, `verdict`) и даты/id. Заголовок сюда не кладём: перегенерация заголовка по финальному телу — отдельная механика G6 после этапа, не поле `ValidationRun`. Расширение списка метрик или добавление субагента — правка JSON-формы, без миграций. Значения второго раунда читаются из тех же JSON-блоков (раунд хранится внутри).

### 2.2. Форма миграции (реализована)

```prisma
model ValidationRun {
  id              String   @id @default(cuid())
  generatedPostId String?  @unique
  pipelineRunId   String?
  targetKind      String   @default("generated")
  inputText       String
  inputHash       String
  type            PostType
  analysis          Json
  checks            Json
  summary           Json?
  editorText        String?
  editorDiff        Json?
  decision          String?
  verdict           Verdict?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt

  generatedPost GeneratedPost? @relation(fields: [generatedPostId], references: [id], onDelete: Cascade)
  run           PipelineRun?   @relation(fields: [pipelineRunId], references: [id], onDelete: Cascade)

  @@index([type, createdAt])
  @@index([pipelineRunId])
  @@index([createdAt])
}
```


## 3. Таблица `BestPassport`

Одна строка = паспорт аналитика одного эталонного чанка BEST (пишется тем же аналитиком батч-прогоном до калибровки — ValidationPlan §2.1 и §8.1). Из паспортов собираются **профили по пилларам** (диапазоны метрик, типичные структурные/стилистические признаки) — коридоры нормального текста, а не шаблоны для копирования. Банк из 64 постов мал и может быть смещён, поэтому профили строим только внутри пиллара, выбросы проверяем, «среднее по всему BEST» не считаем.

| Поле | Тип | Что это |
|---|---|---|
| `chunkId` | `String @id` | Привязка к `Chunk` (`type = best`), onDelete Cascade. Паспорт 1:1 с чанком — отдельного суррогатного id нет |
| `inputHash` | `String` | Хеш текста чанка в момент паспорта. Изменился текст — паспорт протух, пересчитываем |
| `passports` | `Json` | Тело паспорта (та же форма, что `ValidationRun.analysis[].passport`); массив — чтобы хранить историю версий промпта без миграций |
| `llmModel` | `String?` | Модель, составившая последний паспорт |
| `llmPromptVersion` | `String?` | Версия промпта аналитика (как конвенция `Chunk.llmPromptVersion`) |
| `llmProcessedAt` | `DateTime?` | Когда паспорт составлен |
| `createdAt` / `updatedAt` | `DateTime` | Даты |

```prisma
model BestPassport {
  chunkId          String   @id
  inputHash        String
  passports        Json
  llmModel         String?
  llmPromptVersion String?
  llmProcessedAt   DateTime?
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  chunk Chunk @relation(fields: [chunkId], references: [id], onDelete: Cascade)
}
```

На `Chunk` добавляется обратная связь `bestPassport BestPassport?`.

## 3.1. Таблица `ValidationFiles`

Одна строка = промпт одного субагента валидации (аналитик, каждый чекер, синтезатор, редактор). Точное зеркало `PromptGenerationsFiles`: `name @unique`, `text`, `fileVersion @default("1")`, `order?`, даты. Своя таблица для этапа валидации: в `PromptGenerationsFiles` (генерация) промпты валидации не кладём и оттуда не читаем; таблица создана **отдельной** миграцией `20261214012055_add_validation_files` по протоколу `docs/DB_MIGRATIONS.md`, сид — своим скриптом `seed-validation-files.ts` (upsert по `name`, при изменённом тексте `fileVersion+1`); в БД уже лежат строки `Validation_SubAgents_Base_Prompt` (v3), `Validation_Analyst_Prompt` (v4), `Validation_Groundedness_Prompt` (v3), `Validation_Compliance_Prompt` (v4), `Validation_Voice_Tone_Prompt` (v3), `Validation_AI_Tells_Prompt` (v3) и `Validation_Structure_Prompt` (v1, засижен 16.12.2026; читается рантаймом чекера structure — см. `StructureAgentPlan.md`). Рантайм берёт их как `system`-сообщения (см. план аналитика §2/§3.3). Версия строки пишется в каждый отчёт (`analysis[].promptVersion`, `checks[].promptVersion`); константы версии промпта в коде нет.

```prisma
model ValidationFiles {
  id          String   @id @default(cuid())
  name        String   @unique
  text        String
  fileVersion String   @default("1")
  order       Int?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@index([order])
}
```

## 4. Метрики считает код, не LLM

Числовые метрики в паспорте вычисляет **код** — модель считать не умеет. Переиспользуем существующий детерминированный детектор: `src/scripts/chunking/lib/markers/regex-markers.ts` — `buildMarkerRules(dicts)` компилирует правила из четырёх словарей маркеров (`docs/Info_ForGeneration/Markers/{fear,biomarkers,emotional,anti}_markers.md`, пути — в `MARKER_REFERENCES`), `detectMarkers(text, rules)` возвращает найденные метки по ключам. Счётчики — это **разные найденные метки** (distinct labels), не вхождения; детектор капает по `MAX_MARKERS_PER_KEY = 20` на ключ.

| Метрика | Источник |
|---|---|
| `textLen`, длины абзацев | код, разбивка `inputText` по пустым строкам |
| `avgSentenceWords`, `longSentenceShare` | код, разбивка на предложения |
| `antiCount`, `bioCount`, `emotionalCount`, `fearClosedCount` | число меток из `detectMarkers` по ключам (`fearClosedCount` = distinct fear-метки) |
| `dashDensity` | код, число длинных тире на 1000 символов |
| `unconfirmedNumbers` | только чекер `groundedness` (нужен бандл) — никогда аналитик |
| Дополнение реестра чисел длительностями/с суммами, пропущенными моделью (`numbers` паспорта) | кодовый добор в шаге аналитика (`numbers-augment.ts`): длительности словами и цифрами с единицами, диапазоны; цитата — предложение, дубли не добавляются |

Тот же блок `metrics` встраивается в каждый JSON-паспорт, поэтому профили по BEST и по сгенерированным постам сравнимы напрямую. Метрики паспорта — детерминированные факты о тексте (один и тот же текст даёт те же числа в обоих раундах), поэтому они — база дельты «было/стало» и коридоров профилей при калибровке; оценок (score) в паспорте нет, их дают чекеры.

## 5. Что сознательно НЕ в этой схеме

- Отдельных таблиц по чекерам и по раундам нет: раунды и чекеры — массивы JSON внутри одной строки (ValidationPlan §7: «тысячу таблиц не плодим»).
- Жёсткой уникальности сверх `@unique` на `generatedPostId` нет: повторная валидация того же поста (например, после ручной правки) создаёт строку с `targetKind = "human_final"` и `generatedPostId = null`.
- Новых enum нет: `Verdict` и `PostType` переиспользуются; `targetKind`/`decision` — строки, чтобы словари росли без миграций.
- Профили по пилларам — **производные данные**, не таблица: считаются из `BestPassport.passports` (плюс позже принятых финалов копирайтера) и кешируются там, где нужны калибровке. Если понадобится хранимый снимок профиля — добавим таблицу тогда, отдельным документом.

## 6. Порядок внедрения

1. Добавить модели `ValidationRun` + `BestPassport` и связи в `prisma/schema.prisma`; миграция `add_validation_run` — **уже применена** (ручным протоколом из `docs/DB_MIGRATIONS.md`: `prisma migrate dev`/`db push` по пулеру 6543 висят, не запускать).
2. Отдельной миграцией `add_validation_files` создана таблица `ValidationFiles` (§3.1, зеркало `PromptGenerationsFiles`); сид `seed-validation-files.ts` добавлен, промпты аналитика, base, groundedness и compliance (v1) засижены — новые строки для остальных чекеров/синтезатора/редактора добавляются тем же скриптом по мере появления их `.md`.
3. Добавить ценовой шаг `"validation"` в `CostStep` (`events.ts`) и `COST_STEPS` (`pipeline/lib/pipeline-run.ts`). *(Реализовано для аналитика и groundedness.)*
4. Подключить шаг аналитика (см. `AnalyticAgent/plan/AnalyticAgentPlan.md`): один insert `ValidationRun` на прогон пайплайна, режим Shadow (паспорт ни на что не влияет, пост уходит как после G7). *(Реализовано; groundedness добавлен тем же Shadow-шагом с вердиктом кодом.)*
5. Батч-прогон аналитика по чанкам BEST → `BestPassport`; из паспортов собрать профили по пилларам. *(Скрипт `describe-best.ts` есть; полный проход по 64 чанкам и профили — ручная операция владельца.)*
