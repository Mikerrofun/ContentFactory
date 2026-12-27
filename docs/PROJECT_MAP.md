# Карта документации проекта «Контент-завод»

Единый навигационный индекс по `/docs` (структура `System/<часть>/{feature,plan,refactoring}`).
Агент/разработчик: сначала найти часть системы ниже, затем открыть файл нужного типа.
Сначала — canonical feature, планы — история решений, `_archive/` — заменённое
(в шапке каждого файла указано, чем заменено).

Служебные авто-отчёты (`System/Retrieval/eval/report/*`, `System/Generation/runs/*`) построчно
не описаны — см. §10 «Артефакты».

Покрытие (пересчёт 27.12.2026): 215 `.md` в `docs/` (1 `PROJECT_MAP.md` + 39 автоотчётов `System/Retrieval/eval/report/*.md`, сгруппированных одной строкой в §10, + 173 индивидуальных файлов, перечисленных по точным путям в §2–§11, + 2 служебных вне карты).

## 0. Легенда типов

| Тип | Папка | Что значит |
|---|---|---|
| **Feature** | `<часть>/feature/` | Описание реализованной фичи (шаблон: Дата/Теги → Зачем → Где уже было → Реализация → UI → Поток данных → Почему так). Источник правды по поведению — код (указан в колонке «Код»). |
| **Plan** | `<часть>/plan/` | План/спека (Цель → Решения → Задачи → Валидации). Реализованный план помечен баннером; нереализованные зоны — `НЕ РЕАЛИЗОВАНО`. |
| **Refactoring** | `<часть>/refactoring/` | Пара «план рефакторинга + feature-отчёт о нём» (`*RefactoringPlan.md` + `*RefactoringFeature.md`). |
| **Контент/данные** | `Facts:Case:Best/` | Сырьё чанкинга (читается скриптами в `data/chunks/*.json` → БД). В рантайме не читается. |
| **Промпт/правила** | `Info_ForGeneration/`, часть `Facts:Case:Best/` | Тексты, сидятся в БД `PromptGenerationsFiles`; рантайм читает только БД (редактирование `.md` без пересида эффекта не даёт). |
| **Служебное** | корень `docs/` | `models.md`, `TZ/`. |
| **Артефакт** | `eval/report/`, `Generation/runs/` | Авто-/ручные снапшоты прогонов; генерируются кодом, пути захардкожены. |
| **Архив** | `System/_archive/` | Superseded-доки с баннером «заменено …». Читать только для истории. |

### Актуальность / реализация и «Что устарело» (аудит по коду, 20.12.2026)

Статус ставится **только по коду**: файл существует, код/скрипт/сид его использует, ключевые
утверждения документа (пути, константы, счётчики, модели, поток) совпадают с `src/**`,
`prisma/**`, `package.json`, `data/chunks/**`. Конкретное расхождение — кратко в колонке
«Что устарело» (там же — что именно не реализовано для планов); `—` = расхождений нет.

Для документов-фич статус — про актуальность текста; для планов и рефакторинг-планов —
про степень реализации (планы не называются «частично устаревшими»: что не сделано в коде,
видно из статуса реализации и колонки «Что устарело»).

| Статус | Смысл |
|---|---|
| ✅ **Актуально** / ✅ **Реализован** | Код соответствует документу / план выполнен полностью (мелочи, если есть, — в «Что устарело»). |
| ⚠️ **Частично устарело** (фичи) | Ядро верно, часть утверждений разошлась с кодом — что именно, в колонке «Что устарело». |
| ⚠️ **Частично реализован** (планы) | Часть плана в коде есть, часть нет или сделана иначе — что именно, в колонке «Что устарело». |
| ❌ **Устарело** | Ключевые утверждения противоречат коду / заменены (для чтения — только как история). |
| 📋 **План не реализован** | Плана/спеки есть, реализующего кода нет (проверено поиском по `src/**`). |
| 🗄 **Архив** | Superseded (`_archive/`) или исторический снапшот прогона; не норматив. |
| 📦 **Сырьё/промпт в коде** | Файл фактически читается чанкером или сидится в `PromptGenerationsFiles` (указан читатель/сид в строке). |

Сводка аудита по строкам таблиц §2–§11 (175 строк, без служебного `.gitkeep`):
✅ Актуально 14 · ✅ Реализован 23 · ⚠️ Частично устарело 44 · ⚠️ Частично реализован 17 ·
❌ Устарело 7 · 📋 Не реализован 10 · 🗄 Архив 18 · 📦 42.

### Как устроена карта и как сюда добавлять новое (инструкция агентам)

Это единственный источник правды о документации: любой новый/перемещённый/удалённый документ
обязан появиться здесь **в том же коммите**. Статус без сверки с кодом не ставится.

**Устройство.**
- Один раздел (§2–§11) = одна часть системы/область; внутри — таблицы по типам (`feature/`, `plan/`, `refactoring/`).
- Одна строка = один файл по точному пути от `docs/`. Исключение — автоотчёты `eval/report/*` и `Generation/runs/*`: одна групповая строка в §10.
- Колонки: `Файл` (точный путь) | `Тип` (только там, где таблица его несёт) | `Актуальность/реализация` | `Что устарело` | `Назначение` (в §11 последняя колонка — `Заменён`).
- Колонка-предикат: для feature/документов статус = **актуальность текста**, для планов — **степень реализации**. Смешивать нельзя: план никогда не помечается «частично устарело», фича никогда — «частично реализован».
- `Что устарело` — кратко факты по коду (число/путь/константа/отсутствующий код/нереализованный пункт плана); расхождений нет → `—`. Длинные объяснения живут в самом документе, не в карте.
- Сводка счётчиков выше и «Покрытие» в шапке — производные: пересчитываются при любом добавлении/удалении строки и изменении статуса. Не пересчитал = карта врёт.

**Как выбрать статус (по порядку вопросов).**

1. Файл в `_archive/` или исторический снапшот прогона? → 🗄 **Архив**.
2. Сырьё/промпт? Проверь поиском по `src/`: его реально читает чанкер или он в сид-списке (`seed-prompt-files.ts`)? Да → 📦 (в «Назначении» укажи читателя/сид). Нет → ⚠️, в «Что устарело»: «не читается/не сидится кодом».
3. Документ в `plan/` или `*Plan.md` (в т.ч. `*RefactoringPlan.md`, планы в корне части)? → степень реализации: кода нет → 📋 **План не реализован**; в коде часть пунктов → ⚠️ **Частично реализован**; выполнен полностью → ✅ **Реализован**. ❌ — только если план целиком заменён/отменён.
   Исключение: разборы и карты в `plan/` (напр. `*SourceAnalysis.md`, `LlmContentFieldMap.md`) — у них нет реализации, им ставится статус актуальности текста по п.4.
4. Остальное (feature, отчёты о рефакторинге, служебное): текст совпадает с кодом → ✅ **Актуально**; ядро верно, есть расхождения → ⚠️ **Частично устарело**; противоречит коду/заменено → ❌ **Устарело**.

**Куда класть новый документ.**

| Что создаём | Куда | Имя файла |
|---|---|---|
| Описание реализованной фичи | `System/<часть>/feature/` | `<Name>Feature.md` |
| План/спека | `System/<часть>/plan/` | `<Name>Plan.md` |
| Рефакторинг | пара в `System/<часть>/refactoring/` | `<Name>RefactoringPlan.md` + `<Name>RefactoringFeature.md` (отчёт — после реализации) |
| Новая часть системы | `System/<новая часть>/{feature,plan,refactoring}/` (пустые папки — с `.gitkeep`) | по типам выше |
| Сырьё чанкинга | `Facts:Case:Best/` | как принято у типа (напр. `CASE.md`) |
| Промпт/правила | `Info_ForGeneration/` | — (сразу проверь сид-список: без сида файл мёртв для рантайма) |
| Заменённый документ | `System/_archive/<часть>/` + баннер в шапке «заменено …» | прежнее имя |

**Чек-лист добавления/обновления (всё в одном коммите с документом или кодом).**

1. Создай файл в правильной папке (таблица выше). Для рефакторинга план без отчёта — ок, у отчёта своя строка позже.
2. Добавь строку в нужный раздел: точный путь, тип, статус по дереву вопросов выше (сверь с кодом поиском по `src/`; для 📦 укажи читателя/сид), `Что устарело` кратко или `—`, `Назначение` — 1–3 предложения: что это и где код.
3. Пересчитай сводку счётчиков в этом разделе и «Покрытие» в шапке карты.
4. Новая часть системы или новая подпапка → обнови дерево §1 и список пустых подпапок в §1. «Быстрые маршруты» ведут на canonical-документ части — новый файл не должен плодить второй канон.
5. Реализовал план/часть плана кодом → обнови статус здесь в том же коммите: 📋 → ⚠️ Частично реализован → ✅ Реализован; недоделанное перечисли в «Что устарело», а не прячь в «частично устарело». Код разошёлся с фичей → ✅ → ⚠️/❌ с конкретикой в «Что устарело». Документ заменён → перенеси в `_archive/` (§11, статус 🗄), в шапке файла укажи, чем заменён.

**Примеры корректных строк (сокращённо).**

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Retrieval/feature/RetrievalV6Feature.md` | ⚠️ Частично устарело | cap best 4→6 в коде; `factCoverage` нет | Канон retrieval v6: стадии, RRF, MMR, бюджет; код — `src/features/retrieval/` |
| `System/Generation/plan/cleaner/CleanerAgentPlan.md` | ⚠️ Частично реализован | токены 15000→45000→25000; модель не Qwen primary | План cleaner-as-agent/diff (G2) |
| `Facts:Case:Best/CASE.md` | 📦 Сырьё/промпт в коде | — | Сырьё `case`; читатель — `case/config.ts` |

## 1. Дерево

```
docs/
├── PROJECT_MAP.md              ← этот файл (карта всей документации)
├── DB_MIGRATIONS.md            ← БД и миграции: пулер 6543, Prisma CLI висит, ручной протокол миграции
├── models.md                   ← какие модели/провайдеры OpenRouter для каких задач (реестр кейсов)
├── TZ/                         ← исходный бриф и оглавление ТЗ
├── System/                     ← системные доки: план, архитектура, этапы 1–6, frontend (Pipeline-Run, SSE, FrontendSplit), Shared (рефакторинги)
├── Facts:Case:Best/            ← базовый контент-сырьё (6 типов чанков)
├── Info_ForGeneration/         ← промпты, правила, маркеры, скиллы для генерации
└── (eval/report, runs)         ← авто-генерируемые отчёты и прогоны (см. §10)
```

Пустые подпапки (только `.gitkeep` — заметок этого типа пока нет): `System/Architecture/feature`, `System/Architecture/refactoring`, `System/Retrieval/refactoring`, `System/Eval/refactoring`, `System/Pipeline/plan`, `System/Pipeline/refactoring`, `System/Validation/AnalyticAgent/refactoring`, `System/Metrics/feature`, `System/Metrics/refactoring`, `System/Learning/refactoring`, `System/Accounting/feature`, `System/Accounting/refactoring`, `System/Prompt/feature`, `System/Prompt/refactoring`, `System/SystemFiles/feature`, `System/SystemFiles/refactoring`. Полностью заполнены все три типа (`feature/`, `plan/`, `refactoring/`) у `Chunking`, `Generation`, `Validation` и `frontend`.

Быстрые маршруты:
- «Что за проект» → `TZ/brief.md`, `System/Architecture/plan/MainPlan.md` (исторический зонт).
- «Как нарезаются данные» → `System/Chunking/feature/*` (по типам), сырьё — `Facts:Case:Best/`.
- «Как собирается контекст» → `System/Retrieval/feature/RetrievalV6Feature.md` (+ правки `System/Pipeline/feature/RefactoringPipelineFeature.md`).
- «Сквозной порядок пайплайна» → `System/Pipeline/feature/PipelineStepsFeature.md` (КАНОН 10 шагов: `bundle → eval → assembled → cleaned → drafts → judge → validation → regeneration → title → final`).
- «Как генерируется пост (G1–G5, G7)» → `System/Generation/feature/GenerationFeature.md` + актуальный рефакторинг статики и G1–G5 `System/SystemFiles/plan/RefactoringSystemFilesFeature.md`.
- «Валидация и калибровка» → `System/Validation/plan/ValidationPlan.md`, актуальный слой V4 — `System/Calibration/CalibrationV4/CalibrationSystemV4Feature.md`, схема — `System/Validation/schema.md`.
- «Перегенерация поста» → `System/Peregeneration/feature/PeregenerationFeature.md`.
- «Орфография и пунктуация» → `System/Punctuation/feature/PunctuationFeature.md`.
- «Заголовки» → `System/Generation/feature/TitleGenerationFeature.md` (вынесен в `runPipeline` после `Regeneration`, см. `PipelineStepsFeature.md`), парсер — `System/Generation/feature/TitleParserFeature.md`.
- «Модели и провайдеры» → `models.md` (`src/config/model-profiles.ts`, профили `Base | Gemini | ClaudeHub`, UI-манифест — `model-profiles-manifest.ts`); устройство конфига профилей → `System/Pipeline/feature/ModelProfilesFeature.md`.
- «Цены прогона» → `System/Pipeline/feature/PipelineCostsFeature.md`.
- «Фронт/SSE» → `System/frontend/feature/FrontendPipelineFeature.md`; сравнение прогонов → `System/frontend/feature/CompareRunsFeature.md`; визуальная система «Editorial Studio» → `System/frontend/refactoring/FrontendRedesignRefactoring.md`; разделение Dev/Studio + вход по паролям и cookie-сессия → `System/frontend/FrontendSplit/FrontendSplitFeature.md`.
- «Качество/стиль/правила» → `System/Metrics/plan/MetricsPlan.md` (план), тексты — `Info_ForGeneration/` + `Facts:Case:Best/{PILLARS,VOICE,STANDARD,GUARDRAILS}.md`.
- «Самообучение, BeforeLearning, User Studio и статистика» → `System/Learning/plan/LearningPlan.md` (мастер-карта 7 подэтапов: `00-BeforeLearning` → `01-FrontendSplitAndAuth` → `02-Statistics` → `03-EditorialWorkspace` → `04-Depletion` → `05-Cron` → `06-SelfLearningEngine`); реализованный Этап 0 (`BeforeLearning`) → `System/Learning/feature/BeforeLearningFeature.md`.

---

## 2. Architecture (сквозное; кода-фичи нет)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Architecture/plan/MainPlan.md` | Plan (исторический зонт) | ❌ Устарело | ссылки на соседние доки битые; `voice`→`best`; этапы 2–5 в коде нет | Главный план 6 этапов + хвост старого v3; баннер «ИСТОРИЧЕСКИЙ ЗОНТ» честен. Ссылки на `Chunks/chunks.md`, `Validation/validation.md` и т.д. битые, тип `voice` (ныне `best`), хвост v3 (`chunker.py`) отсутствует. |
| `System/Architecture/plan/ArchitecturePlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | состав FSD-фич отличается от плана; бот→cron — заглушки TODO; AI SDK не импортируется (прямой fetch) | Стек (Next.js 16, React 19, Prisma 7 + Neon + pgvector, grammY, OpenRouter, Zod, tsx) в основном верен (`package.json`), но состав `src/features/` отличается от плана (6 фич: `generation`, `retrieval`, `pipeline`, `pipeline-run`, `validation`, `regeneration`; chunking — скрипты), цепочка бот→cron не реализована (заглушки TODO), импортов AI SDK в `src` нет — прямой SSE-fetch на OpenRouter и Google AI Studio. |

## 3. Chunking (Этап 1; код — `src/scripts/chunking/`, `npm run chunk`)

Общий вход: `chunk.ts` диспетчит `fact|case|best|audience|swipe|knowledge|knowledge2`; специализированные энерго-проходы — `llm:validate`.
На диске `data/chunks/` (20.12.2026): fact 98 + case 68 + best 64 + swipe 56 + audience 118 + knowledge 9 (3 `KNOWLEDGE.md` + 6 `KNOWLEDGE2.md`) = **413** чанков.

### feature/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Chunking/feature/KnowledgeFeature.md` | ⚠️ Частично устарело | facts 3–7→5–5; pillar null→LLM 1–3; путь `Knowledge/`; нарезка knowledge вручную без overlap (9 чанков на диске) | knowledge: окно 300–600 (цель 500), перекрытие 12%, KNOW-#### совпадают (`knowledge/config.ts`). Расхождения: LLM facts 5–5 (не 3–7), LLM пишет `pillars` 1–3 (не null), путь источника — `Knowledge/KNOWLEDGE.md`; на диске сейчас 9 чанков (3 из `KNOWLEDGE.md` + 6 из `KNOWLEDGE2.md`, ручная нарезка без overlap). |
| `System/Chunking/feature/CaseFeature.md` | ⚠️ Частично устарело | `fearClosed string[]`→`number[]`; depletion при create 1.0→0; валидаторов 2→6 типов | case: `CaseChunk` CASE_####, SINGLE_LINE-защита, валидация V1–V9, 68 чанков — верно. Расхождения: `fearClosed` — `number[]` (не `string[]`), `depletion` при create в БД = 0 (не 1.0; 1.0 только в JSON чанкера), раннеров валидации 6 (не 2). |
| `System/Chunking/feature/CaseFactsFeature.md` | ✅ Актуально | — | case.facts: 5 фактов LLM-проходом + векторы фактов, очередь по `facts===null` (`case/llm-validating/`). |
| `System/Chunking/feature/FactsFeature.md` | ⚠️ Частично устарело | `addedAt` в типе нет; дерево `lib/` в доке неполно | fact (эталон per-type): общий `lib/` + `withRetry`, 71 FACTS + 27 PRODUCT_FACTS → 98 чанков, `canPublish` — верно. Расхождения мелочи: дерево `lib/` в доке неполно (нет `embed/`,`llm/`,`markers/`), `addedAt` в типе отсутствует. |
| `System/Chunking/feature/BestFeature.md` | ⚠️ Частично устарело | 65→64 поста; `pillar`→массив; sScheme/«null позже»→пишет LLM-проход | best (бывш. voice): BEST-####, pillar/format из метаданных — верно, но 64 поста на диске (не 65), `pillar` грузится массивом, `sScheme/closingType/markers` уже пишет LLM-проход (не «null позже»). |
| `System/Chunking/feature/SwipeFeature.md` | ⚠️ Частично устарело | `addedAt` в сниппете нет; embedding «позже»→уже считается | swipe: SW-####, 5 секций → поля (whyItWorks/structure/…), Json через `Prisma.JsonNull`, 56 чанков — верно. Расхождения: сниппет типа с `addedAt` (поля нет), embedding уже считается `embed.ts` (не «позже»). |
| `System/Chunking/feature/AudienceFeature.md` | ❌ Устарело | «1 фраза=1 чанк», 338 → код: 3 фразы, 118; emotion не детерминированно, а LLM | Описывает «1 фраза = 1 чанк», 338 JSON — перевёрнуто пере-нарезкой: код `PHRASES_PER_CHUNK=3`, 118 чанков, emotion+fearType пишет LLM. Актуальное описание — `AudienceRefactoringFeature.md`. |
| `System/Chunking/feature/EmbeddingsFeature.md` | ⚠️ Частично устарело | 624→413 чанков на диске; retry 5/1500→3/1000 | Векторы pgvector: `vector(4096)`, qwen3-embedding-8b, батч 32, гейт `validate-embed.ts` — верно. Расхождение: «624 чанка» ≠ 413 на диске; retry-дефолты 3/1000 (не 5/1500). |
| `System/Chunking/feature/LlmContentFeature.md` | ⚠️ Частично устарело | «167 чанков» исторично; фолбэк «без ретраев»→`withRetry`; константы→`RETRY_DEFAULTS` | LLM-заполнение полей: `lib/llm/`, модели deepseek→glm, regex-маркеры — верно. Расхождения: «167 чанков» — исторично (очереди-типы case/best/audience/knowledge), фолбэк с `withRetry`, константы повторов — shared `RETRY_DEFAULTS`. |
| `System/Chunking/feature/ChunkingDatabase.md` | ⚠️ Частично устарело | DB-% заполненности снимка 02.12 не верифицируются по диску | Служебный снимок БД чанков (02.12.2026): схема полей и счётчики всех 6 типов совпадают с диском (413 чанков, включая 9 knowledge); DB-проценты заполненности кодом/JSON не верифицируются (LLM-поля живут только в БД). |

### plan/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Chunking/plan/ChunkingPlanMain.md` | ❌ Устарело | `voice`→`best`; «без эмбеддингов» неверно; `depletion @default(1.0)`; поля `heroBio/steps/…` дропнуты | Главный план: clean→chunk→validate→load→embed→llm. Пишет `voice` (ныне `best`, миграция переименования есть), «эмбеддинги не считаются» — неверно, `depletion @default(1.0)`, поля `heroBio/steps/…` дропнуты миграциями. |
| `System/Chunking/plan/KnowledgePlan.md` | ⚠️ Частично реализован | facts 3–7→5–5; `pillar=null`→LLM-pillars 1–3; путь источника | План knowledge v2 (BLOCK/OVERLAP, `KNOWLEDGE_TOPICS`) реализован; расхождения как у KnowledgeFeature (facts 5–5, LLM-pillars, путь источника). |
| `System/Chunking/plan/CasePlan.md` | ⚠️ Частично реализован | `fearClosed`→`number[]`; V10 `sourceUrl` не реализован; depletion при create →0 | План case (EXPECTED_CASE_COUNT=68, CASE_FIELDS, fearClosed) реализован; расхождения: `fearClosed number[]`, depletion при create = 0, V10 `sourceUrl` в валидаторе нет, embedding теперь заполняется. |
| `System/Chunking/plan/CaseFactsPlan.md` | ✅ Реализован | §0-ссылки на `Features(steps)/…` битые (реализация полная) | План: добавить facts/factEmbeddings к case — реализован (5 фактов, очередь по null, embedBatch). §0-ссылки на `Features(steps)/…` битые. |
| `System/Chunking/plan/CaseSourceAnalysis.md` | ⚠️ Частично устарело | счётчик 69→68; полей `hero/sourceUrl/addedAt` в типе нет | Разбор структуры `CASE.md` (граница `## CASE_`, whitelist полей) верен; счётчик «69» ≠ 68, полей `hero/resultHeadline/sourceUrl/addedAt` в `CaseChunk` нет. |
| `System/Chunking/plan/FactsSourceAnalysis.md` | ⚠️ Частично устарело | PRODUCT_FACTS ~25→27; `addedAt` нет; пути `fact.ts`/`lib/parse.ts` отсутствуют | Разбор чанкинга fact: два формата карточек F-0001–0024/F-0025–0071 верны (плана у fact не было — только этот разбор + feature); PRODUCT_FACTS 27 (не ~25), `addedAt` нет, старые пути (`fact.ts`, `lib/parse.ts`) отсутствуют. |
| `System/Chunking/plan/BestPlan.md` | ⚠️ Частично реализован | `EXPECTED_BEST_COUNT=65`→64 в коде; §0-ссылки битые | План best реализован (voice→best, BEST-####); `EXPECTED_BEST_COUNT=65` ≠ 64 в коде/на диске, §0-ссылки битые. |
| `System/Chunking/plan/SwipePlan.md` | ✅ Реализован | `addedAt` нет; §0-ссылки битые | План swipe реализован (56, граница `**ЕДИНАЯ КАРТОЧКА ПОСТА**`); `addedAt` нет, §0-ссылки битые, embedding закрыт `embed.ts`. |
| `System/Chunking/plan/AudiencePlan.md` | ❌ Устарело | принцип перевёрнут рефакторингом: 3 фразы/чанк, 118; `FEAR_EMOTIONS` (не `FEAR_SECTIONS`) | План audience «1 фраза = 1 чанк» перевёрнут рефакторингом (3 фразы/чанк, 118); `FEAR_SECTIONS` ≠ `FEAR_EMOTIONS` в коде, LLM пишет emotion+fearType. |
| `System/Chunking/plan/EmbeddingsPlan.md` | ⚠️ Частично реализован | батч 64→32; 624/338→413/118; типов 5→6; модель→qwen (не text-embedding-3-small) | План векторов реализован (миграция `add_chunk_embedding`, skip-по-хэшу, 4096); батч 32 (не 64), «624/audience 338» ≠ 413/118, типов 6 (не 5), скрипт — `embed:validate`. |
| `System/Chunking/plan/LlmContentPlan.md` | ⚠️ Частично реализован | фолбэк без ретраев→с ретраями; concurrency «до 5»→3; knowledge facts→5–5 | План LLM-заполнения per-type полей реализован (deepseek→glm, `llm-validating/` у 4 типов); фолбэк с ретраями, concurrency 3 (не «до 5»), knowledge facts 5–5. |
| `System/Chunking/plan/LlmContentFieldMap.md` | ⚠️ Частично устарело | «LLM не трогает emotion» неверно (audience); knowledge-pillars на карте нет | Карта LLM-заполняемых полей → где участвуют (бандл/метрики/износ): поля в схеме есть; «LLM не трогает emotion» неверно для audience, knowledge-pillars на карте нет, 17 метрик/5 слотов в чанкинг-коде нет. |
| `System/Chunking/plan/ChunkingArchitecturePlan.md` | ❌ Устарело | `voice`, числа 69/67/112; окно 300–500; поля `steps/result/hero_bio` дропнуты | Архитектура чанков: 2 изнашиваемых ядра (knowledge/case) + 4 эталонных пула — идея жива, но числа (`voice`, CASE 69, BEST 67, SWIPES 112), окно knowledge «300–500» и поля `steps/result/hero_bio/…` противоречат коду; «3 поста/день» в чанкинг-коде отсутствует. |

### refactoring/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Chunking/refactoring/AudienceRefactoringPlan.md` | ✅ Реализован | ссылка `database.md` битая; `chunkIntoGroups`→`groupPhrases` в коде | Пере-нарезка audience «1 фраза = 1 чанк» → «1 чанк ≈ 3 фразы» реализована; ссылка на `database.md` битая (есть `feature/ChunkingDatabase.md`), имя функции в коде — `groupPhrases`. |
| `System/Chunking/refactoring/AudienceRefactoringFeature.md` | ✅ Актуально | — | Отчёт о той же пере-нарезке (338→118 чанков по 3 фразы, повторный `llm:validate`); сниппеты совпадают с кодом. |

## 4. Retrieval (код — `src/features/retrieval/index.ts:35` `retrieveBundle()`)

Порядок стадий по коду: profile→recallCore→spices→union→dedup→depletion→гейт→MMR→rerank→assemble.

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Retrieval/feature/RetrievalV6Feature.md` | Feature (канон) | ⚠️ Частично устарело | `SPICE_CAPS.best` 4→6; `factCoverage` удалён; recall параллельный; доработки 12.12 (якорь с маркерами, rerank-вето 0.25 без backfill, модификатор `best` ±0.05, proxy `perType`+`paragraphDup`) | Реализация v6: `lib/rrf.ts`, recall, depletion ≤0.7, MMR λ=0.7, бюджет 50k, `retrieveBundle → BundleResult`, CLI `npm run retrieve` — ядро верно (`config/retrieval.config.ts`). Расхождения: cap'ы `SPICE_CAPS = best 6/swipe 2/fact 10/audience 3` (в доке best 4); `ProxyMetrics.factCoverage` удалён; recall параллельный (`Promise.all`); актуальные доработки 12.12 описаны в `System/Pipeline/feature/RefactoringPipelineFeature.md`. |
| `System/Retrieval/plan/RetrievalV6FullPlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | `DEDUP_TAU` 0.9→0.85 + TEXT-канал; добавлен MMR-floor; `PRIOR_K` удалён; ссылки `fusion/caseProof` битые | Полный план v6 реализован с изменениями: предтюнинговые значения не дошли до кода (`DEDUP_TAU` 0.85, 3 канала дедупа, MMR-floor, без `PRIOR_K`, параллельный recall). Ссылки на `steps/fusion/*`, `spices/caseProof.ts` — несуществующие модули, состав шагов брать из feature. |
| `System/Retrieval/refactoring/.gitkeep` | — | — | — | Рефакторингов пока нет |

Архив retrieval (v2-план, короткий v6-план, старая копия фичи 30.11, презентация, flowState) — §11.

## 5. Generation (код — `src/features/generation/Generation/index.ts:53` `runGeneration`, G1–G5, G7; `title` вынесен в `runPipeline`)

### feature/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/feature/GenerationFeature.md` | ⚠️ Частично устарело | G6 (`title`) вынесен в `runPipeline` после `Regeneration` (20.12); рефакторинг G1–G5 (19.12): KV-кэш `02..07→00→01→09` без `08`, 12 статических файлов, `t=0.7/0.85/0.95`, `DRAFTS_MAX_TOKENS=164000`, строгий 1-цифровой `resolveWinner`, `cleaner` v3 + фиксы `guard.ts`/`applicator.ts`; retry судьи 2→3 | **КАНОН (база).** Слияние базы генерации + judge/cleaner-дельты: слепой судья (без t/угла), пул `DRAFT_ANGLES` (6 углов ×2 пиллара, фильтр по пиллару + seed=`generatedPostId`), cleaner diff-агент SEARCH/REPLACE, G7 пишет тело и реальную модель победителя, цены шагов → `PipelineRun.costs`. Актуальный рефакторинг статики/G1–G5 (19.12) — `System/SystemFiles/plan/RefactoringSystemFilesFeature.md`, актуальный cleaner — `feature/cleaner/CleanerFeature.md`, вынос `title` (20.12) — `System/Pipeline/feature/PipelineStepsFeature.md`. |
| `System/Generation/feature/cleaner/CleanerFeature.md` | ⚠️ Частично устарело | в коде 19.12: `applyDiffBlocks` возвращает `applied[]` (в `CleanerResult.blocks` только применённые), `checkGuard` отклоняет 100% `rejected`, удалён `digDrop`, `numberTokens` вынесен в `shared/lib/number-tokens.ts`; G1 без `08` (`02..07→00→01→09`), G6 вынесен из `runGeneration` | Техническая заметка G2: cleaner получает `EvalContext`, read-only `anchorContext` и редактируемую часть секции 01 (`splitBundleBody` → `editableBundle`); `applyDiffBlocks` и `checkGuard` не видят якорь; в `guard.ts` защита маркеров якоря, фильтр URL/`[ID]` в цифрах и `BLOCK_HEADER` по `[ID]`; `CLEANER_MAX_TOKENS=25000`, `percent` floor по 01, fail-fast без eval. Код — `Generation/steps/cleaner/*`, правки 19.12 — `RefactoringSystemFilesFeature.md`. |
| `System/Generation/feature/StyleDiversityFeature.md` | ⚠️ Частично устарело | отцеплены `CONTENT_LEVELS`/`TOPICS`/`PRODUCT_FACTS` из секций `05`/`02`, порядок секций `02..07→00→01→09` без `08`, 4 файла дополнительно чистились 19.12, `G6` вынесен из `runGeneration` | Разнообразие подачи постов: в `PILLARS.md` удалены буквенные форматы, оставлены 4 абстракции стиля на пиллар; в `VOICE.md` удалены линейные S-схемы/шаблонные CTA; `roleSection` приглашает выбрать направление подачи без `input.format`; антипаттерны финалов/форматов — в `anti_markers.md`. Код — `BodyGeneration/prompt/base/sections.ts`, сид — `seed-prompt-files.ts`. |
| `System/Generation/feature/TitleGenerationFeature.md` | ⚠️ Частично устарело | шаг вынесен из `runGeneration` (бывший G6) в шаг №9 `runPipeline` после `Regeneration` по `finalBody` (20.12); статика 5 файлов (без `biomarkers`, 19.12); кейс `"title"`, `t=0`, `TITLE_STEP_TIMEOUT_MS`, primary DeepSeek 1214 (не GLM); нет `TITLE_MAX_ATTEMPTS`, backoff 1500→1000 | Title-шаг: секции 00–05, ≤60 без обрезки, 3 попытки (`RETRY_DEFAULTS.validateAttempts`) → throw, `TitleOutput{title,model,fallback,files,cost}` — ядро верно. Актуальное место в пайплайне — `System/Pipeline/feature/PipelineStepsFeature.md`, чистка статики и приоритет `GUARDRAILS` в `00` — `RefactoringSystemFilesFeature.md`. |
| `System/Generation/feature/TitleParserFeature.md` | ⚠️ Частично устарело | выход парсера `Skills/title-examples.md` (файла нет) ≠ сид `Info_ForGeneration/title-examples.md` | Мини-парсер заголовков канала `webpuzat`: код — `title/titleParser/`, CLI `npm run parse:titles` — верно. Расхождение: парсер по умолчанию пишет в `Skills/title-examples.md` (файла нет), а сид читает `Info_ForGeneration/title-examples.md` — цепочка парсер→БД разорвана, копирование вручную. |

### plan/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/plan/GenerationImprovePlan.md` | ⚠️ Частично реализован | t 0.7/0.9/1.1→0.7/0.85/0.95; судья в коде слепой; cleaner diff-SEARCH/REPLACE (не весь промпт); G6 (`title`) вынесен из `Generation` после `Regeneration` | План улучшения генерации реализован с изменениями: в коде t=0.7/0.85/0.95 + углы, судья слепой со строгим 1-цифровым `winner`, cleaner — SEARCH/REPLACE только по `01`, `title` перенесён в `runPipeline` после `Regeneration`. См. канон. |
| `System/Generation/plan/cleaner/CleanerAgentPlan.md` | ⚠️ Частично реализован | Qwen primary→DeepSeek 1214→GLM; токены 15000→45000→25000 (G2 v3); цифры 15%→12% | План cleaner-as-agent/diff (G2) реализован частично (баннер в файле честен): раскладка `cleaner/` есть, guard есть; расхождения — модель DeepSeek 1214→GLM (не Qwen primary), токены 25000 (не 15000), порог цифр 12% (не 15%). |
| `System/Generation/plan/cleaner/CleanerRefactoringPlan.md` | ✅ Реализован | — (актуальное описание — `feature/cleaner/CleanerFeature.md` + правки 19.12 в `RefactoringSystemFilesFeature.md`) | План рефакторинга G2 выполнен: cleaner только по секции 01 + смысловая часть EvalKit (`metrics`+`reasoning`), fail-fast без eval, guard/`percent` по 01 (floor), `CLEANER_MAX_TOKENS` 45000→25000; статика вычищена и пересидена. Реализация: `steps/cleaner/` + проброс `pipeline → runGeneration → cleanPrompt`. |
| `System/Generation/plan/TitleGenerationPlan.md` | ⚠️ Частично реализован | §8 clamp ≤60 и body-fallback отменены (>60→повтор, после 3 попыток throw); шаг вынесен в `runPipeline` после `Regeneration` (20.12); `biomarkers` отцеплен (19.12) | План title-шага реализован с изменениями; тело §8 (clamp ≤60, fallback на первую строку) исторично — в коде >60 → следующая попытка, после 3 попыток throw, шаг выполняется после `Regeneration` по `finalBody`. |
| `System/Generation/plan/TitleParserPlan.md` | ⚠️ Частично реализован | фото-фильтр не реализован; путь `scripts/telegram/`→`title/titleParser/` | План парсера заголовков реализован с отступлением: путь в коде `title/titleParser/` (не `src/scripts/telegram/`), фото-фильтр плана в коде отсутствует; проблема пути выхода — как у TitleParserFeature. |
| `System/Generation/plan/StyleDiversityPlan.md` | ✅ Реализован | контрольный прогон генерации (шаг §4.3 плана) не запускался — проверка ограничена тестами сборки, typecheck и сверкой БД по хешу | План устранения однотипности постов: 4 мягких примера стиля на каждый пиллар в `PILLARS.md` (на базе `best`-чанков и `DRAFT_ANGLES`), чистка жёстких рамок в `VOICE.md`/`STANDARD.md`, обновление `roleSection` в `sections.ts` и пересид БД. Реализовано: в `PILLARS.md` старые буквенные форматы удалены полностью, оставлены только примеры стиля как абстракции подачи; в `VOICE.md` удалены линейные S-схемы/шаблонные CTA-финалы, остались голос и ориентиры; смягчения в `STANDARD.md`, антипаттерны финалов/форматов вынесены в `anti_markers.md`; `roleSection` (`sections.ts`) приглашает выбрать направление подачи без буквенных форматов + тест; пересид выполнен (+ дополнительно пересижено 19.12). |

### refactoring/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/refactoring/GenerationImproveRefactoringPlan.md` | ✅ Реализован | — | План рефакторинга generation по блокам реализован: честные model/fallback, fallback с `withRetry`, title без body-fallback → throw, `loadRules` файлом целиком. |
| `System/Generation/refactoring/GenerationImproveRefactoringFeature.md` | ⚠️ Частично устарело | сниппеты: backoff 1500→1000; `withRetry` вокруг `chatTemp` ≠ код; с 19.12 фолбэк больше не дописывает 2-е `user`-сообщение с контекстом ошибки | Отчёт о реализации тех блоков (+`#refactoring`) — ядро верно; сниппеты с `backoffMs: 1500`, обёрткой `withRetry` вокруг `chatTemp` и допиской user-сообщения при фолбэке не совпадают с текущим кодом (см. `RefactoringSystemFilesFeature.md`). |

## 6. Eval (код — `src/features/retrieval/eval/index.ts:11` `evalRetrieve()`; пишет только в БД `EvalRun`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Eval/feature/EvalKitFeature.md` | Feature (канон) | ⚠️ Частично устарело | констант `JUDGE_ATTEMPTS/BACKOFF` нет (дефолты shared); в тексте «trace 5 стадий» (код: 8) | 1 прогон = 1 строка `EvalRun` (файл-отчёт убран 20.12.2026); judge+zod, `evalChatJSONWithFallback`, `force`/`pipelineRunId`, trace 8 стадий, 4 шкалы 0–3 — верно. Расхождения: константы `JUDGE_ATTEMPTS/BACKOFF` удалены (дефолты shared 3/1000/3), в тексте встречается «trace по 5 стадиям». |
| `System/Eval/plan/EvalKitPlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | `tracker/final` отменены→единый `EvalRun`; trace 5→8; `RETRIEVE_TRACE` нет | План Retrieval Eval Kit реализован с изменениями: вместо отдельных `tracker/final` — единый отчёт + `EvalRun` всегда; trace 8 стадий (не 5), `RETRIEVE_TRACE` в `env.ts` отсутствует (trace — от `EVAL_KIT_ENABLED`). |

## 7. Pipeline (код — `src/features/pipeline/index.ts:17` `runPipeline()`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Pipeline/feature/PipelineStepsFeature.md` | Feature (канон) | ✅ Актуально | — | Актуальный сквозной порядок всех 10 шагов `runPipeline` (20.12.2026): `bundle → eval → assembled → cleaned → drafts → judge (persist body) → validation → regeneration → title (по finalBody) → final`; фиксирует перенос `title` после `Regeneration` и чистку `Generation`/`Validation` от заголовка. Код — `src/features/pipeline/index.ts`, `src/features/pipeline-run/config/index.ts`. |
| `System/Pipeline/feature/PipelineFeature.md` | Feature | ⚠️ Частично устарело | описано 5 шагов (сейчас 10 с `validation`, `regeneration` и `title` после `regeneration`); `pillar`→`type`; флоу без `createPipelineRun/saveBundle/recordCost` | Ранний оркестратор (`pick→retrieve→eval→generate→save`, `EvalRun` всегда). Расхождения: поле `pillar` → `type`, нет `createPipelineRun`/`saveBundle`/`recordCost`, нет этапов `validation`/`regeneration` и переноса `title`; актуальный порядок всех 10 шагов — в `PipelineStepsFeature.md`. |
| `System/Pipeline/feature/PipelineRunFeature.md` | Feature | ⚠️ Частично устарело | `pillar`→`type`; в `PipelineRun` добавлены `validations` и `regenerations`; DI-список ≠ `PipelineDeps`; SQL snake_case ≠ camelCase | Корень прогона в БД: `PipelineRun`/`RetrievalBundle`, артефакты (`pipelineRunId`), `costs` Json — ядро верно. Расхождения: `pillar` → `type`, добавлены связи `validations`/`regenerations`, DI-список не совпадает с `PipelineDeps`, SQL со snake_case против camelCase колонок. |
| `System/Pipeline/feature/PipelineCostsFeature.md` | Feature | ⚠️ Частично устарело | «eval параллельно» неверно (код ждёт eval); поля `evalResult` нет; в `COST_STEPS` добавлены `validation` и `regeneration`, `title` пишется в `runPipeline` после `regeneration` | Цены по шагам в БД: `PipelineRun.costs` Json (миграция `add_pipeline_run_costs`), `recordPipelineRunCost`, tracked-учёт + частичная цена упавших шагов, `GET /api/pipeline/run?id=` → `{costs}`, итог считает фронт (`sumStepCosts`) — верно. Расхождения: eval НЕ параллелен, поля `evalResult` нет, состав `COST_STEPS` расширен (`validation`, `regeneration`). |
| `System/Pipeline/feature/RefactoringPipelineFeature.md` | Feature | ⚠️ Частично устарело | в `cleaner/guard.ts` 19.12 удалён `digDrop`, `numberTokens` вынесен в `shared/lib/number-tokens.ts` и закрыт баг 100% `rejected` (`RefactoringSystemFilesFeature.md`) | Техническая заметка рефакторинга pipeline (п.5 якорь одним главным источником с маркерами и нормализацией, п.6 rerank-вето 0.25 без backfill, п.7 мягкий модификатор схемы best ±0.05 < fresh, п.12 proxy perType+paragraphDup; factCoverage удалён). Код — retrieval шаги assemble/rerank/spices/eval-proxy, generation `bundleSection`, cleaner. |
| `System/Pipeline/PipelineImprovementPlan.md` | Plan | ✅ Реализован | — | План улучшений пайплайна по итогам аудита прогонов — выполнен полностью (включая доработку CleanerAgent G2 12.12.2026: read-only якорь, фильтр URL/`[ID]` и `BLOCK_HEADER` по `[ID]` в `guard.ts`). См. `System/Pipeline/feature/RefactoringPipelineFeature.md`. |
| `System/Pipeline/PipelineImprovePresentation.md` | Презентация | ✅ Актуально | — | Короткая версия того же плана для собственника: что починили простыми словами и что это даёт финальному посту. Детали и основания — в `PipelineImprovementPlan.md` и `feature/RefactoringPipelineFeature.md`. |
| `System/Pipeline/ModelProfilesAudit21.12.26.md` | Аудит прогонов | ✅ Актуально | — | Сравнительный аудит живых прогонов 21.12.2026 (`CASE_0001` + `KNOW-0003` × `base` / `claudehub` / `gemini`): зафиксированные P0–P2 баги (`cleaner` 25k, односемейный ансамбль `claudehub`, `punctuation` 0/4, `inkling` 32k, `pg.Pool`, мета-утечки, ложное «личное знакомство»), полные финальные/G7 тексты и заголовки, и ссылка на принятую раскладку моделей. |
| `System/Pipeline/ModelRoutingPlan21.12.26.md` | Plan (не реализован) | 📋 План не реализован | код `model-registry.ts` / `llm.ts` / `Validation/index.ts` / `sections.ts` / `pipeline/index.ts` ещё не менялся | Итоговый план реализации (#1 `cleaner` 64k+`onCost`, #2 per-case `claudehub`+`opus/astra/opus`+`minimax-m4`, #4 промпты+`anti_markers`, #5–#6 запрет техпометок и полный groundedness, #7 `base` Mistral 5 + 5 отдельных слотов B + `glm` в `cleaner`, #11 `lastStep`+префикс в `PipelineRun.error`). Все slug'и OpenRouter/ClaudeHub проверены 21.12; `Regeneration_Prompt` пересижен. |
| `System/Pipeline/feature/ModelProfilesFeature.md` | Feature | ✅ Актуально | — | Единый конфиг профилей `src/config/model-profiles.ts` (`base`/`gemini`/`claudehub`: модели, провайдеры, per-case и per-slot цепочки, `max_tokens`, тарифы, транспорт) и производный UI-манифест `model-profiles-manifest.ts` для карточки в `RunLauncher.tsx`; `llm.ts` только читает конфиг. Короткая заметка по устройству + правки промптов по живым прогонам 21.12.2026. |

### Shared

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Shared/Refactoring/RetryDefaultsRefactoring.md` | Рефакторинг | ⚠️ Частично устарело | «проброса eval в генерацию нет» (сейчас `EvalContext`→`cleaner`); «без per-request таймаутов» (сейчас SSE TTFT 45s / Idle 30s + `ReasoningLoopDetector` + `finish_reason="length"`); дедлайн `title` переехал в `runPipeline` | Единый дефолт ретрая (`RETRY_DEFAULTS` 3/1000/3 в `shared/lib/net/with-retry.ts`), параллельный recall и строгий порядок eval→generation — верно. Транспорт позже переведён на SSE с TTFT/Idle и детекторами циклов (`src/shared/lib/llm/`), а `title` вынесен в `runPipeline` (`TITLE_STEP_TIMEOUT_MS`). |

## 8. Frontend / Pipeline-Run (код — `src/features/pipeline-run/`, API в `src/app/api/`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/frontend/feature/FrontendPipelineFeature.md` | Feature (канон) | ⚠️ Частично устарело | в доке 9 шагов (`title` до `validation`) и только паспорт аналитика — в коде 10 шагов (`validation → regeneration → title → final`), 5 чекеров + синтезатор, `RegenerationBlock` (`GET /api/regeneration`), профиль `Base \| Gemini` в `RunLauncher` | Техническая заметка фичи Pipeline Run (v2, 14.12.2026): SSE-контракт без цены и паспорта в событиях, цена из `PipelineRun.costs`, стор/localStorage, блоки ленты, скачивание данных блока/карточки файлом (`.txt.gz`, 19.12.2026) и HTML-снапшот, дедлайны и кап стрима 60 мин. Актуальный порядок шагов — `PipelineStepsFeature.md`, перегенерация — `PeregenerationFeature.md`. Код — `src/features/pipeline-run/`, роуты — `src/app/api/`. |
| `System/frontend/feature/CompareRunsFeature.md` | Feature | ⚠️ Частично устарело | `StepBlock ×9` (сейчас ×10); провайдер `relace/fp4` заменён 19.12 на `pareto-inference/nvfp4`; нет `RegenerationRun`/`RegenerationBlock` и секции `--- REGENERATION ---`; старый порядок (`title` до `validation`) | Сравнение прогонов (15.12.2026): вкладка «Сравнение» в лаунчере, роут `/compare?a=…&b=…` (side-by-side карточки из БД), AI-разбор GLM 5.3 Flash (`POST /api/compare`, кэш `cf.compare.v1`), HTML-снапшот со сравнениями. Read-only: `GET /api/runs`, `GET /api/runs/[id]`. Доработки под перегенерацию и новый порядок `title` см. в `PeregenerationFeature.md` и `PipelineStepsFeature.md`. |
| `System/frontend/refactoring/FrontendRedesignRefactoring.md` | Рефакторинг (визуальный) | ✅ Актуально | — | Редизайн фронта «Editorial Studio» (14.12.2026, коммит `b1dee8f`): светлая тема — тёплая бумага `#f4f3ee`, сосновый primary `#175e4c`, Spectral (display) + Inter (UI/данные, tabular-nums), токены в `globals.css` (`@theme inline`), иконки `lucide-react`, анимации rise/reveal/pulse-dot + `prefers-reduced-motion`. FrontendV5 (20.12.2026): белая тема (`ThemeToggle`, `[data-theme="white"]`), правки шапок `StepBlock`/`Dashboard`, callout этапов Gemini, container queries, чистка motion-стилей в снапшоте (§9). Только визуал: данные, API-контракты, стор, бизнес-логика и роуты не менялись. |
| `System/frontend/plan/FrontendPipelinePlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | «в БД ничего не пишем»→пишется `PipelineRun.costs`; `cost` убран из SSE; cleaner-токены 25000 (не 15000); шагов стало 10 (`validation`, `regeneration`, `title` перед `final`) | Полный план фичи реализован с изменениями: цена пишется в `PipelineRun.costs` и читается GET'ом, из SSE-событий убрана; `CLEANER_MAX_TOKENS = 25000`, лента расширена до 10 шагов. |
| `System/frontend/FrontendSplit/FrontendSplitFeature.md` | Feature | ✅ Актуально | — | Фича Этапа 1 (25.12.2026, коммит `2cf7fae`): разделение фронтенда на Dev Workbench (`/dev`, `/dev/compare`) и User Studio (`/studio/stats`, `/studio/posts`, `/studio/learning` на моках); вход по паролям `.env` (роли `user`/`dev`), подписанная HttpOnly cookie `cf_session` (HMAC-SHA256, 30 дней) + `cf_mode`, `src/proxy.ts`, `/api/auth/{login,logout,mode,session}`, `requireDevSession()` в Dev API, `MiniProfile` в обоих контурах. Код — `src/shared/lib/auth/`, `src/features/auth/`, `src/features/studio/`, `src/proxy.ts`. |

## 9. Validation, Calibration, Peregeneration, SystemFiles и Plan-only зоны

### Validation, Calibration, Peregeneration и SystemFiles (реализованные этапы)

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Validation/plan/ValidationPlan.md` | ⚠️ Частично реализован | аналитик, 5 x2-чекеров, синтезатор (`SynthesizerFeature.md`), 1-проходный `Regeneration` (`PeregenerationFeature.md`) и перенос `title` после `Regeneration` (`PipelineStepsFeature.md`) реализованы; не реализованы 2-й раунд перепроверки/отката и финальный агент пунктуации | **Главный план валидации (Этап 2):** отдельный этап в `runPipeline` после G7. Главный аналитик строит паспорт текста, 5 чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) работают параллельно в x2-ансамбле (Span-Overlap, кодовые `score`/`verdict`), синтезатор сводит замечания в `ValidationRun.summary`, далее 1-проходный `Regeneration` (`RegenerationRun`) и финальный `title` по `finalBody`. Хранение — `schema.md` + `RegenerationRun`. |
| `System/Validation/refactoring/ValidationRefactoringPlan.md` | ✅ Реализован | внутренний LLM-Summary из §4 заменён на сложение кодом (позже заменено на Span-Overlap в V1–V4); контрольные прогоны выполнены в рамках Calibration V1–V4 | План рефакторинга этапа валидации (v1.5, 16.12.2026): локальный вердикт на карточке каждого чекера в UI, отказ от LLM-score в пользу детерминированного расчёта `score` кодом, вынос контракта в `Validation_SubAgents_Base_Prompt`, параллельный запуск 5 чекеров (`Promise.all` + `AbortController`), x2-ансамбль (`validation_ensemble_b`), сокращение `Validation_Structure_Prompt.md`. |
| `System/Validation/refactoring/ValidationRefactoringFeature.md` | ⚠️ Частично устарело | сложение `issuesA+issuesB` заменено на Span-Overlap + матрицу severity (V1–V4); x1-флаг `CHECKER_ENSEMBLE_ENABLED` удалён; `ValidationRun.progress` удалён 16.12; пороги/шаги `score.ts`/`verdict.ts` перекалиброваны в V3 (`0.75`/`0.35`, `low=-0.08`); `ValidationFiles` 8 строк (не 7) | Отчёт о реализации Validation v1.5 (16.12.2026): `score.ts`, `computeCheckerVerdict`, локальный вердикт в UI, параллельные чекеры с `AbortController`, x2-ансамбль. Актуальная механика после калибровок — `CalibrationV1/ValidationCalibrationFeature.md` + `CalibrationV4/CalibrationSystemV4Feature.md`. |
| `System/Validation/plan/ValidationPresentation.md` | ⚠️ Частично устарело | в шапке описан ранний этап («только первый проверяющий, остальных дописываем»); сейчас работают аналитик, 5 чекеров, синтезатор и 1-проходная перегенерация; нет 6-го чекера, 2-го раунда и пунктуации | Презентация валидации для собственника простым языком: кто проверяет готовый пост, зачем нужны эталоны (64 BEST) и три режима запуска. Детали — в `ValidationPlan.md`, хранение — в `schema.md`. |
| `System/Validation/schema.md` | ⚠️ Частично устарело | колонки `editorText`/`editorDiff`/`decision` удалены из `ValidationRun` миграцией `20261219224500_add_regeneration_run` (перегенерация вынесена в таблицу `RegenerationRun`); пороги вердикта `0.3/0.7`→`0.35/0.75`; `ValidationRun.progress` удалён, добавлен `BestPassport.text` (`UpdatesSystem16.12.26.md`) | Схема БД этапа валидации: `ValidationRun` (`generatedPostId`/`pipelineRunId`, `targetKind`, `inputText`/`inputHash`, JSON `analysis`/`checks`/`summary`, `verdict`), `BestPassport` (`text` + `passports`), `ValidationFiles` (8 промптов); связи с `PipelineRun`/`GeneratedPost`/`Chunk`, enum `Verdict`/`PostType`. Для перегенерации добавлена отдельная таблица `RegenerationRun` (`PeregenerationFeature.md`). |
| `System/Validation/feature/ValidationStepTrackingBackend.md` | ❌ Устарело | миграция `20261216140000_add_validation_run_progress` отменена в тот же день: колонка `ValidationRun.progress` удалена миграцией `20261216192500_drop_validation_progress_add_best_text` | Одноразовая задача бэкенду (16.12.2026) на применение миграции `ValidationRun.progress`. Актуальный механизм инкрементальной записи прямо в `analysis`/`checks` — `System/Calibration/UpdatesSystem16.12.26.md`. |
| `System/Calibration/UpdatesSystem16.12.26.md` | ⚠️ Частично устарело | в сниппете `ValidationRun` (§4) показаны `editorText`/`editorDiff`/`decision` (удалены 19.12 миграцией `20261219224500_add_regeneration_run`); после синтезатора добавлен `computeFinalVerdict` | Техническая заметка по обновлению валидации (16.12.2026): удаление `ValidationRun.progress`, инкрементальная запись через `writeQueue` в `ValidationRun.analysis`/`checks`, `fetchValidationSnapshot` по `validation_step` (`done`), `targetKind="regenerated"`, `BestPassport.text` и бэкфилл 25/25. |
| `System/Validation/AnalyticAgent/plan/AnalyticAgentPlan.md` | ✅ Реализован | `title` убран из входа и паспорта аналитика 20.12 (`PipelineStepsFeature.md`); полный батч по всем 64 BEST — ручной запуск владельца | План главного аналитика валидации реализован (`src/features/validation/`): паспорт текста, кодовые метрики, отдельная таблица `ValidationFiles`, запись `ValidationRun`/`BestPassport`, встройка в `runPipeline` после G7. Заметка — `AnalyticAgent/feature/AnalyticAgentFeature.md`. |
| `System/Validation/AnalyticAgent/feature/AnalyticAgentFeature.md` | ⚠️ Частично устарело | модели устарели (сейчас primary `DeepSeek 1214`, fallback `Inkling`, fallback2 `DeepSeek 1017`, без Qwen); `title?` удалён из входа и паспорта (`Validation_Analyst_Prompt` v6, 20.12); `ANALYST_MAX_TOKENS` 32000→96000; `runValidation` расширен 5 чекерами и синтезатором; добавлены `resolveQuoteWithSpan`/`resolveAt` (V1/V4) | Техническая заметка главного аналитика валидации (Shadow): паспорт текста, кодовые метрики, строгая валидация цитат и добор чисел, `claims[].id`, persist `ValidationRun`/`BestPassport`, батч BEST. Код — `src/features/validation/`. |
| `System/Validation/SubAgents/GroundednessAgent/GroundednessFeature.md` | ⚠️ Частично устарело | LLM больше не выставляет `score` (считает код, v1.5); работает параллельно в x2-ансамбле со слотом B `groundedness_ensemble_b` (`Inkling`) и Span-Overlap дедупом (V1–V4); промпт обновлён и пересижен в V4 (без `suspicious[]`) | Фича первого чекера валидации `groundedness`: сверка `claims[]` с бандлом, полный Safety-Union, `HARD_CHECKERS`, запись в `ValidationRun.checks`. Код — `Validation/steps/checkers/groundedness/`. Актуальные изменения x2/V1–V4 — `CalibrationV4/CalibrationSystemV4Feature.md`. |
| `System/Validation/SubAgents/ComplianceAgent/ComplianceFeature.md` | ⚠️ Частично устарело | запуск не последовательный, а параллельный в x2-ансамбле (`validation_ensemble_b`); LLM не ставит `score`; введён High-Only Safety-Union (`HIGH_ONLY_SAFETY_SINGLE_CHECKERS`, V2); добавлен условный `suspicious[]` (V3/V4); промпт пересижен и прогнан на BEST/SLOP в V1–V4 | Фича второго чекера валидации `compliance` (hard-чекер): красные линии `GUARDRAILS` §1, system из 3 частей (base + полный `GUARDRAILS` + специфичный), без бандла. Код — `Validation/steps/checkers/compliance/`. |
| `System/Validation/SubAgents/VoiceToneAgent/VoiceToneAgentPlan.md` | ✅ Реализован | сид промпта и живые прогоны BEST/SLOP выполнены в рамках Calibration V1–V4; LLM-score заменён кодовым (v1.5) | План третьего чекера валидации `voice_tone` (warn-only, 9 групп маркеров в дистиллированном промпте `Validation_Voice_Tone_Prompt`) реализован в `steps/checkers/voice-tone/`. |
| `System/Validation/SubAgents/VoiceToneAgent/VoiceToneFeature.md` | ⚠️ Частично устарело | запуск параллельный в x2-ансамбле (не последовательный); LLM не ставит `score`; добавлен условный `suspicious[]` (V3/V4); промпт обновлён (`SAFE HARBORS`, тест казёнщины, веб-термины), пересижен и прогнан на BEST/SLOP в V1–V4 | Фича третьего чекера валидации `voice_tone` (warn-only): 9 групп маркеров тона в одном промпте, system из 2 частей (base + специфичный), без бандла и заголовка. Код — `Validation/steps/checkers/voice-tone/`. |
| `System/Validation/SubAgents/AiTellsAgent/AiTellsAgentPlan.md` | ✅ Реализован | реестр расширен с 20 (`M01–M20`) до 22 маркеров (`М01–М22`, V3); LLM-score заменён кодовым (v1.5); промпт пересижен в V4 | План четвёртого чекера валидации `ai_tells` (признаки машинного письма) реализован в `steps/checkers/ai-tells/`. |
| `System/Validation/SubAgents/AiTellsAgent/AiTellsFeature.md` | ⚠️ Частично устарело | маркеров уже 22 (`М01–М22`, не 20); LLM не ставит `score`; запуск параллельный в x2-ансамбле (с эскалацией `medium+medium→high`, `ai_tells` — hard-чекер); условный `suspicious[]`; промпт пересижен в V4 (не v3) | Фича четвёртого чекера валидации `ai_tells`: признаки машинного письма `М01–М22`, system из 2 частей, без бандла и заголовка. Код — `Validation/steps/checkers/ai-tells/`. |
| `System/Validation/SubAgents/StructureAgent/StructureAgentPlan.md` | ✅ Реализован | сид промпта и живые прогоны BEST/SLOP выполнены в рамках Calibration V1–V4; LLM-score заменён кодовым (v1.5), промпт сокращён и доработан в V2–V4 | План пятого чекера валидации `structure` (8 маркеров С01–С08, `STRUCTURE_MAX_TOKENS = 64000`, полный паспорт) реализован в `steps/checkers/structure/`. |
| `System/Validation/SubAgents/StructureAgent/StructureFeature.md` | ⚠️ Частично устарело | запуск параллельный в x2-ансамбле (не последовательный); добавлен условный `suspicious[]` (V4); промпт доработан (`С04`, развод §1.2/С02, `SAFE HARBORS`), пересижен и прогнан на BEST/SLOP в V1–V4 | Фича пятого чекера валидации `structure` (warn-only): 8 маркеров С01–С08, 15 композиционных исключений, `STRUCTURE_MAX_TOKENS = 64000`, тело + полный паспорт. Код — `Validation/steps/checkers/structure/`. |
| `System/Validation/SubAgents/SynthesizerAgent/SynthesizerAgentPlan.md` | ✅ Реализован | живые контрольные прогоны выполнены в V4 (`ValidationAudit4.md`, 18.12); `ValidationRun.progress` удалён, добавлены `computeFinalVerdict` после синтезатора и `agreedByBoth` (19.12) | План агента-синтезатора валидации `synthesizer` реализован в `steps/synthesizer/`: пре-сортировка по `[Pn]`/`charStart`, Loss-Check 100%, запрет дропа `groundedness`, fast-path 0/1 и fallback (`degraded: true`). |
| `System/Validation/SubAgents/SynthesizerAgent/SynthesizerFeature.md` | ⚠️ Частично устарело | `ValidationRun.progress`/`updateValidationRunProgress` удалены 16.12; вердикт считается ПОСЛЕ синтезатора (`computeFinalVerdict`, V1); добавлены `resolveQuoteWithSpan` + фикс `locateQuote` (V4) и кодовый проброс `agreedByBoth` (`PeregenerationFeature.md`, 19.12); удалена метка `[Модель B]: ` и выполнен живой прогон (V4, 18.12) | Фича агента-синтезатора валидации `synthesizer`: сводка замечаний 5 чекеров в `ValidationRun.summary` с программным Loss-Check, fast-path 0/1 и кодовым fallback. Код — `Validation/steps/synthesizer/`. |
| `System/Calibration/CalibrationV1/ValidationCalibrationPlan.md` | ✅ Реализован | — (код, промпты, пересид `ValidationFiles` и контрольные прогоны `BEST`/`SLOP` выполнены в рамках V1–V4) | План калибровки и рефакторинга этапа валидации V1 (17.12.2026): SSE-стриминг OpenRouter (`src/shared/lib/llm/`), `resolveQuoteWithSpan`, удаление x1-режима, Span-Overlap дедуп, `computeFinalVerdict`, изоморфный `shared/lib/validation/verdict.ts` и переработка промптов. |
| `System/Calibration/CalibrationV1/ValidationCalibrationFeature.md` | ⚠️ Частично устарело | `LARGE_INPUT_STREAM_TTFT_MS` 60s удалён в V4 (единый TTFT 45s); `suspicious[]` убран из `groundedness` и сделан условным (V4); удалена метка `[Модель B]: ` и выполнен пересид `ValidationFiles` (V4); в `shared/lib/llm/` добавлены `content`-детектор циклов, `finish_reason="length"`, `PROVIDER_MAX_TOKENS_CAP` и профиль `Gemini` | Техническая заметка калибровки валидации (V1–V3) и единого SSE-транспорта OpenRouter (`src/shared/lib/llm/`): TTFT/Idle, `ReasoningLoopDetector`, `MODEL_PROVIDER_MAX_ATTEMPTS = 2`, 1-based `[Pn]`/`resolveQuoteWithSpan`, боевой x2-раннер со Span-Overlap (`dedup.ts`), калиброванный `score.ts`/`verdict.ts` (`0.75`/`0.35`, `low = −0.08`). Актуальная дельта V4 — `CalibrationV4/CalibrationSystemV4Feature.md`. |
| `System/Calibration/CalibrationV2/ValidationAudit2.md` | ✅ Актуально | — | Корневой аудит этапа валидации после системного прогона R3 (17.12.2026): разбор 6 системных причин перекосов и приоритизированный план системных правок без подгонки под фразы `BEST`. |
| `System/Calibration/CalibrationV2/ValidationCalibrationPlanV2.md` | ✅ Реализован | — (High-Only Safety-Union `HIGH_ONLY_SAFETY_SINGLE_CHECKERS = ["compliance"]` в `validation.config.ts`/`dedup.ts`, общий блок `SAFE HARBORS` и правки 4 промптов реализованы, пересижены в V4 и проверены в `ValidationAudit3.md`/`ValidationAudit4.md`) | План калибровки этапа валидации V2 (17.12.2026) по итогам `ValidationAudit2.md` и слепого `SLOP`-бенчмарка: High-Only Safety-Union для `compliance`, единый слой `SAFE HARBORS` в `Validation_SubAgents_Base_Prompt.md`, точечная доводка `ai_tells`/`compliance`/`voice_tone`/`structure`. |
| `System/Calibration/CalibrationV3/ValidationAudit3.md` | ✅ Актуально | — | Контрольный двусторонний аудит этапа валидации после V2-правок и `ReasoningLoopDetector` (17.12.2026): прогон 5 проблемных `BEST` и 5 худших `SLOP` (Recall 95.7%), разбор транспортного каскада на GLM и оставшихся мелочей. |
| `System/Calibration/CalibrationV3/ValidationCalibrationPlanV3.md` | ✅ Реализован | — (код и 7 промптов реализованы, пересид `ValidationFiles` и живые прогоны выполнены в V4) | План калибровки этапа валидации V3 (17.12.2026): `MODEL_PROVIDER_MAX_ATTEMPTS` `3→2`, пороги `0.75`/`0.35`, шаг `low = −0.08` (пол `0.50`/`0.40`), проброс `suspicious[]`, баланс «цены пропуска» в базовом промпте, расширение `ai_tells` до `М01–М22`. |
| `System/Calibration/CalibrationV3/CalibrationSystemV3Feature.md` | ⚠️ Частично устарело | в V4 `passport.suspicious[]` удалён из `groundedness` и сделан условным (скрыт при пустом) у остальных 4 чекеров; промпты пересижены в `ValidationFiles` (18.12) | Техническая заметка калибровки валидации V3 (17.12.2026): `MODEL_PROVIDER_MAX_ATTEMPTS = 2`, изоморфные пороги `0.75`/`0.35`, `low = −0.08` с полами `0.50`/`0.40`, диапазон `М01–М22` в `ai-tells`. Актуальная дельта V4 — `CalibrationV4/CalibrationSystemV4Feature.md`. |
| `System/Calibration/CalibrationV4/ValidationCalibrationPlanV4.md` | ✅ Реализован | — (код, промпты и пересид `ValidationFiles` выполнены; контрольный живой прогон подтверждён в `ValidationAudit4.md`) | План калибровки этапа валидации V4 (18.12.2026): условный `suspicious[]` (без `groundedness`), внутрислотовый дедуп в `dedup.ts` без `[Модель B]: `, фикс P1-привязки цитат/абзацев, `content`-детектор циклов + единый TTFT `45s`, витринный средний `score` в UI. |
| `System/Calibration/CalibrationV4/CalibrationSystemV4Feature.md` | ✅ Актуально | — | Актуальная техническая заметка калибровки валидации V4 (18.12.2026): условный `suspicious[]`, внутрислотовый `dedupWithinSlot` и нейтральный разделитель `"\n\n---\n\n"`, фикс P1 привязки цитат и фактических абзацев, `content`-детектор циклов и `contentStarted` в `openrouter.ts`, единый TTFT `45s`, `computeAverageCheckerScore` в `ValidationBlock.tsx`, пересиженные версии `ValidationFiles`. |
| `System/Calibration/CalibrationV4/ValidationAudit4.md` | ✅ Актуально | — | Контрольный аудит V4 + первый живой прогон с `synthesizer` и `computeFinalVerdict` (18.12.2026) на 5 `BEST` и 4 `SLOP` (19/19 = 100% Recall, 0 ERR, 0 деградаций, −48% шума, фиксация 404 на `relace/fp4`). |
| `System/Peregeneration/plan/PeregenerationPlan.md` | ✅ Реализован | — (код `src/features/regeneration/`, миграция `20261219224500_add_regeneration_run`, `agreedByBoth`, встройка в пайплайн/API/UI/`/compare`, промпт `Regeneration_Prompt` v1 и unit-тесты реализованы; актуальный порядок шагов с `title` после `Regeneration` — `PipelineStepsFeature.md`) | План реализации отдельного этапа перегенерации (`src/features/regeneration/`, 19.12.2026): таблица `RegenerationRun`, удаление `editorText`/`editorDiff`/`decision` из `ValidationRun`, `agreedByBoth`, кейс `regenerator` (с поддержкой `Gemini`), `Regeneration_Prompt`, 3 `BEST`, режим `surgical`/`deep`, XML `<regenerated_post>`, 4 Pre-Flight Guards, поабзацный LCS-diff, `GET /api/regeneration`, `RegenerationBlock` и `/compare`. |
| `System/Peregeneration/feature/PeregenerationFeature.md` | ⚠️ Частично устарело | в §4.9/§5 `regeneration` стоит сразу перед `final` и событие `regenerated` активирует `final` — с 20.12 между ними вставлен шаг `title` (`STEP_ORDER: … → regeneration → title → final`, `PipelineStepsFeature.md`) | Техническая заметка реализованного этапа перегенерации (`src/features/regeneration/`, 19.12.2026): контракты и DI, проброс `agreedByBoth`, загрузчики (`Regeneration_Prompt` v1 + `GUARDRAILS` + 3 `BEST`), `surgical`/`deep` и условная подача бандла/якоря, 128k лимит и профиль `Gemini`, парсер `<regenerated_post>`, 4 Pre-Flight гварда (`Number-Lock`), LCS-diff + дельта `antiCount`, таблица `RegenerationRun`, API `GET /api/regeneration`, `RegenerationBlock` и `/compare`. |
| `System/Punctuation/feature/PunctuationFeature.md` | ✅ Актуально | — | Техническая заметка самостоятельного подстраховочного этапа орфографии, пунктуации и типографики (`src/features/punctuation/`, 20.12.2026): идемпотентный микро-проход пробелов, stateful-ретраи Span-Edit JSON (порог 30%), гварды (`dash-guard`, `word-guard`, `Number-Lock`, локальность Левенштейна), скоринг `clean`/`done`/`failed`, `PunctuationRun` без дублирования текста, `GET /api/punctuation`, SSE `punctuated`, `PunctuationBlock` и реконструкция в `/compare`. |
| `System/SystemFiles/plan/RefactoringSystemFilesPlan.md` | ✅ Реализован | — (код, 14 промпт-файлов, пересид `PromptGenerationsFiles` и тесты выполнены; контрольные живые прогоны — за владельцем) | План рефакторинга системных файлов и этапа генерации G1–G5 (19.12.2026): SRP-чистка 14 промпт-файлов, отцепление 4 файлов из Body и `biomarkers` из Title, KV-кэш порядок `02..07 → 00 → 01 → 09` без `08`, `DRAFTS_MAX_TOKENS=164000`, `finish_reason==="length"`, `t=0.7/0.85/0.95`, строгий `resolveWinner`, фиксы `cleaner/guard.ts` и `llm.ts`, замена `relace/fp4`→`pareto-inference/nvfp4`. |
| `System/SystemFiles/plan/RefactoringSystemFilesFeature.md` | ⚠️ Частично устарело | в §2/§3/§4.3/§5 `runGeneration` включает `G6: generateTitle` и `makeChat` (`case: "title"`) — с 20.12 шаг `title` вынесен из `runGeneration` в `runPipeline` после `Regeneration` (`PipelineStepsFeature.md`) | Техническая заметка рефакторинга системных промпт-файлов и этапа генерации G1–G5 (19.12.2026): отцепление 4 файлов из `SECTION_SOURCES` и `biomarkers` из Title, KV-кэш порядок `02..07 → 00 → 01 → 09` без `08`, вынос приоритета `GUARDRAILS` в `roleSection`, `DRAFTS_MAX_TOKENS=164000` + `PROVIDER_MAX_TOKENS_CAP`, `finish_reason==="length"`, `t=0.7/0.85/0.95` и правки `DRAFT_ANGLES`, строгий одноцифровой `resolveWinner`, фиксы `cleaner/guard.ts` и `llm.ts`, замена `relace/fp4` → `pareto-inference/nvfp4`, сокращение статики (Body −28.3%, Title −25.0%) и пересид 14 файлов в `PromptGenerationsFiles`. |
| `System/Learning/feature/BeforeLearningFeature.md` | ✅ Актуально | — | Техническая заметка Этапа 0 (`BeforeLearning`, 25.12.2026, актуализирована 26.12.2026): финал в `PipelineRun` (`finalTitle`/`finalBody`) + чистка `Post`; единый `StepCostsMap` (плоский `ValidationRun.costs` без `slots A/B`) и единый `StepErrorEntry` без дублирования (`PipelineRun` vs автономный `ValidationRun`, `ValidationTargetKind` с `regenerated`), Вариант А строгости, `DraftJudge.winnerAngleId`/`winnerInstruction`, `zombie-guard.ts`; `PromptRevision` и зеркальная раскладка 32 `.md`-промптов (`Info_ForGeneration/{generation,validation}/*`), `promptSnapshot`, полное удаление поля `format`, централизованные выборочные ретраи БД (`db-retry.ts` + настроенный `pg.Pool`/`$extends`) и серверный слой `src/features/analytics/`. |

### Plan-only зоны и Prompt (кода нет — только спеки, в каждой шапка-баннер)

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Metrics/plan/MetricsPlan.md` | 📋 План не реализован | 17 метрик в коде нет (только eval-шкалы 0–3) | 17 метрик: формулы/пороги/веса. В коде только retrieval-eval (4 шкалы 0–3); имён метрик спеки в `src/` нет. |
| `System/Learning/plan/LearningPlan.md` | ⚠️ Частично реализован | Этап 0 (`BeforeLearning`) реализован; Этапы 1–6 (`prisma.post/rule/weight/episode`) в коде не используются | Мастер-карта системы самообучения и редакционного контура (актуализирована 26.12.2026): 7 подэтапов (`00..06`, `Depletion` и `Cron` разделены), 32 промпт-файла (23+9), 3 кандидата сета в `PipelineRun` → в `Post` попадает только 1 утверждённый победитель (+ ссылки на отброшенных в `ReviewSet`/`Episode`). |
| `System/Learning/plan/00-BeforeLearning/BeforeLearningPlan.md` | ✅ Реализован | 5 новых `.md`-файлов вместо 8 (`Body_Base_Prompt`/`Title_Base_Prompt` объединены по `## role`/`## output`, режимы регенерации в `Regeneration_Prompt`, всего 32 файла); `maybeSweepStaleRuns` вызывается в `analytics` перед чтением | Этап 0 (`BeforeLearning`, 25.12.2026): запись финала пайплайна (`finalTitle`/`finalBody`) в `PipelineRun` + чистка схемы `Post` миграцией (без записи из `runPipeline`); честные раздельные `costs` и `stepErrors` в `PipelineRun` (7 шагов) и автономном `ValidationRun` (7 подэтапов + `durationMs`) без дублирования, `DraftJudge.winnerAngleId`, `AbortSignal`/Stale Sweep; вынос базовых промптов + `PromptRevision` (`activeRevisionId`, `contentHash`, `baseVersion`, `switchEvents`, `MAX+1`), `PipelineRun.promptSnapshot` (удаление `PromptFileUsage`), индексы и серверные агрегации. Реализация — `System/Learning/feature/BeforeLearningFeature.md`. |
| `System/Learning/plan/00-BeforeLearning/BeforeLearningNavigationPlan.md` | ✅ Реализован | — (фактическая реализация зафиксирована в `System/Learning/feature/BeforeLearningFeature.md`) | Парный навигатор реализации Этапа 0 (`BeforeLearning`, 25.12.2026): карта затрагиваемых файлов по трекам (Трек 0/1/2 + стыковка), ссылка на `PROJECT_MAP.md` и `DB_MIGRATIONS.md`, сквозные flow без готового кода, правила переиспользования FSD, организация типов/конфигов/комментариев и минимальный чек-лист тестирования. |
| `System/Learning/plan/00-BeforeLearning/BeforeLearningRefactoringPlan.md` | ✅ Реализован | — (код, миграции `20261226160500_before_learning_refactoring` и `20261226164500_drop_duplicate_step_cost_columns`, перенос 32 `.md`-файлов + `PRODUCT_FACTS.md`, пересид `Title_Base_Prompt`/`Validation_Structure_Prompt`, `db-retry.ts`/`prisma.ts` и описание реализации в `BeforeLearningRefactoringFeature.md` выполнены 26.12.2026) | План рефакторинга Этапа 0 (`BeforeLearning`, 26.12.2026): убрать `slots A/B` из `ValidationRun.costs`, унифицировать `step-errors.ts` (`StepErrorEntry`), добавить `regenerated` в `ValidationTargetKind`, разложить 32 `.md`-промпта зеркально БД, добавить централизованные выборочные ретраи БД + `pg.Pool` и полностью удалить мёртвое поле `format` (БД, чанкинг, retrieval, пайплайн, промпты). |
| `System/Learning/plan/00-BeforeLearning/BeforeLearningRefactoringFeature.md` | ✅ Актуально | — | Техническая заметка рефакторинга Этапа 0 и устранения дублирования `cost` (26.12.2026): плоский `ValidationRun.costs` без `slots A/B`, единый `StepErrorEntry`, `ValidationTargetKind.regenerated`, зеркальная раскладка 32 `.md`-промптов, `db-retry.ts`/`pg.Pool`/`$extends`, удаление `format`, миграция `20261226164500_drop_duplicate_step_cost_columns` (`EvalRun`/`RegenerationRun`/`PunctuationRun` без `cost`), удаление `cost` из `ValidationRun.{analysis,checks,summary}` (`summaryForDb`) и строгое чтение из `ValidationRun.costs` без fallback. |
| `System/Learning/plan/01-FrontendSplitAndAuth/FrontendSplitAndAuthPlan.md` | 📋 План не реализован | — (план архитектуры и потоков данных; кода нет) | Этап 1 (актуализирован 26.12.2026): разделение фронтенда на Dev (`/dev`, `/dev/compare`, актуальные контракты `/api/runs`, `/api/pipeline/run`, `/api/validation`, `/api/summarize` + пометка про обновление клиента `runs.ts`/`LoadRunsDialog`/`ComparePicker`) и User Studio (`/studio/posts`, `/studio/stats`, `/studio/learning`), auth-конфиг, `HttpOnly` cookie 30 дней, `src/proxy.ts` + `requireDevSession()`, `ThemeToggle` в `src/shared/components/`. |
| `System/Learning/plan/02-Statistics/StatisticsPlan.md` | ⚠️ Частично реализован | Подэтап 2A реализован (27.12.2026); Подэтап 2B (`StatisticsPlanB.md`) ещё не реализован | Обзор Этапа 2 (обновлён 27.12.2026): карта разделения на 2 последовательных плана (`2A` фундамент телеметрии без legacy-адаптеров → `2B` роллапы, снапшоты, API, `localStorage`-кэш и живой UI в 3 режимах). |
| `System/Learning/plan/02-Statistics/StatisticsPlanA.md` | ✅ Реализован | — (код, миграция `20261227221500_add_prompt_config_hash`, правки аудита, чистка legacy-адаптеров и тесты выполнены 27.12.2026; описание — `StatisticsPlanAFeature.md`) | План реализации 2A (27.12.2026): удаление legacy-адаптеров `costs`/`stepErrors`, единый справочник `ErrorCode`/`ERROR_CATALOG` (`src/shared/lib/error-codes`), обязательный `StepErrorEntry.code`, строгая тройная стоимость `cost/goodCost/wastedCost` на 7 шагах пайплайна (вкл. 2 вызова `judge`, stateful-раунды `cleaner`/`punctuation`) и 7 подэтапах валидации, колонка `PipelineRun.promptConfigHash`. |
| `System/Learning/plan/02-Statistics/StatisticsPlanAFeature.md` | ✅ Актуально | — | Техническая заметка реализованного Подэтапа 2A (27.12.2026): справочник из 17 кодов ошибок (`src/shared/lib/error-codes/`), строгий `StepErrorEntry.code`, строгая тройная стоимость `cost/goodCost/wastedCost` на 14 платных шагах (`src/shared/lib/costs.ts`), `PipelineRun.promptConfigHash` (`20261227221500_add_prompt_config_hash`) и чистка legacy-адаптеров чтения прогонов. |
| `System/Learning/plan/02-Statistics/StatisticsPlanB.md` | 📋 План не реализован | — (план реализации Подэтапа 2B для исполнителя; кода нет; макет `src/features/studio/ui/stats/` на моках готов) | План реализации 2B (27.12.2026): `StatsDailyRollup` + `StatsSyncState` со снапшотами `inventorySnapshot`/`promptRevisionsSnapshot`, ленивый `updateStatistics()` по точному равенству Watermark + Dirty-Bucket Recompute, серверный модуль `src/features/statistics/`, `requireStudioSession()`, API `/api/studio/stats/*`, `localStorage`-кэш по `syncToken`, живой UI (`Cron` подробно / `Dev` подробно + `calibration` / `Общий` кратко) с якорной навигацией, диаграммами, `%` побед инструкций `DraftJudge`, `%` долей расходов по этапам, раздельными ошибками `Pipeline` vs `Validation` и радаром моделей. |
| `System/Learning/plan/03-EditorialWorkspace/EditorialWorkspacePlan.md` | 📋 План не реализован | — (план архитектуры и потоков данных; кода нет) | Этап 3 (актуализирован 26.12.2026): вкладка «Посты» — 3 кандидата сета живут в `PipelineRun` (`ReviewSet`), слепое ранжирование 1-2-3 + `Reject All`, в `Post` попадает только 1 утверждённый победитель (`PostReviewStatus`: `pending_review \| approved \| rejected`), ссылки на отброшенных в `ReviewSet`/`Episode`, копирование `PipelineRun.promptSnapshot`, зональный `diff` и пометка по недостающим полям миграции. |
| `System/Learning/plan/04-Depletion/DepletionPlan.md` | 📋 План не реализован | — (поля `Chunk.depletion/facts/factEmbeddings/factsUsed/bundleHits/cooldownUntil`, `RunSource.cron` и индексы готовы) | Этап 4 (выделен 26.12.2026): учёт износа ядра (`case`/`knowledge`) по фактам (векторы + LLM в серой зоне) и штрафу `bundleHits` (0.03, кап 0.30); связка «баланс `Chunk.depletion` + выписка `ChunkDepletionLedger` + `reconcile`»; Вариант А (`SUM / 3`) через чистый `overlay` в `retrieval` (без `LEFT JOIN`); `Reject All` с `soft-cooldown`; `cooldown` для `fact`/`swipe`. |
| `System/Learning/plan/05-Cron/CronPlan.md` | 📋 План не реализован | — (`RunSource.cron`, флаги CLI и `zombie-guard.ts` готовы в Этапе 0) | Этап 5 (выделен 26.12.2026): недельный крон 7×3 — чередование пилларов, pre-allocation якорей до LLM, подбор 3 близких карточек / мульти-модельные сеты, строго последовательный идемпотентный воркер (`concurrency = 1`), `PipelineRun` + `ReviewSet` (`Post` создаётся только на Этапе 3). |
| `System/Learning/plan/06-SelfLearningEngine/SelfLearningEnginePlan.md` | 📋 План не реализован | — (план архитектуры; `PromptRevision`/`prompt-service.ts`, `ValidationRun.postId`, `human_final`, `winnerAngleId`, `isHumanFinal` готовы в Этапе 0) | Этап 6 (актуализирован 26.12.2026): движок самообучения и вкладка «Самообучение» — 4 канала (`BEST isHumanFinal=true`, `Weight` + `DraftJudge.winnerAngleId`, `Rule`, автоподбивка 32 промптов через `updatePrompt`/`rollbackPrompt` по указателю `activeRevisionId` + `switchEvents`). |
| `System/Learning/plan/LearningPresentation.md` | 📋 План не реализован | кодом не поддержана (актуализирована 26.12.2026 под недельный цикл 7×3, ранжирование 1-2-3, `PipelineRun → Post` и 4 канала обучения) | Презентация системы самообучения простыми словами; соответствует `LearningPlan.md`. |
| `System/Accounting/plan/AccountingPlan.md` | 📋 План не реализован | учёта нет; `depletion` только читается, не инкрементится | Учёт после человека + 3 поста/день, износ knowledge/case. Учёта нет (`accounting` в `src/` — 0, `depletion` только читается/инициализируется). |
| `System/Prompt/plan/PromptPlan.md` | ⚠️ Частично реализован | самокритика и 17 метрик не реализованы; пустая секция `08` удалена, порядок секций перестроен в `02..07 → 00 → 01 → 09` (19.12) | Промпт-бук 00..09 (ранняя спека). Секции материализовались в generation assemble (ныне 9 секций без `08`), самокритика/17 метрик — нет; `src/prompts/index.ts` — заглушка. |

## 10. Корень, сырьё и артефакты

### Служебное / ТЗ

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `DB_MIGRATIONS.md` | Служебное | ⚠️ Частично устарело | скрипты `db:migrate`/`db:push` в `package.json` описывают нерабочий для пулера путь (CLI висит) — рабочий путь только ручной из §3 документа; прямой зависимости от кода нет, сверено с `src/db/prisma.ts` (`PrismaPg`+`pg.Pool`) и `prisma7.config.ts` (`DATABASE_URL` как есть, пулер 6543, `sslmode`) | Инструкция по БД/миграциям для агентов: приложение ходит через `@prisma/adapter-pg`, Prisma CLI по пулеру 6543 висит (`prepared statement "s1" already exists`, с `pgbouncer=true` — shadow-БД), прямой `:5432` недоступен (P1001); рабочий протокол — SQL миграции локально (`migrate diff`) → применение через `pg` в транзакции → регистрация в `_prisma_migrations` → `generate` + смок-тест. Читать до первой команды к БД. |
| `models.md` | Служебное | ⚠️ Частично устарело | в тексте сносок остались «живых прогонов `compliance`/`voice_tone`/`structure` не было» и «`structure` не засижен»; в заголовке DeepSeek 1214 не указан `regenerator`; в списке обёрток — реэкспорт `BodyGeneration/lib/openrouter.ts` вместо `shared/lib/llm/openrouter.ts` | Реестр OpenRouter per-case (обновлено 19.12.2026): все 16 кейсов (`MODEL_REGISTRY`), включая `groundedness_ensemble_b`, `validation_ensemble_b`, `synthesizer`, `regenerator`; GLM на `wafer/us → pareto-inference/nvfp4`; профиль прогона `Base \| Gemini` (4 кейса: `drafts`, `analyst`, `synthesizer`, `regenerator`). Источник в коде — `src/config/model-registry.ts`. |
| `TZ/brief.md` | План/TЗ | ⚠️ Частично устарело | обучение по правкам/отмена правила не реализованы (Learning — plan-only) | Задание разработчику: рабочее место копирайтера, обучение по правкам, отмена правила. Как спецификация частично не реализована (Learning — plan-only, см. §9). |
| `TZ/README.md` | Служебное | ❌ Устарело | Python-шаблон и ссылки `rag-guide.md`/`extras/…` — файлов нет | Стартовый README (Python/contentgen-шаблон, `uv sync`, Anthropic) — против фактического TS-стека; внутренние ссылки (`rag-guide.md`, `extras/…`, `materials/sources.json`) в репозитории отсутствуют. |

### Сырьё чанкинга — `Facts:Case:Best/` (пути читают чанкеры; без изменений)

| Файл | Тип | Актуальность/реализация | Что устарело | Куда нарезается |
|---|---|---|---|---|
| `Facts:Case:Best/Knowledge/KNOWLEDGE.md` | Контент | 📦 Сырьё/промпт в коде | — | `knowledge` (читатель — `knowledge/config.ts` KNOWLEDGE_PATH; на диске 3 чанка `KNOWLEDGE.md` + 6 `KNOWLEDGE2.md` = 9, ручная нарезка без overlap). |
| `Facts:Case:Best/Knowledge/KNOWLEDGE2.md` | Контент | 📦 Сырьё/промпт в коде | — | `knowledge` (второй источник, multi-label pillar 1–3; диспетчер `knowledge2`). |
| `Facts:Case:Best/CASE.md` | Контент | 📦 Сырьё/промпт в коде | — | `case` (68 чанков на диске, полный износ + cooldown; читатель — `case/config.ts`). |
| `Facts:Case:Best/FACTS.md` | Контент | 📦 Сырьё/промпт в коде | — | `fact` (F-0001…0071; читатель — `fact/chunk.ts`). |
| `Facts:Case:Best/BEST.md` | Контент | 📦 Сырьё/промпт в коде | — | `best` (64 эталона на диске, бывш. voice; читатель — `best/config.ts`). |
| `Facts:Case:Best/SWIPES.md` | Контент | 📦 Сырьё/промпт в коде | — | `swipe` (56 шаблонов; читатель — `swipe/config.ts`). |
| `Facts:Case:Best/AUDIENCE.md` | Контент | 📦 Сырьё/промпт в коде | — | `audience` (банк языка 40–65, 7 страхов; читатель — `audience/config.ts`). |
| `Facts:Case:Best/TOPICS.md` | Контент | 📦 Сырьё/промпт в коде | — | Справочник тем для `knowledge.topic` (`knowledge/config.ts` TOPIC_REFERENCE_PATH); отцеплен от Body `SECTION_SOURCES` и убран из `seed-prompt-files.ts`. |
| `Facts:Case:Best/PRODUCT_FACTS.md` | Контент | 📦 Сырьё/промпт в коде | — | Источник чанкинга `fact` (`fact/chunk.ts`); перенесён из `Info_ForGeneration/` 26.12.2026. |

### Промпты/правила — `Info_ForGeneration/` (зеркально БД; 23 `generation/*` + 9 `validation/*`)

Сид-списки (единый реестр `src/features/prompts/config/prompt-files.config.ts`, 32 файла): `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` (23 файла → `PromptGenerationsFiles`, `Info_ForGeneration/generation/*`) и `src/features/validation/scripts/seed-validation-files.ts` (9 файлов → `ValidationFiles`, `Info_ForGeneration/validation/*`).

| Файл | Тип | Актуальность/реализация | Что устарело | Сидится |
|---|---|---|---|---|
| `Info_ForGeneration/generation/core/PILLARS.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | да (4 пиллара + примеры стиля; сидится `seed-prompt-files.ts`) |
| `Info_ForGeneration/generation/core/VOICE.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | да (голос автора и ориентиры подачи; сидится `seed-prompt-files.ts`) |
| `Info_ForGeneration/generation/core/GUARDRAILS.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | да (жёсткие запреты; сидится `seed-prompt-files.ts`) |
| `Info_ForGeneration/generation/core/STANDARD.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | да (стандарты оформления; сидится `seed-prompt-files.ts`) |
| `Info_ForGeneration/generation/core/LESSONS.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (7 канонических правил L1–L7) |
| `Info_ForGeneration/generation/core/VOICE_FINGERPRINT.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (голос, 18 правил) |
| `Info_ForGeneration/generation/core/STYLE_TRANSLATION.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (словарь AI→Пузат) |
| `Info_ForGeneration/generation/body/Body_Base_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, секции `## role` и `## output` для Body G1, плейсхолдеры `{{pillar}}`/`{{description}}`) |
| `Info_ForGeneration/generation/body/Draft_Angles.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, JSON-пул 6 углов подачи для `generateDrafts` G3, валидируется Zod) |
| `Info_ForGeneration/generation/cleaner/Generation_Cleaner_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, cleaner G2, SEARCH/REPLACE, read-only якорь) |
| `Info_ForGeneration/generation/judge/Judge_Base_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, системный промпт слепого судьи черновиков G5) |
| `Info_ForGeneration/generation/judge/Generation_Judge_Rules.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (судья G5, 10 правил — анти-стерильность, живость/анти-хроника, исключения AI-паттернов) |
| `Info_ForGeneration/generation/title/Title_Base_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles` v2, секции `## role` и `## output` для Title, плейсхолдеры `{{maxChars}}`/`{{pillar}}`/`{{topic}}`, без `{{format}}`) |
| `Info_ForGeneration/generation/title/title-examples.md` | Контент | 📦 Сырьё/промпт в коде | — | да (`titleParser.ts` `DEFAULT_OUT` синхронизирован с этим путём) |
| `Info_ForGeneration/generation/title/SKILL(Title_generation).md` | Промпт | 📦 Сырьё/промпт в коде | — | да (title-скилл) |
| `Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, перегенератор после валидации, 1 проход, `surgical`/`deep`, XML `<regenerated_post>`) |
| `Info_ForGeneration/generation/punctuation/Punctuation_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`PromptGenerationsFiles`, корректор орфографии, пунктуации и типографики) |
| `Info_ForGeneration/generation/markers/biomarkers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (био-маркеры для Body секции `07` и словаря regex-маркеров) |
| `Info_ForGeneration/generation/markers/emotional_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (эмоциональные маркеры; словарь regex-маркеров) |
| `Info_ForGeneration/generation/markers/fear_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (словарь regex-маркеров закрытия 7 страхов; читается из БД через `marker-dicts.ts`) |
| `Info_ForGeneration/generation/markers/anti_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (анти-маркеры; словарь regex; также статика title) |
| `Info_ForGeneration/generation/skills/SKILL.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (Humanizer v4) |
| `Info_ForGeneration/generation/skills/copy-writing-principles.md` | Промпт | 📦 Сырьё/промпт в коде | — | да |
| `Info_ForGeneration/validation/eval/Eval_Judge_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, системный промпт EvalKit, плейсхолдер `{{promptVersion}}`; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_SubAgents_Base_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, общий базовый промпт 5 чекеров, `SAFE HARBORS`, шкала `Severity`; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Analyst_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, главный аналитик валидации; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Groundedness_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, чекер `groundedness`, сверка `claims[]` с бандлом; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Compliance_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, чекер `compliance`, красные линии `GUARDRAILS` §1; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Voice_Tone_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, чекер `voice_tone`, 9 групп маркеров тона; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_AI_Tells_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, чекер `ai_tells`, 22 маркера `М01–М22`; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Structure_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles` v2, чекер `structure`, 8 маркеров `С01–С08`, без упоминания `format`; сид — `seed-validation-files.ts`) |
| `Info_ForGeneration/validation/Validation_Synthesizer_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (`ValidationFiles`, синтезатор замечаний 5 чекеров, Loss-Check `sourceIds[]`; сид — `seed-validation-files.ts`) |

### Данные для ручной чистки промптов

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Generation/data/CleanedPromptsData.md` | Данные | 📦 Сырьё/промпт в коде | — | Unified-диффы всех правок cleaner (G1 assembled → G2 cleaned) по якорям CASE_0042/CASE_0053/KNOW-0006 — материал для однократной ручной чистки статических промпт-файлов (секции 02–07 из `PromptGenerationsFiles`); пути кода в шапке верны, сам файл — снимок данных, не норматив. |

### Артефакты (не доки; не перемещать — пути в коде)

| Группа | Актуальность/реализация | Что устарело | Что это |
|---|---|---|---|
| `System/Retrieval/eval/report/*.md` (39 файлов) | 🗄 Архив | запись в файлы отключена 20.12.2026 (`eval/report.ts` больше не пишет `.md`) | Исторические отчёты retrieval-eval судьи; новые прогоны пишутся только в `EvalRun` (БД). |
| `System/Generation/runs/generation-path-3.md` | 🗄 Архив | модели в логе старше текущего реестра; углы без фильтра по пиллару | Полный снапшот шагов 3 прогонов (33 842 строки) — историческая выборка, не норматив (модели в логе старше текущего реестра). |
| `System/Generation/runs/audit/audit.md` | 🗄 Архив | t=0.7/0.9/1.1 устарели; ссылки `old-cycle.md`/`new-cycle.md` отсутствуют | Ручной аудит 11 якорей (старый vs новый путь) — входной материал канона generation; температуры t=0.7/0.9/1.1 устарели. |
| `System/Generation/run.md` | 🗄 Архив | модель прогона вне текущего реестра | Снапшот 4 постов со старой моделью вне реестра — историческая выборка. |

## 11. Архив `_archive/` (superseded; в шапке файла — чем заменён)

| Файл | Актуальность/реализация | Что устарело | Заменён |
|---|---|---|---|
| `System/_archive/README.md` | 🗄 Архив | — | — (индекс архива) |
| `System/_archive/generation/featureGenerationImprove.md` | 🗄 Архив | — | `System/Generation/feature/GenerationFeature.md` |
| `System/_archive/generation/GenerationJudge_Cleaner_ImproveFeature.md` | 🗄 Архив | — | `System/Generation/feature/GenerationFeature.md` (влита дельта) |
| `System/_archive/generation/FeatureGeneration.md` | 🗄 Архив | — | `System/Generation/feature/GenerationFeature.md` (v1) |
| `System/_archive/generation/generationFeature.md` | 🗄 Архив | — | `System/Generation/feature/GenerationFeature.md` (v1 дубль) |
| `System/_archive/generation/GenerationPlan.md` | 🗄 Архив | — | `System/Generation/feature/GenerationFeature.md` + `System/Generation/plan/GenerationImprovePlan.md` (v1 план) |
| `System/_archive/generation/TitleSpec.md` | 🗄 Архив | — | `System/Generation/feature/TitleGenerationFeature.md` |
| `System/_archive/eval/EvalDBPlan.md` | 🗄 Архив | — | `System/Eval/feature/EvalKitFeature.md` (`EvalRun`) |
| `System/_archive/retrieval/RetrievalPlan.md` | 🗄 Архив | — | `System/Retrieval/feature/RetrievalV6Feature.md` (ранний план v2) |
| `System/_archive/retrieval/RetrievalVersion6Plan.md` | 🗄 Архив | — | `System/Retrieval/plan/RetrievalV6FullPlan.md` (короткий дубль) |
| `System/_archive/retrieval/RetrieveFeature.md` | 🗄 Архив | — | `System/Retrieval/feature/RetrievalV6Feature.md` (копия от 30.11.2026) |
| `System/_archive/retrieval/PresentationRetrieve.md` | 🗄 Архив | — | `System/Retrieval/feature/RetrievalV6Feature.md` (презентация) |
| `System/_archive/retrieval/flowState.md` | 🗄 Архив | — | `System/Retrieval/feature/RetrievalV6Feature.md` (устаревшие стадии) |
| `System/_archive/chunking/chunkPresentation.md` | 🗄 Архив | — | `System/Chunking/plan/ChunkingArchitecturePlan.md` |

---

## 12. Сквозные сущности (глоссарий)

- **6 типов чанков:** `knowledge`, `case` (изнашиваемые ядра) + `fact`, `best` (бывш. voice), `swipe`, `audience` (эталоны).
- **5 типов постов / 4 пиллара:** HUMAN / PROOF / METHOD / TRUST (+PROOF-«мой путь»); подача — примеры стиля по пилларам.
- **17 метрик / 5 тактов:** старая спека Этапов 2–4 (plan-only, заменена валидацией V4 + перегенерацией; в коде — только retrieval-eval шкалы 0–3). Актуальный контур: аналитик (паспорт без заголовка) → 5 чекеров в x2-ансамбле со Span-Overlap и кодовыми `score`/`verdict` (`0.75`/`0.35`) → синтезатор (`ValidationRun.summary` + `agreedByBoth`) → `computeFinalVerdict` → 1-проходный `Regeneration` (`RegenerationRun`, `surgical`/`deep`, Pre-Flight Guards, LCS-diff). См. `System/Calibration/CalibrationV4/CalibrationSystemV4Feature.md` и `System/Peregeneration/feature/PeregenerationFeature.md`.
- **Retrieval v6:** recall → rrf → depletion → mmr → rerank → assemble; бюджет 50k токенов.
- **Generation (G1–G5, G7) + Pipeline:** `bundle → eval → assemble → cleaner(diff) → multi×3 → judge×2 → persist body → validation → regeneration → title (по finalBody) → final`; статусы `GeneratedPost`: `assembled→cleaned→drafted→judged→done/failed` (`titled` в enum не используется). См. `System/Pipeline/feature/PipelineStepsFeature.md`.
- **Промпт:** 9 секций (`02..07` статика в начале под KV-кэш, затем `00`, `01`, `09`; пустая `08` удалена); всего **32 файла** в едином реестре `src/features/prompts/config/prompt-files.config.ts` (`PromptGenerationsFiles`: 23 файла в `docs/Info_ForGeneration/generation/`; `ValidationFiles`: 9 файлов в `docs/Info_ForGeneration/validation/`), версионируются через `PromptRevision` (`activeRevisionId`).
- **Модели:** реестр `src/config/model-registry.ts` (16 кейсов, per-case primary/fallback/fallback2, прибитый провайдер) + профиль `Base | Gemini` (4 кейса `drafts`/`analyst`/`synthesizer`/`regenerator` через Google AI Studio, `model-profile-context.ts`).
- **Стек:** Next.js 16, React 19, Prisma 7, Supabase/Neon + pgvector, grammY, прямой SSE-fetch (OpenRouter + Google AI Studio), Zod, tsx.
- **БД/миграции:** Supabase через пулер 6543; приложение — `@prisma/adapter-pg` (`src/db/prisma.ts`), Prisma CLI по пулеру висит — миграции только ручным протоколом (SQL локально → `pg` → регистрация); см. `DB_MIGRATIONS.md`.
