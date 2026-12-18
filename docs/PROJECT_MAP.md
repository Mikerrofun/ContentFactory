# Карта документации проекта «Контент-завод»

Единый навигационный индекс по `/docs` (структура `System/<часть>/{feature,plan,refactoring}`).
Агент/разработчик: сначала найти часть системы ниже, затем открыть файл нужного типа.
Сначала — canonical feature, планы — история решений, `_archive/` — заменённое
(в шапке каждого файла указано, чем заменено).

Служебные авто-отчёты (`System/Retrieval/eval/report/*`, `System/Generation/runs/*`) построчно
не описаны — см. §10 «Артефакты».

Покрытие (пересчёт 18.12.2026): 186 `.md` в `docs/`; 36 автоотчётов (34 `eval/report/`
+ 2 `Generation/runs/`) сгруппированы в §10, остальные перечислены по точным путям в §2–§11.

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

### Актуальность / реализация и «Что устарело» (аудит по коду, 10.12.2026)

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

Сводка аудита по строкам таблиц §2–§11 (150 строк, без служебного `.gitkeep`):
✅ Актуально 21 · ✅ Реализован 21 · ⚠️ Частично устарело 26 · ⚠️ Частично реализован 18 ·
❌ Устарело 6 · 📋 Не реализован 5 · 🗄 Архив 17 · 📦 36.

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
├── System/                     ← системные доки: план, архитектура, этапы 1–6, frontend (Pipeline-Run, SSE), Shared (рефакторинги)
├── Facts:Case:Best/            ← базовый контент-сырьё (6 типов чанков)
├── Info_ForGeneration/         ← промпты, правила, маркеры, скиллы для генерации
└── (eval/report, runs)         ← авто-генерируемые отчёты и прогоны (см. §10)
```

Пустые подпапки (только `.gitkeep` — заметок этого типа пока нет): `System/Architecture/feature`, `System/Architecture/refactoring`, `System/Retrieval/refactoring`, `System/Eval/refactoring`, `System/Pipeline/plan`, `System/Pipeline/refactoring`, `System/Validation/feature`, `System/Validation/AnalyticAgent/refactoring`, `System/Metrics/feature`, `System/Metrics/refactoring`, `System/Learning/feature`, `System/Learning/refactoring`, `System/Accounting/feature`, `System/Accounting/refactoring`, `System/Prompt/feature`, `System/Prompt/refactoring`. Полностью заполнены все три типа только у Chunking и Generation.

Быстрые маршруты:
- «Что за проект» → `TZ/brief.md`, `System/Architecture/plan/MainPlan.md` (исторический зонт).
- «Как нарезаются данные» → `System/Chunking/feature/*` (по типам), сырьё — `Facts:Case:Best/`.
- «Как собирается контекст» → `System/Retrieval/feature/RetrievalV6Feature.md`.
- «Как генерируется пост» → `System/Generation/feature/GenerationFeature.md` (КАНОН, включая judge/cleaner).
- «Заголовки» → `System/Generation/feature/TitleGenerationFeature.md`, парсер — `System/Generation/feature/TitleParserFeature.md`.
- «Цены прогона» → `System/Pipeline/feature/PipelineCostsFeature.md`.
- «Фронт/SSE» → `System/frontend/feature/FrontendPipelineFeature.md`; сравнение прогонов → `System/frontend/feature/CompareRunsFeature.md`; визуальная система «Editorial Studio» → `System/frontend/refactoring/FrontendRedesignRefactoring.md`.
- «Качество/стиль/правила» → `System/Metrics/plan/MetricsPlan.md` (план), тексты — `Info_ForGeneration/` + `Facts:Case:Best/{PILLARS,VOICE,STANDARD,GUARDRAILS}.md`.

---

## 2. Architecture (сквозное; кода-фичи нет)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Architecture/plan/MainPlan.md` | Plan (исторический зонт) | ❌ Устарело | ссылки на соседние доки битые; `voice`→`best`; этапы 2–5 в коде нет | Главный план 6 этапов + хвост старого v3; баннер «ИСТОРИЧЕСКИЙ ЗОНТ» честен. Ссылки на `Chunks/chunks.md`, `Validation/validation.md` и т.д. битые, тип `voice` (ныне `best`), хвост v3 (`chunker.py`) отсутствует. |
| `System/Architecture/plan/ArchitecturePlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | «6 фич» FSD в коде нет; бот→cron — заглушки TODO; AI SDK не импортируется (прямой fetch) | Стек (Next.js 16, React 19, Prisma 7 + Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx) в основном верен (`package.json`), но «6 фич» FSD не совпадает с кодом (`src/features/`: только generation/retrieval/pipeline/pipeline-run; chunking — скрипты), цепочка бот→cron не реализована (заглушки TODO), импортов AI SDK в `src` нет — прямой fetch на OpenRouter. |

## 3. Chunking (Этап 1; код — `src/scripts/chunking/`, `npm run chunk`)

Общий вход: `chunk.ts` диспетчит `fact|case|best|audience|swipe|knowledge|knowledge2`; специализированные энерго-проходы — `llm:validate`.
На диске `data/chunks/` (10.12.2026): fact 98 + case 68 + best 64 + swipe 56 + audience 118 + knowledge 6 = **410** чанков.

### feature/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Chunking/feature/KnowledgeFeature.md` | ⚠️ Частично устарело | facts 3–7→5–5; pillar null→LLM 1–3; путь `Knowledge/`; чанков KNOWLEDGE.md на диске нет | knowledge: окно 300–600 (цель 500), перекрытие 12%, KNOW-#### совпадают (`knowledge/config.ts`). Расхождения: LLM facts 5–5 (не 3–7), LLM пишет `pillars` 1–3 (не null), путь источника — `Knowledge/KNOWLEDGE.md`; чанки KNOWLEDGE.md на диске отсутствуют (остались 6 из KNOWLEDGE2). |
| `System/Chunking/feature/CaseFeature.md` | ⚠️ Частично устарело | `fearClosed string[]`→`number[]`; depletion при create 1.0→0; валидаторов 2→6 типов | case: `CaseChunk` CASE_####, SINGLE_LINE-защита, валидация V1–V9, 68 чанков — верно. Расхождения: `fearClosed` — `number[]` (не `string[]`), `depletion` при create в БД = 0 (не 1.0; 1.0 только в JSON чанкера), раннеров валидации 6 (не 2). |
| `System/Chunking/feature/CaseFactsFeature.md` | ✅ Актуально | — | case.facts: 5 фактов LLM-проходом + векторы фактов, очередь по `facts===null` (`case/llm-validating/`). |
| `System/Chunking/feature/FactsFeature.md` | ⚠️ Частично устарело | `addedAt` в типе нет; дерево `lib/` в доке неполно | fact (эталон per-type): общий `lib/` + `withRetry`, 71 FACTS + 27 PRODUCT_FACTS → 98 чанков, `canPublish` — верно. Расхождения мелочи: дерево `lib/` в доке неполно (нет `embed/`,`llm/`,`markers/`), `addedAt` в типе отсутствует. |
| `System/Chunking/feature/BestFeature.md` | ⚠️ Частично устарело | 65→64 поста; `pillar`→массив; sScheme/«null позже»→пишет LLM-проход | best (бывш. voice): BEST-####, pillar/format из метаданных — верно, но 64 поста на диске (не 65), `pillar` грузится массивом, `sScheme/closingType/markers` уже пишет LLM-проход (не «null позже»). |
| `System/Chunking/feature/SwipeFeature.md` | ⚠️ Частично устарело | `addedAt` в сниппете нет; embedding «позже»→уже считается | swipe: SW-####, 5 секций → поля (whyItWorks/structure/…), Json через `Prisma.JsonNull`, 56 чанков — верно. Расхождения: сниппет типа с `addedAt` (поля нет), embedding уже считается `embed.ts` (не «позже»). |
| `System/Chunking/feature/AudienceFeature.md` | ❌ Устарело | «1 фраза=1 чанк», 338 → код: 3 фразы, 118; emotion не детерминированно, а LLM | Описывает «1 фраза = 1 чанк», 338 JSON — перевёрнуто пере-нарезкой: код `PHRASES_PER_CHUNK=3`, 118 чанков, emotion+fearType пишет LLM. Актуальное описание — `AudienceRefactoringFeature.md`. |
| `System/Chunking/feature/EmbeddingsFeature.md` | ⚠️ Частично устарело | 624→410 чанков на диске; retry 5/1500→3/1000 | Векторы pgvector: `vector(4096)`, qwen3-embedding-8b, батч 32, гейт `validate-embed.ts` — верно. Расхождение: «624 чанка» ≠ 410 на диске; retry-дефолты 3/1000 (не 5/1500). |
| `System/Chunking/feature/LlmContentFeature.md` | ⚠️ Частично устарело | «167 чанков» исторично; фолбэк «без ретраев»→`withRetry`; константы→`RETRY_DEFAULTS` | LLM-заполнение полей: `lib/llm/`, модели deepseek→glm, regex-маркеры — верно. Расхождения: «167 чанков» — исторично (очереди-типы case/best/audience/knowledge), фолбэк с `withRetry`, константы повторов — shared `RETRY_DEFAULTS`. |
| `System/Chunking/feature/ChunkingDatabase.md` | ⚠️ Частично устарело | knowledge 9→6 на диске; DB-% заполненности снимка 02.12 не верифицируются | Служебный снимок БД чанков (02.12.2026): схема полей и счётчики fact/case/best/swipe/audience совпадают с диском; knowledge «9 шт» ≠ 6 на диске, DB-проценты заполненности кодом/JSON не верифицируются (LLM-поля живут только в БД). |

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
| `System/Chunking/plan/EmbeddingsPlan.md` | ⚠️ Частично реализован | батч 64→32; 624/338→410/118; типов 5→6; модель→qwen (не text-embedding-3-small) | План векторов реализован (миграция `add_chunk_embedding`, skip-по-хэшу, 4096); батч 32 (не 64), «624/audience 338» ≠ 410/118, типов 6 (не 5), скрипт — `embed:validate`. |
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
| `System/Retrieval/feature/RetrievalV6Feature.md` | Feature (канон) | ⚠️ Частично устарело | `SPICE_CAPS.best` 4→6 в коде; `factCoverage` в коде отсутствует; recall параллельный | Реализация v6: `lib/rrf.ts`, recall, depletion ≤0.7, MMR λ=0.7, бюджет 50k, `retrieveBundle → BundleResult`, CLI `npm run retrieve` — ядро верно (`config/retrieval.config.ts`). Расхождения: cap'ы по коду `SPICE_CAPS = best 6/swipe 2/fact 10/audience 3` (в доке best 4); `ProxyMetrics.factCoverage` в коде отсутствует; recall — параллельный `Promise.all`. |
| `System/Retrieval/plan/RetrievalV6FullPlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | `DEDUP_TAU` 0.9→0.85 + TEXT-канал; добавлен MMR-floor; `PRIOR_K` удалён; ссылки `fusion/caseProof` битые | Полный план v6 реализован с изменениями: предтюнинговые значения не дошли до кода (`DEDUP_TAU` 0.85, 3 канала дедупа, MMR-floor, без `PRIOR_K`, параллельный recall). Ссылки на `steps/fusion/*`, `spices/caseProof.ts` — несуществующие модули, состав шагов брать из feature. |
| `System/Retrieval/refactoring/.gitkeep` | — | — | — | Рефакторингов пока нет |

Архив retrieval (v2-план, короткий v6-план, старая копия фичи 30.11, презентация, flowState) — §11.

## 5. Generation (код — `src/features/generation/Generation/index.ts:53` `runGeneration`, G1–G7)

### feature/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/feature/GenerationFeature.md` | ⚠️ Частично устарело | §4.4 описывает cleaner по всему assembled — актуально по `feature/cleaner/CleanerFeature.md` (G2 v3: только секция 01 + EvalContext); retry судьи 2→3 (дефолт) | **КАНОН.** Слияние базы G1–G7 + judge/cleaner-дельты: слепой судья (без t/угла), пул `DRAFT_ANGLES` (6 углов ×2 пиллара, фильтр по пиллару + seed=`generatedPostId`, t=0.8/0.95/1.1), cleaner diff-агент SEARCH/REPLACE (guard длина≤30%/цифры≤12% по телу 01), json-парсинг судьи, G7 пишет реальную модель победителя, цены шагов → `PipelineRun.costs` — верно. Расхождения: §4.4 — исторический контракт cleaner по всему assembled (актуальная механика G2 v3 — `feature/cleaner/CleanerFeature.md`); retry судьи — дефолт 3 (не 2). |
| `System/Generation/feature/cleaner/CleanerFeature.md` | ✅ Актуально | — | Техническая заметка G2: cleaner получает `EvalContext`, read-only `anchorContext` и редактируемую часть секции 01 (`splitBundleBody` → `editableBundle`); `applyDiffBlocks` и `checkGuard` не видят якорь; в `guard.ts` защита маркеров якоря, фильтр URL/`[ID]` в цифрах и `BLOCK_HEADER` по `[ID]`; `CLEANER_MAX_TOKENS=25000`, `percent` floor по 01, fail-fast без eval. Код — `Generation/steps/cleaner/*`, проброс — `pipeline/{index,types}.ts` и `Generation/index.ts`. |
| `System/Generation/feature/StyleDiversityFeature.md` | ✅ Актуально | — | Разнообразие подачи постов: в `PILLARS.md` удалены буквенные форматы, оставлены 4 абстракции стиля на пиллар; в `VOICE.md` удалены линейные S-схемы/шаблонные CTA; `roleSection` приглашает выбрать направление подачи без `input.format`; антипаттерны финалов/форматов — в `anti_markers.md`; тексты пересижены в `PromptGenerationsFiles` (+1 версия). Код — `BodyGeneration/prompt/base/sections.ts`, сид — `seed-prompt-files.ts`. |
| `System/Generation/feature/TitleGenerationFeature.md` | ⚠️ Частично устарело | константы `TITLE_MAX_ATTEMPTS` нет; backoff 1500→1000; поток не через `BodyGeneration/pipeline.ts` | Title-шаг G6: секции 00–05, ≤60 без обрезки, 3 попытки → throw, `TitleOutput{title,model,fallback,files,cost}` — верно. Расхождения: попыток — `RETRY_DEFAULTS.validateAttempts` (константы `TITLE_MAX_ATTEMPTS` в коде нет), backoff 1000 (не 1500), поток — через `runGeneration` (не `BodyGeneration/pipeline.ts`). |
| `System/Generation/feature/TitleParserFeature.md` | ⚠️ Частично устарело | выход парсера `Skills/title-examples.md` (файла нет) ≠ сид `Info_ForGeneration/title-examples.md` | Мини-парсер заголовков канала `webpuzat`: код — `title/titleParser/`, CLI `npm run parse:titles` — верно. Расхождение: парсер по умолчанию пишет в `Skills/title-examples.md` (файла нет), а сид читает `Info_ForGeneration/title-examples.md` — цепочка парсер→БД разорвана, копирование вручную. |

### plan/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/plan/GenerationImprovePlan.md` | ⚠️ Частично реализован | t 0.7/0.9/1.1→0.8/0.95/1.1; судья в коде слепой; cleaner diff-SEARCH/REPLACE (не весь промпт) | План улучшения G1..G7 реализован с изменениями: в коде t=0.8/0.95/1.1 + углы, судья слепой, cleaner — SEARCH/REPLACE (в плане t=0.7/0.9/1.1, судья видит t, cleaner возвращает весь промпт). См. канон. |
| `System/Generation/plan/cleaner/CleanerAgentPlan.md` | ⚠️ Частично реализован | Qwen primary→GLM→Qwen; токены 15000→45000→25000 (G2 v3, рабочее дерево); цифры 15%→12% | План cleaner-as-agent/diff (G2) реализован частично (баннер в файле честен): раскладка `cleaner/` есть, guard есть; расхождения — модель GLM→Qwen (не Qwen primary), токены 45000→25000 в G2 v3 (не 15000), порог цифр 12% (не 15%). |
| `System/Generation/plan/cleaner/CleanerRefactoringPlan.md` | ✅ Реализован | — (актуальное описание — `feature/cleaner/CleanerFeature.md`) | План рефакторинга G2 выполнен: cleaner только по секции 01 + смысловая часть EvalKit (`metrics`+`reasoning`), fail-fast без eval, guard/`percent` по 01 (floor), `CLEANER_MAX_TOKENS` 45000→25000; статика вычищена и пересидена, микропромпт — БД v5. Реализация: `steps/cleaner/` + проброс `pipeline → runGeneration → cleanPrompt`. |
| `System/Generation/plan/TitleGenerationPlan.md` | ⚠️ Частично реализован | §8 clamp ≤60 и body-fallback отменены: >60→повтор, после 3 попыток throw | План title-шага реализован; тело §8 (clamp ≤60, fallback на первую строку) исторично — в коде >60 → следующая попытка, после 3 попыток throw. Баннер в файле актуализирует корректно. |
| `System/Generation/plan/TitleParserPlan.md` | ⚠️ Частично реализован | фото-фильтр не реализован; путь `scripts/telegram/`→`title/titleParser/` | План парсера заголовков реализован с отступлением: путь в коде `title/titleParser/` (не `src/scripts/telegram/`), фото-фильтр плана в коде отсутствует; проблема пути выхода — как у TitleParserFeature. |
| `System/Generation/plan/StyleDiversityPlan.md` | ✅ Реализован | контрольный прогон генерации (шаг §4.3 плана) не запускался — проверка ограничена тестами сборки, typecheck и сверкой БД по хешу | План устранения однотипности постов: 4 мягких примера стиля на каждый пиллар в `PILLARS.md` (на базе `best`-чанков и `DRAFT_ANGLES`), чистка жёстких рамок в `VOICE.md`/`STANDARD.md`, обновление `roleSection` в `sections.ts` и пересид БД. Реализовано: в `PILLARS.md` старые буквенные форматы удалены полностью, оставлены только примеры стиля как абстракции подачи; в `VOICE.md` удалены линейные S-схемы/шаблонные CTA-финалы, остались голос и ориентиры; смягчения в `STANDARD.md`, антипаттерны финалов/форматов вынесены в `anti_markers.md`; `roleSection` (`sections.ts`) приглашает выбрать направление подачи без буквенных форматов + тест; пересид выполнен точечно по 4 обновлённым файлам (+1 версия). |

### refactoring/

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Generation/refactoring/GenerationImproveRefactoringPlan.md` | ✅ Реализован | — | План рефакторинга generation по блокам реализован: честные model/fallback, fallback с контекстом + `withRetry`, title без body-fallback → throw, `loadRules` файлом целиком. |
| `System/Generation/refactoring/GenerationImproveRefactoringFeature.md` | ⚠️ Частично устарело | сниппеты: backoff 1500→1000; `withRetry` вокруг `chatTemp` ≠ код (retry внутри fallback) | Отчёт о реализации тех блоков (+`#refactoring`) — ядро верно; сниппеты с `backoffMs: 1500` и обёрткой `withRetry` вокруг `chatTemp` не совпадают с текущим кодом (backoff 1000, retry внутри `chatWithFallback`). |

## 6. Eval (код — `src/features/retrieval/eval/index.ts:13` `evalRetrieve()`; отчёты пишет в `System/Retrieval/eval/report/`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Eval/feature/EvalKitFeature.md` | Feature (канон) | ⚠️ Частично устарело | констант `JUDGE_ATTEMPTS/BACKOFF` нет (дефолты shared); в тексте «trace 5 стадий» (код: 8) | 1 прогон = 1 строка `EvalRun` + файл-отчёт; judge+zod, `evalChatJSONWithFallback`, `force`/`pipelineRunId`, trace 8 стадий, 4 шкалы 0–3 — верно. Расхождения: константы `JUDGE_ATTEMPTS/BACKOFF` удалены (дефолты shared 3/1000/3), в тексте встречается «trace по 5 стадиям». |
| `System/Eval/plan/EvalKitPlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | `tracker/final` отменены→единый `EvalRun`; trace 5→8; `RETRIEVE_TRACE` нет | План Retrieval Eval Kit реализован с изменениями: вместо отдельных `tracker/final` — единый отчёт + `EvalRun` всегда; trace 8 стадий (не 5), `RETRIEVE_TRACE` в `env.ts` отсутствует (trace — от `EVAL_KIT_ENABLED`). |

## 7. Pipeline (код — `src/features/pipeline/index.ts:17` `runPipeline()`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Pipeline/feature/PipelineFeature.md` | Feature | ⚠️ Частично устарело | `pillar`→`type` в схеме; флоу без `createPipelineRun/saveBundle/recordCost` | Оркестратор 5 шагов: pick→retrieve→eval→generate→save; EvalRun всегда (`force`) — порядок верен. Расхождения: поле `pillar` → в схеме `type`, флоу опускает `createPipelineRun`/`saveBundle`/`recordCost`. |
| `System/Pipeline/feature/PipelineRunFeature.md` | Feature | ⚠️ Частично устарело | `pillar`→`type`; DI-список ≠ `PipelineDeps`; SQL snake_case ≠ camelCase | Корень прогона в БД: `PipelineRun`/`RetrievalBundle`, артефакты (`pipelineRunId`), `costs` Json — верно. Расхождения: `pillar` → `type` в схеме, DI-список в доке отсутствует в `PipelineDeps`, SQL со snake_case против camelCase колонок. |
| `System/Pipeline/feature/PipelineCostsFeature.md` | Feature | ⚠️ Частично устарело | «eval параллельно» неверно (код ждёт eval); поля `evalResult` не существует | Цены по шагам в БД: `PipelineRun.costs` Json (миграция `add_pipeline_run_costs`), `recordPipelineRunCost`, tracked-учёт + частичная цена упавших шагов, `GET /api/pipeline/run?id=` → `{costs}`, итог считает фронт (`sumStepCosts`) — верно. Расхождения: eval НЕ параллелен (код ждёт eval до генерации), поля `evalResult` не существует. |
| `System/Pipeline/feature/RefactoringPipelineFeature.md` | Feature | ✅ Актуально | — | Техническая заметка рефакторинга pipeline (п.5 якорь одним главным источником с маркерами и нормализацией, п.6 rerank-вето 0.25 без backfill, п.7 мягкий модификатор схемы best ±0.05 < fresh, п.12 proxy perType+paragraphDup; factCoverage удалён). Код — retrieval шаги assemble/rerank/spices/eval-proxy, generation `bundleSection`, cleaner (read-only якорь, фильтр URL/`[ID]` в guard, `NO_CHANGES` запрещён при шуме eval). |
| `System/Pipeline/PipelineImprovementPlan.md` | Plan | ✅ Реализован | — | План улучшений пайплайна по итогам аудита прогонов — выполнен полностью (включая доработку CleanerAgent G2 12.12.2026: read-only якорь, фильтр URL/`[ID]` и `BLOCK_HEADER` по `[ID]` в `guard.ts`). См. `System/Pipeline/feature/RefactoringPipelineFeature.md`. |
| `System/Pipeline/PipelineImprovePresentation.md` | Презентация | ✅ Актуально | — | Короткая версия того же плана для собственника: что починили простыми словами и что это даёт финальному посту. Детали и основания — в `PipelineImprovementPlan.md` и `feature/RefactoringPipelineFeature.md`. |

### Shared

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Shared/Refactoring/RetryDefaultsRefactoring.md` | Рефакторинг | ✅ Актуально | — | Единый дефолт ретрая (`RETRY_DEFAULTS` 3/1000/3 в `shared/lib/net/with-retry.ts`), локальных retry-констант не осталось, параллельный recall, строгий eval→generation, дедлайны шагов — совпадает с кодом. *(Добавлено аудитом 10.12.2026 — в прежней карте отсутствовало.)* |

## 8. Frontend / Pipeline-Run (код — `src/features/pipeline-run/`, API в `src/app/api/`)

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/frontend/feature/FrontendPipelineFeature.md` | Feature (канон) | ✅ Актуально | — | Техническая заметка фичи Pipeline Run (v2, 14.12.2026): SSE-контракт девяти шагов без цены и паспорта в событиях, цена из `PipelineRun.costs`, паспорт аналитика GET'ом из `ValidationRun.analysis` после `validated`, стор/localStorage, блоки ленты, копирование и HTML-снапшот, дедлайны и кап стрима 60 мин. Код — `src/features/pipeline-run/`, роуты — `src/app/api/`. |
| `System/frontend/feature/CompareRunsFeature.md` | Feature | ✅ Актуально | — | Сравнение прогонов (15.12.2026): вкладка «Сравнение» в лаунчере (список прогонов из БД, выбор двух, список сохранённых AI-разборов из localStorage), роут `/compare?a=…&b=…` (side-by-side карточки из БД, те же блоки шагов), AI-разбор GLM 5.3 Flash (`POST /api/compare`, полные дампы прогонов, stateless на сервере; клиент — ретраи до 3 попыток, провайдер-fallback `allow_fallbacks: true`; разбор кэшируется в localStorage `cf.compare.v1` и открывается в любой момент). Read-only: `GET /api/runs`, `GET /api/runs/[id]`; бэкенд-пайплайн не трогается. Код — `src/features/pipeline-run/{server,ui/compare,model/from-db.ts,model/compare-store.ts,api/runs.ts}`, роуты — `src/app/api/{runs,compare}/`, `src/app/compare/`. |
| `System/frontend/refactoring/FrontendRedesignRefactoring.md` | Рефакторинг (визуальный) | ✅ Актуально | — | Редизайн фронта «Editorial Studio» (14.12.2026, коммит `b1dee8f`): светлая тема — тёплая бумага `#f4f3ee`, сосновый primary `#175e4c`, Spectral (display) + Inter (UI/данные, tabular-nums), токены в `globals.css` (`@theme inline`), иконки `lucide-react`, анимации rise/reveal/pulse-dot + `prefers-reduced-motion`. Только визуал: данные, API-контракты, стор, бизнес-логика и роуты не менялись. |
| `System/frontend/plan/FrontendPipelinePlan.md` | Plan (частично реализован) | ⚠️ Частично реализован | «в БД ничего не пишем»→пишется `PipelineRun.costs`; `cost` убран из SSE; cleaner-токены 45000 | Полный план фичи реализован с изменениями: в плане «в БД ничего не пишем» и события с `cost/totalCost` — в коде цена пишется в `PipelineRun.costs` и читается GET'ом, из SSE-событий убрана; cleaner-токены 45000 (не 15000). |

## 9. Plan-only зоны и Prompt (кода нет — только спеки, в каждой шапка-баннер)

| Файл | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|
| `System/Validation/plan/ValidationPlan.md` | ⚠️ Частично реализован | реализованы аналитик + все 5 чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) в Shadow (параллельно, x2-ансамбль, кодовый `score`, локальные вердикты в UI); синтезатор — план (`SynthesizerAgentPlan.md`), редактор/перегенерация, второй раунд, финальный агент пунктуации и перегенерация заголовка — план | **Актуальный план валидации (Этап 2, обновлён 16.12.2026):** отдельный этап в `runPipeline` после G7 (G1–G7 без изменений) + перегенерация заголовка по итоговому телу. Главный аналитик составляет паспорт текста — evidence, не вердикт; дальше параллельно (`Promise.all` + `AbortController`) в x2-ансамбле работают 5 чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`), возвращая только `{ checkerId, issues[] }` без `score`/`metrics` — итоговый `score` (0..1, `score.ts`) и вердикт `pass`/`warn`/`fail` (локальный и общий, `verdict.ts`) считает код. Далее **синтезатор** сводит все замечания 5 чекеров без потерь (пре-сортировка по `[Pn]`, программный Loss-Check, `ValidationRun.summary`) → **редактор/перегенерация** возвращает полный исправленный текст (diff считает код, второй раунд решает accept/rollback) → **финальный агент пунктуации** сразу применяет правки пунктуации под защитой кодового word-guard. Хранение `ValidationRun` одним объектом, три режима: Shadow → Калибровка → Боевой. |
| `System/Validation/refactoring/ValidationRefactoringPlan.md` | ✅ Реализован | внутренний LLM-Summary из §4 заменён на простое сложение `resA.issues + resB.issues` кодом (решение владельца 16.12.2026); живые контрольные прогоны (шаг 8) не запускались — проверка ограничена юнит-тестами (67/67), сидом БД и typecheck | План рефакторинга этапа валидации (v1.5, 16.12.2026): локальный вердикт на карточке каждого чекера в UI (общий — в шапке), отказ от LLM-score в пользу детерминированного расчёта `score` кодом из `issues[]` + вынос контракта в `Validation_SubAgents_Base_Prompt` и чистка всех 5 промптов с пересидом, параллельный запуск 5 чекеров (`Promise.all` + общий `AbortController`), стабилизация через x2-прогон на двух разных модельных цепочках (`validation_ensemble_b`), бережное сокращение `Validation_Structure_Prompt.md` (~25%). |
| `System/Validation/refactoring/ValidationRefactoringFeature.md` | ✅ Актуально | — | Отчёт о реализации Validation v1.5 (16.12.2026): `score.ts`, `computeCheckerVerdict`, локальный вердикт в UI (`ValidationChecksBlock.tsx`/`ValidationSubSteps.tsx`), чистка и пересид промптов (`ValidationFiles` 7 строк), x2-ансамбль со сложением `resA.issues + resB.issues` (`run-checker.ts`), параллельные чекеры с `AbortController` (`Validation/index.ts`). |
| `System/Validation/plan/ValidationPresentation.md` | ⚠️ Частично реализован | презентация переписана для собственника простым языком; таблицы этапа уже в БД (миграция `20261212230000_add_validation_run`), аналитик + groundedness реализованы в Shadow и прошли живые прогоны 14.12.2026; compliance реализован в Shadow (живого прогона ещё не было); синтезатор/редактор в коде нет | Презентация валидации для собственника: суть этапа без техники — кто проверяет готовый пост и в каком порядке, почему хороший текст не испортят (повторная проверка и откат), откуда берётся норма (64 эталонных поста), три режима запуска (наблюдение → настройка → исправление). Детали — в `ValidationPlan.md`, хранение — в `schema.md`. |
| `System/Validation/schema.md` | ⚠️ Частично реализован | таблицы `ValidationRun`/`BestPassport` созданы (миграция `20261212230000_add_validation_run`, применена в БД), `ValidationFiles` создана отдельной миграцией `20261214012055_add_validation_files` (там же снят ошибочный `UNIQUE` с `ValidationRun.pipelineRunId`); миграцией `20261216192500_drop_validation_progress_add_best_text` (фича `System/Calibration/UpdatesSystem16.12.26.md`) удалена `ValidationRun.progress`, добавлена `BestPassport.text` (и выполнен бэкфилл 25/25 записей); аналитик + 5 чекеров + синтезатор пишут `ValidationRun` (`analysis`/`checks`/`verdict`/`summary`), редактор в коде нет, `editorText`/`editorDiff`/`decision` пока `null` | Схема БД этапа валидации: таблица `ValidationRun` (один прогон валидации: привязки `generatedPostId`/`pipelineRunId`, снапшот `inputText`+`inputHash`, JSON `analysis` (паспорт аналитика с кодовыми метриками внутри)/`checks` (заключения субагентов, у каждого своя метрика)/`summary` (сборка синтезатора)/`editorDiff`, `decision`/`verdict`, даты/id), таблица `BestPassport` (паспорт чанка BEST + чистое тело `text`, основа профилей по пилларам) и таблица `ValidationFiles` (промпт каждого субагента валидации, зеркало `PromptGenerationsFiles`); связи с `PipelineRun`/`GeneratedPost`/`Chunk`, enum `Verdict`/`PostType`. Детали паспорта — в плане аналитика. |
| `System/Calibration/UpdatesSystem16.12.26.md` | ✅ Актуально | — | Техническая заметка по обновлению валидации (16.12.2026): удаление `ValidationRun.progress` (миграция `20261216192500_drop_validation_progress_add_best_text`), инкрементальная запись через `writeQueue` в `ValidationRun.analysis`/`checks`, `fetchValidationSnapshot` по `validation_step` (`done`), `targetKind="regenerated"`, `BestPassport.text` и бэкфилл 25/25. |
| `System/Validation/AnalyticAgent/plan/AnalyticAgentPlan.md` | ✅ Реализован | ручная регрессия §10 п.5–6 и полный батч по 64 BEST не запускались (скрипты есть, прогоны — ручная проверка владельца); живые прогоны аналитика 14.12.2026 выполнены в связке с groundedness | План главного аналитика — первого субагента валидации: составляет паспорт текста (evidence, не вердикт), семантику описывает LLM, числовые метрики считает код; встройка отдельным шагом в `runPipeline` после G7 в режиме Shadow, запись `ValidationRun` одним объектом, далее паспорта 64 BEST и профили по пилларам. Промпт аналитика — отдельной таблицей `ValidationFiles` (зеркало `PromptGenerationsFiles`: `name`/`text`/`fileVersion`, сид своим скриптом, версия строки пишется в каждый паспорт), не в `PromptGenerationsFiles` и не инлайн-константой. Чекеры, синтезатор, редактор и второй раунд — вне этого плана. Реализация: `src/features/validation/`, заметка — `AnalyticAgent/feature/AnalyticAgentFeature.md`. |
| `System/Validation/AnalyticAgent/feature/AnalyticAgentFeature.md` | ✅ Актуально | — | Техническая заметка главного аналитика валидации (первый субагент, Shadow): паспорт текста §4, кодовые метрики, строгая валидация с привязкой цитат и кодовым добором чисел, `claims[].id` как якоря для чекеров, persist `ValidationRun`/`BestPassport`, встройка в `runPipeline` после G7 с изолированным `try/catch`, универсальный батч BEST по ID/диапазону. Код — `src/features/validation/`. |
| `System/Validation/SubAgents/GroundednessAgent/GroundednessFeature.md` | ✅ Реализован | промпты уже в БД (`ValidationFiles` v1, засижены 14.12.2026); живые прогоны 14.12.2026 выполнены (PROOF `warn` 0.68, METHOD `fail` 0.45); ручная приёмка регрессионной фичи — владелец | Фича первого чекера валидации `groundedness` (после аналитика, Shadow): принимает бандл + полный текст + паспорт, сверяет каждое `claims[]` по `claimId` с бандлом; отдаёт одну метрику `score` 0..1 и находки `issues[]` с полным объяснением 4–6+ предложений (`quote/claimId?/reason/severity`, без `fixHint` и без блока метрик); вердикт считает код, заключения — в `ValidationRun.checks`. Код — `Validation/steps/checkers/` (раннер) + `groundedness/`, кейс модели `groundedness` (сейчас DeepSeek 1214 → GLM 5.3 Flash по `docs/models.md`; живые прогоны шли на DeepSeek 1017). Отдельных плана/рефакторинга у субагентов нет — одна фича на агента. |
| `System/Validation/SubAgents/ComplianceAgent/ComplianceFeature.md` | ✅ Реализован | реализован в `src/features/validation/Validation/steps/checkers/compliance/` (тонкая обёртка над общим раннером), встроен в `runValidation` после groundedness, отдельный кейс модели `compliance` (новый DeepSeek 1214 → прежний DeepSeek 1017), system из трёх частей (base + полный `GUARDRAILS` + специфичный); тесты `compliance/compliance.test.ts` зелёные; живого прогона compliance ещё не было | Фича второго чекера валидации `compliance` (hard-чекер по плану, Shadow): полный GUARDRAILS §1 + Judge Rule 4 — обещания/гарантии (вкл. скорость/лёгкость/абсолютность), кликбейт/сенсационная лексика, давление/стыд/обесценивание/безысходность, штампы, реклама в лоб, политика; вход — тело поста + паспорт без бандла, system = base-промт субагентов + полный GUARDRAILS + специфичный промт; вердикт кодом готов (`HARD_CHECKERS`), раннер/валидатор переиспользуются. Решения владельца — внутри. |
| `System/Validation/SubAgents/VoiceToneAgent/VoiceToneAgentPlan.md` | ✅ Реализован | план реализован (код 15.12.2026: шаг в `steps/checkers/voice-tone/`, подключение после compliance, кейс модели `voice_tone` DeepSeek 1214→1017, тесты зелёные); §4 п.1–2 первоначальной редакции («только low» для замен, вето-список compliance) сняты — источник правды сам промт; сид и живой прогон — по команде владельца | **План третьего чекера валидации `voice_tone`** (warn-only, Shadow): тон как дистиллят в одном специфичном промте `Validation_Voice_Tone_Prompt` (без подачи файлов целиком, без третьей части system и без `loadExtraSystem`); 9 именованных групп маркеров из `VOICE_FINGERPRINT`/`STYLE_TRANSLATION`/`VOICE.md` §6.6/`anti_markers` §5 (вето-список из первоначальной редакции снят: агент соседних чекеров не знает, пересечения разруливает синтезатор); severity только medium/low (потолков для замен нет), якоря score с полом 0.35; в БД пишется только `score`+`issues[]` (служебная «форма» по группам — про себя, усредняется в score); профили BEST не подаются, срез PILLARS заменён строкой-дескриптором пиллара. Актуальное описание по коду и промту — `VoiceToneFeature.md`. Осталось: сид и живой прогон по команде, дефолт Правила 21, политика high от модели. |
| `System/Validation/SubAgents/VoiceToneAgent/VoiceToneFeature.md` | ✅ Реализован | реализован в `src/features/validation/Validation/steps/checkers/voice-tone/` (тонкая обёртка над общим раннером, без `loadExtraSystem`), встроен в `runValidation` после compliance, отдельный кейс модели `voice_tone` (DeepSeek 1214 → 1017, провайдеры те же, что у compliance), system из двух частей (base + специфичный `Validation_Voice_Tone_Prompt`); тесты `voice-tone/voice-tone.test.ts` зелёные (7); живого прогона ещё не было, сид — по команде владельца | Фича третьего чекера валидации `voice_tone` (warn-only, Shadow): вся рубрика живёт в одном дистиллированном промте — голосовой компас (кто говорит, как звучит текст, опоры подачи), режим максимальной полноты обнаружения, 9 именованных групп маркеров с подтипами (канцелярит с подтипами и правилом словарных замен по основанию, термин без перевода, обращение «ты», категоричность-вердикт, надменность/подделка авторитета/статусная подача, служебная лексика и возрастные метки, жест-обёртка/висячий референт/поэтика, шаблонный финал и каркас, перечисление ролей команды), гейт находки (цитата+группа+замена), severity medium/low и якоря score с полом 0.35 и правилом «нет находок — ровно 1.0»; вход — тело поста + компактный паспорт с голосовыми опорами без бандла и без заголовка, флаги подачи файлов рубрик и третьей части system нет; раннер/валидатор/вердикт переиспользуются без правок, `HARD_CHECKERS` не тронут. Решения владельца — внутри. |

| `System/Validation/SubAgents/AiTellsAgent/AiTellsAgentPlan.md` | ✅ Реализован | план реализован (код 15.12.2026: шаг в `steps/checkers/ai-tells/`, подключение после voice_tone, кейс модели `ai_tells` DeepSeek 1214→1017, тесты зелёные, промт в БД v1, живые прогоны выполнены); ручная приёмка владельца по регрессионной фиче и эталону — осталась | **План четвёртого чекера валидации `ai_tells`** (warn-only, Shadow, последний из v1-набора чекеров): признаки машинного письма по готовому промту — 20 именованных маркеров (постановки М04, контраст ради веса М01, концовки-пересказы М02, временные цепочки М18, циркулярность М19, generic М17 и др.), режим максимальной полноты обнаружения, 4 общих исключения, severity только medium/low, якоря score с полом 0.35 и правилом «нет находок — ровно 1.0»; вход — тело поста + паспорт с опорами (`repetitions`/`timeline`/`voiceObservations`/`transitions`/`suspicious`/метрики) без бандла и без заголовка, system из двух частей (base + специфичный, без третьей части); папка шага `ai-tells/` по образцу voice-tone, подключение в `runValidation` после voice_tone, отдельный кейс модели (те же 1214→1017, что у compliance/voice_tone). Актуальное описание по коду и промту — `AiTellsFeature.md`. План — `AiTellsAgentPlan.md`. |
| `System/Validation/SubAgents/AiTellsAgent/AiTellsFeature.md` | ✅ Реализован | реализован в `src/features/validation/Validation/steps/checkers/ai-tells/` (тонкая обёртка над общим раннером, без `loadExtraSystem`), встроен в `runValidation` после voice_tone, отдельный кейс модели `ai_tells` (DeepSeek 1214 → 1017, провайдеры те же, что у compliance/voice_tone), system из двух частей (base + специфичный `Validation_AI_Tells_Prompt`); тесты `ai-tells/ai-tells.test.ts` зелёные (9); промт уже в БД (`ValidationFiles` v3, пересид 15.12.2026); живые прогоны 15.12.2026 выполнены (3 поста на DeepSeek 1214: score 1.0 и два по 0.68, находки М02/М04/М10/М19); ручная приёмка владельца — осталась | Фича четвёртого чекера валидации `ai_tells` (warn-only, Shadow, последний из v1): вся рубрика живёт в готовом промте — 20 именованных маркеров M01–M20 с силой и специальными тестами (контраст «не X, а Y» М01, концовки-пересказы М02, постановки М04, ложная агентность М11, заезженные слова М16 по трёхпризначному тесту, generic М17 по тесту на замену, временные цепочки М18, циркулярность М19, остатки чата М20 и др.), режим максимальной полноты обнаружения, 4 общих исключения, границы с соседями вписаны в промт, гейт находки (непрерывная цитата + номер и имя маркера + механизм, без исправленного текста), severity medium/low и якоря score с полом 0.35 и правилом «нет находок — ровно 1.0»; вход — тело поста + паспорт с опорами именно ai_tells (`repetitions` по видам, `timeline[marker]`, `voiceObservations`, `transitions`, `suspicious`, три кодовые метрики) без бандла и без заголовка; раннер/валидатор/вердикт переиспользуются без правок, `HARD_CHECKERS` не тронут. Решения владельца — внутри. |
| `System/Validation/SubAgents/StructureAgent/StructureAgentPlan.md` | ✅ Реализован | план реализован (код 16.12.2026: шаг в `steps/checkers/structure/`, подключение после ai_tells, кейс модели `structure` DeepSeek 1214→1017, тесты зелёные); лимит вывода 64000 — указание владельца при реализации (у соседей 32000); сид и живой прогон — по команде владельца | **План пятого чекера валидации `structure`** (warn-only, Shadow, после ai_tells, последний из v1-набора): структурная целостность хода мысли по готовому промту (источник правды — сам промт) — диагност без редактуры (без исправленного текста, недостающих связок и `fixHint`), главный принцип «не навязывай тексту композицию» (универсального каркаса и фикс-порогов нет), 8-шаговая служебная процедура с reverse outline, 8 маркеров С01–С08 с тестами оформления и условиями «не оформляй» (невосстанавливаемое отношение между фрагментами, потеря смысловой опоры/висячая ссылка, незакрытая смысловая ветка, конкурирующие закрывающие ходы, повтор факта без прироста — Правило 11, незавершённый финальный ход, перечень без восстанавливаемого принципа объединения, остановка смыслового развития), 15 законных композиционных исключений, границы с соседями в промте, severity medium/low по влиянию на смысл, якоря score с полом 0.35 и правилом «нет находок — ровно 1.0»; вход ПОЛНЫЙ (решение владельца 16.12.2026) — сгенерированный текст целиком + паспорт аналитика целиком (без обрезки полей; текст приоритетнее паспорта) + base-промт + специфичный промт, без бандла и без заголовка, system из двух частей; папка шага `structure/` по образцу ai-tells, подключение в `runValidation` после ai_tells, отдельный кейс модели (те же 1214→1017, что у compliance/voice_tone/ai_tells). Актуальное описание по коду и промту — `StructureFeature.md`. |
| `System/Validation/SubAgents/StructureAgent/StructureFeature.md` | ✅ Реализован | реализован в `src/features/validation/Validation/steps/checkers/structure/` (тонкая обёртка над общим раннером, без `loadExtraSystem`), встроен в `runValidation` после ai_tells, отдельный кейс модели `structure` (DeepSeek 1214 → 1017, провайдеры те же, что у compliance/voice_tone/ai_tells), system из двух частей (base + специфичный `Validation_Structure_Prompt`); лимит вывода 64000 (`STRUCTURE_MAX_TOKENS`, указание владельца 16.12.2026); тесты `structure/structure.test.ts` зелёные; промт в БД засижен (`ValidationFiles` v2, 16.12.2026, сокращён до 632 строк и без `score`); живого прогона ещё не было | Фича пятого чекера валидации `structure` (warn-only, Shadow, последний из v1): вся рубрика живёт в готовом промте — 8 именованных маркеров С01–С08 с тестами оформления и условиями «не оформляй» (невосстанавливаемое отношение между фрагментами, потеря смысловой опоры/висячая ссылка, незакрытая смысловая ветка, конкурирующие закрывающие ходы, повтор факта без прироста, незавершённый финальный ход, невосстанавливаемый принцип перечня, остановка смыслового развития), 15 законных композиционных приёмов-исключений, границы с соседями вписаны в промт, гейт находки (непрерывная цитата + номер и имя маркера + механизм, без исправленного текста и без `fixHint`), severity medium/low; `score` считает код; вход — тело поста + ПОЛНЫЙ паспорт аналитика целиком без бандла и без заголовка (решение владельца 16.12.2026); раннер/валидатор/вердикт переиспользуются, `HARD_CHECKERS` не тронут. Решения владельца — внутри. |
| `System/Validation/SubAgents/SynthesizerAgent/SynthesizerAgentPlan.md` | ✅ Реализован | план реализован (код 16.12.2026: шаг в `steps/synthesizer/`, встройка в `runValidation`, `ValidationRun.summary`, прогресс/SSE `synthesizer`, кейс `synthesizer` DeepSeek 1214→1017→GLM, тесты 75/75 зелёные, промпт в БД v1); живой контрольный прогон не запускался | **План агента-синтезатора валидации `synthesizer`** (создан 16.12.2026): единый сборщик после 5 параллельных чекеров, запись в `ValidationRun.summary` + шаг прогресса `synthesizer` (без миграций БД); кодовая пре-сортировка и группировка всех замечаний по `[Pn]` и `charStart` с временными ID `I1..In`, вход — пост с `[P1]..[Pn]` + список замечаний (без бандла и паспорта); слияние дублей (x2 и меж-чекерных) с полным сохранением всех причин и подробностей без директив редактору; строгая валидация JSON и программный Loss-Check 100% покрытия с retry, запрет дропать `groundedness`, fast-path на 0/1 замечание и кодовый fallback (`degraded: true`). Актуальное описание по коду — `SynthesizerFeature.md`. |
| `System/Validation/SubAgents/SynthesizerAgent/SynthesizerFeature.md` | ✅ Реализован | реализован в `src/features/validation/Validation/steps/synthesizer/`, встроен в `runValidation` после `computeVerdict(checks)`, пишет `ValidationRun.summary` и прогресс/SSE `synthesizer`, кейс модели `synthesizer` (`DEEPSEEK_1214`→`DEEPSEEK`→`GLM`), тесты `synthesizer/synthesizer.test.ts` зелёные (8), промпт в БД (`ValidationFiles` v1); живой прогон не запускался | Фича агента-синтезатора валидации `synthesizer`: кодовая пре-группировка и сортировка по `(paragraphIndex, charStart, claimId, checkerId)`, временные ID `I1..In`, fast-path 0/1 без LLM, строгий валидатор JSON с проверкой дословных цитат, запретом утечек внутренних правил/маркеров, иерархией `severity`, запретом дропа `groundedness` и программным Loss-Check 100% покрытия с retry; детерминированный кодовый fallback (`degraded: true`) при отказе или таймауте LLM. |
| `System/Calibration/CalibrationV1/ValidationCalibrationPlan.md` | ⚠️ Частично реализован | код (Этапы 1–5 с доработками: единый `shared/lib/llm/`, удаление x1-режима, матрица `low+low→low` и старт `score` 0.65/0.68), все 7 промптов (Этап 6) и тесты (86/86) реализованы; пересид `ValidationFiles` в БД и контрольные прогоны §4.2 отложены до ревью промптов | **План калибровки и рефакторинга этапа валидации (17.12.2026)** по итогам аудита 10 эталонных постов `BEST`: SSE-стриминг OpenRouter с TTFT/Idle и сменой провайдера, контракт `paragraph` и `resolveQuoteWithSpan`, фикс off-by-one в `ai-tells/prompt.ts`, однократная загрузка `Validation_SubAgents_Base_Prompt`, Span-Overlap дедупликация x2-ансамбля, пересчёт `verdict` после `synthesizer`, изоморфный `shared/lib/validation/verdict.ts` и хирургическая переработка всех 7 промптов. Актуальное описание реализации — `CalibrationV1/ValidationCalibrationFeature.md`. |
| `System/Calibration/CalibrationV1/ValidationCalibrationFeature.md` | ✅ Актуально | — | Техническая заметка калибровки валидации (V1–V3) и единого SSE-транспорта OpenRouter (17.12.2026): `src/shared/lib/llm/` (`chatText` SSE с TTFT 45s/60s, Idle 30s, `ReasoningLoopDetector`, `MODEL_PROVIDER_MAX_ATTEMPTS = 2` A→B), 1-based хелперы абзацев и `resolveQuoteWithSpan`, проброс `passport.suspicious[]` во все 5 чекеров, боевой x2-раннер со Span-Overlap дедупликацией (`dedup.ts`) и матрицей `severity`, калиброванный `score.ts` (единый шаг `low = −0.08`, пол `0.50`/`0.40`, `0.65`/`0.68` за `1 medium`), `computeFinalVerdict` после синтезатора, изоморфный `shared/lib/validation/verdict.ts` (`warn < 0.75`, `fail < 0.35`) + бейджи `[P#]`/`x2` в `ValidationChecksBlock.tsx` и обновлённые V3-промпты на диске (`М01–М22` в `ai_tells`; пересид в `ValidationFiles` ожидает команды владельца). |
| `System/Calibration/CalibrationV2/ValidationAudit2.md` | ✅ Актуально | — | Корневой аудит этапа валидации после системного прогона R3 (17.12.2026): разбор 6 системных причин перекосов (эскалация `M+M→high` в `ai_tells`, конфликт `Safety-Union` × порог `0.68` и контекст `±1` в `compliance`, формализм `voice_tone` и миграция фраз между чекерами из-за рассинхрона SAFE HARBORS, нулевой консенсус в `structure`, слепота тестирования без `synthesizer` и ИИ-слопа, reasoning-цикл `relace/fp4`) и приоритизированный план системных правок без подгонки под фразы `BEST`. |
| `System/Calibration/CalibrationV2/ValidationCalibrationPlanV2.md` | 📋 План не реализован | дифференцированный High-Only Safety-Union для `compliance` в `validation.config.ts`/`dedup.ts`, общий блок `SAFE HARBORS` в `Validation_SubAgents_Base_Prompt.md` и точечная доводка 4 промптов на диске ещё не реализованы | **План калибровки этапа валидации V2 (17.12.2026)** по итогам `ValidationAudit2.md` и слепого `SLOP`-бенчмарка: High-Only Safety-Union для `compliance` (одиночный `high` сохраняется, одиночный `medium → low`, `groundedness` остаётся в полном Safety-Union, `ai_tells` `M+M → high` и `structure` не меняются), единый абстрактный слой `SAFE HARBORS` в `Validation_SubAgents_Base_Prompt.md`, разведение `low`/`medium` и чистка `BEST`-примеров в `Validation_AI_Tells_Prompt.md`, привязка «абсолютных формулировок» к гарантиям дохода и расширение окна контекста в `Validation_Compliance_Prompt.md`, тест реальной казёнщины и вывод базовых веб-терминов из-под штрафа в `Validation_Voice_Tone_Prompt.md`, уточнение `С04` (3+ разнородных финальных хода) в `Validation_Structure_Prompt.md`. |
| `System/Calibration/CalibrationV3/ValidationAudit3.md` | ✅ Актуально | — | Контрольный двусторонний аудит этапа валидации после V2-правок и `ReasoningLoopDetector` (17.12.2026): прогон 5 проблемных `BEST` (`0 fail`, `51→35` находок, `−58%` времени, ушли ложные `BEST-0001` `ai_tells`/`compliance` и `BEST-0022` `compliance`) и 5 худших `SLOP` (Recall `21/23 → 22/23 = 95.7%`, пойман `SLOP-08-D4` `С04` x2 консенсусом, 100% на `ai_tells`/`voice_tone`/`compliance`), разбор транспортного каскада Idle+`fetch failed` на `z-ai/glm-5.3-flash` (Слот B) и оставшихся мелочей. |
| `System/Calibration/CalibrationV3/ValidationCalibrationPlanV3.md` | ✅ Реализован | — (код и 7 промптов на диске реализованы, тесты `test:validation` 93/93 зелёные; пересид `ValidationFiles` и живые LLM-прогоны вне скоупа по §0 п.7) | **План калибровки этапа валидации V3 (17.12.2026)** по итогам `ValidationAudit3.md`: баланс против молчания без «засушивания» системы; `MODEL_PROVIDER_MAX_ATTEMPTS` `3→2` (без смены провайдеров и без `maxReasoningOnlyMs`); пороги `verdict.ts`/`score.ts` (`warn=0.75`, `fail=0.35`, единый шаг `low` `−0.08`, пол `0.50`/`0.40`); паспорт аналитика (запрет додумывать местоимения, чистка спама чисел в `suspicious[]`) и проброс `suspicious[]` в `compliance`/`groundedness`/`voice_tone`; единая базовая шкала `low`/`medium` + сильный блок «цены пропуска» с опорой на текст в `Validation_SubAgents_Base_Prompt.md`; снятие противоречия §1.2 vs `С02` в `structure` и неявные обещания в `compliance`; расширение `ai_tells` до `М01–М22` (`М21` ИИ-эмфаза/костыли, `М22` рекламно-витринный язык, расширение `М20`, без маркера жирного шрифта); актуализирована `ValidationCalibrationFeature.md`, самостоятельная техзаметка — `CalibrationSystemV3Feature.md`. |
| `System/Calibration/CalibrationV3/CalibrationSystemV3Feature.md` | ✅ Актуально | — | Техническая заметка реализованной калибровки валидации V3 (17.12.2026): `MODEL_PROVIDER_MAX_ATTEMPTS = 2` (`shared/lib/llm/config.ts`), изоморфные пороги `0.75`/`0.35` (`shared/lib/validation/verdict.ts`) и единый шаг `low = −0.08` с полами `0.50`/`0.40` (`steps/checkers/score.ts`), проброс `(passport.suspicious ?? [])` в `compliance`/`groundedness`/`voice_tone`, диапазон `М01–М22` в `ai-tells/prompt.ts` и калибровка 7 промптов на диске (`docs/Info_ForGeneration/Validation_*.md`), потоки данных и граничные случаи. |
| `System/Calibration/CalibrationV4/ValidationCalibrationPlanV4.md` | ✅ Реализован | — (код, промпты и пересид `ValidationFiles` выполнены; тесты и `tsc` не запускались по указанию владельца) | **План калибровки этапа валидации V4 (18.12.2026):** примеры `suspicious[]` у аналитика, удаление `suspicious[]` из `groundedness`, скрытие пустого блока у остальных 4 чекеров и правило «паспорт — карта, а не закрытый список» в базовом промпте; внутрислотовый дедуп в `dedup.ts` по пересечению `span` со сложением `reason` и удаление `[Модель B]: ` (+ чистка `Validation_Synthesizer_Prompt.md`); совместный фикс P1-дыр привязки цитат и абзацев (`analyst/validate.ts`, `resolveQuoteWithSpan` exact-уникальность, `synthesizer/validate.ts` + `input.ts`); фикс раннего отключения `ReasoningLoopDetector` на пробелах, мягкий `content`-детектор циклов в `openrouter.ts` и единый TTFT `45s`; витринный средний `score` строго на фронтенде (`ValidationBlock.tsx`). |
| `System/Calibration/CalibrationV4/CalibrationSystemV4Feature.md` | ✅ Актуально | — | Краткая техническая заметка калибровки валидации V4 (18.12.2026): условный `suspicious[]`, внутрислотовый `dedupWithinSlot` и нейтральный разделитель `"\n\n---\n\n"`, фикс P1 привязки цитат и фактических абзацев, `content`-детектор циклов и `contentStarted` в `openrouter.ts`, единый TTFT `45s`, `computeAverageCheckerScore` в `ValidationBlock.tsx`, пересиженные версии `ValidationFiles`. |
| `System/Calibration/CalibrationV4/ValidationAudit4.md` | ✅ Актуально | — | Контрольный аудит V4 + первый живой прогон с `synthesizer` и `computeFinalVerdict` (18.12.2026) на 5 `BEST` (`R4 → V4`) и 4 `SLOP` (`S2 → V4`, 19/19 = 100% Recall, пробит `SLOP-07-D4` на x2, 0 ERR из 36 чекеров, 0 деградаций и 0 утечек меток в синтезаторе, сжатие шума на SLOP `73 → 38` = −48%, `BEST-0001` `warn → pass`, `BEST-0022` `warn → pass`, фиксация 404 на `relace/fp4`). |
| `System/Peregeneration/plan/PeregenerationPlan.md` | 📋 План не реализован | кода перегенератора нет; `agreedByBoth` пока не прокинут в `SynthesizedIssue` | Черновые заметки к этапу перегенерации (17.12.2026): отказ от отдельного поля `suspected` в пользу `severity` + `agreedByBoth` (`high`/`medium` и `agreedByBoth: true` — править обязательно, `low` + `agreedByBoth: false` — опционально) и техдолг по пробросу `agreedByBoth` через `synthesizer`. |
| `System/Metrics/plan/MetricsPlan.md` | 📋 План не реализован | 17 метрик в коде нет (только eval-шкалы 0–3) | 17 метрик: формулы/пороги/веса. В коде только retrieval-eval (4 шкалы 0–3); имён метрик спеки в `src/` нет. |
| `System/Learning/plan/LearningPlan.md` | 📋 План не реализован | `prisma.rule/weight/episode` в коде не используются (0 обращений) | 3 слоя (правила/веса/эпизоды), жизненный цикл правила. Модели `Rule/Weight/Episode` в Prisma есть, обращений `prisma.rule/weight/episode` в коде — 0. |
| `System/Learning/plan/LearningPresentation.md` | 📋 План не реализован | кодом не поддержана | Презентация обучения; кодом не поддержана. |
| `System/Accounting/plan/AccountingPlan.md` | 📋 План не реализован | учёта нет; `depletion` только читается, не инкрементится | Учёт после человека + 3 поста/день, износ knowledge/case. Учёта нет (`accounting` в `src/` — 0, `depletion` только читается/инициализируется). |
| `System/Prompt/plan/PromptPlan.md` | ⚠️ Частично реализован | самокритика и 17 метрик не реализованы (секции 00..09 есть) | Промпт-бук 00..09 (ранняя спека). Секции материализовались в generation assemble (`SECTION_ORDER 00..09`), самокритика/17 метрик — нет; `src/prompts/index.ts` — заглушка. |

## 10. Корень, сырьё и артефакты

### Служебное / ТЗ

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `DB_MIGRATIONS.md` | Служебное | ⚠️ Частично устарело | скрипты `db:migrate`/`db:push` в `package.json` описывают нерабочий для пулера путь (CLI висит) — рабочий путь только ручной из §3 документа; прямой зависимости от кода нет, сверено с `src/db/prisma.ts` (`PrismaPg`+`pg.Pool`) и `prisma7.config.ts` (`DATABASE_URL` как есть, пулер 6543, `sslmode`) | Инструкция по БД/миграциям для агентов: приложение ходит через `@prisma/adapter-pg`, Prisma CLI по пулеру 6543 висит (`prepared statement "s1" already exists`, с `pgbouncer=true` — shadow-БД), прямой `:5432` недоступен (P1001); рабочий протокол — SQL миграции локально (`migrate diff`) → применение через `pg` в транзакции → регистрация в `_prisma_migrations` → `generate` + смок-тест. Читать до первой команды к БД. |
| `models.md` | Служебное | ✅ Актуально | — | Реестр OpenRouter per-case (15.12.2026): DeepSeek V4.1 Flash 1214 (`relace/fp4` + `deepinfra/fp8` — решение владельца 15.12.2026, `relace/prime` убран; порядок: Relace первым, DeepInfra фолбэком) primary у `generation`/`title`/`cleaner`/`analyst`/`retrieve`/`groundedness`/`compliance`; `generation`/`title` 1214→1017→GLM, `analyst` 1214→Inkling→1017, остальные 1214→GLM/1017; `chunking` массовая экстракция — прежний DeepSeek 1017→GLM; провайдеры перечислены у всех моделей и перебираются по одному нашей лесенкой (`runProviderFallback`) до перехода на следующую модель; источник в коде — `src/config/model-registry.ts`. |
| `TZ/brief.md` | План/TЗ | ⚠️ Частично устарело | обучение по правкам/отмена правила не реализованы (Learning — plan-only) | Задание разработчику: рабочее место копирайтера, обучение по правкам, отмена правила. Как спецификация частично не реализована (Learning — plan-only, см. §9). |
| `TZ/README.md` | Служебное | ❌ Устарело | Python-шаблон и ссылки `rag-guide.md`/`extras/…` — файлов нет | Стартовый README (Python/contentgen-шаблон, `uv sync`, Anthropic) — против фактического TS-стека; внутренние ссылки (`rag-guide.md`, `extras/…`, `materials/sources.json`) в репозитории отсутствуют. |

### Сырьё чанкинга — `Facts:Case:Best/` (пути читают чанкеры; без изменений)

| Файл | Тип | Актуальность/реализация | Что устарело | Куда нарезается |
|---|---|---|---|---|
| `Facts:Case:Best/Knowledge/KNOWLEDGE.md` | Контент | 📦 Сырьё/промпт в коде | чанки KNOWLEDGE.md на диске отсутствуют (затёрты прогоном knowledge2) | `knowledge` (окно 300–600, перекрытие ~12%; читатель — `knowledge/config.ts` KNOWLEDGE_PATH). На диске сейчас только чанки из KNOWLEDGE2 (прогон knowledge2 затирает KNOW-####). |
| `Facts:Case:Best/Knowledge/KNOWLEDGE2.md` | Контент | 📦 Сырьё/промпт в коде | — | `knowledge` (второй источник, multi-label pillar 1–3; диспетчер `knowledge2`). |
| `Facts:Case:Best/CASE.md` | Контент | 📦 Сырьё/промпт в коде | — | `case` (68 чанков на диске, полный износ + cooldown; читатель — `case/config.ts`). |
| `Facts:Case:Best/FACTS.md` | Контент | 📦 Сырьё/промпт в коде | — | `fact` (F-0001…0071; читатель — `fact/chunk.ts`). |
| `Facts:Case:Best/BEST.md` | Контент | 📦 Сырьё/промпт в коде | — | `best` (64 эталона на диске, бывш. voice; читатель — `best/config.ts`). |
| `Facts:Case:Best/SWIPES.md` | Контент | 📦 Сырьё/промпт в коде | — | `swipe` (56 шаблонов; читатель — `swipe/config.ts`). |
| `Facts:Case:Best/AUDIENCE.md` | Контент | 📦 Сырьё/промпт в коде | — | `audience` (банк языка 40–65, 7 страхов; читатель — `audience/config.ts`). |
| `Facts:Case:Best/TOPICS.md` | Контент | 📦 Сырьё/промпт в коде | — | Справочник тем для `knowledge.topic` (`knowledge/config.ts` TOPIC_REFERENCE_PATH); также сидится в промпты. |
| `Facts:Case:Best/PILLARS.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | 4 пиллара + примеры стиля (абстракции подачи, без буквенных форматов); сидится в промпты (`seed-prompt-files.ts`), чанкер не читает. |
| `Facts:Case:Best/VOICE.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | Голос автора и ориентиры подачи (без линейных S-схем); сид; чанкинг-энричмент best этот файл не читает — справочник S-схем захардкожен в `src/scripts/chunking/best/llm-validating/config.ts`. |
| `Facts:Case:Best/STANDARD.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | Стандарты оформления; сидится (`seed-prompt-files.ts`). |
| `Facts:Case:Best/GUARDRAILS.md` | Промпт/правила | 📦 Сырьё/промпт в коде | — | Жёсткие запреты; сидится (`seed-prompt-files.ts`). |

### Промпты/правила — `Info_ForGeneration/` (сидятся в БД; без изменений)

Сид-список — `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` (20 файлов).

| Файл | Тип | Актуальность/реализация | Что устарело | Сидится |
|---|---|---|---|---|
| `Info_ForGeneration/CONTENT_LEVELS.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (L1–L4 Ханта) |
| `Info_ForGeneration/LESSONS.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (правила L1–L10) |
| `Info_ForGeneration/VOICE_FINGERPRINT.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (голос, 21 правило) |
| `Info_ForGeneration/STYLE_TRANSLATION.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (словарь AI→Пузат) |
| `Info_ForGeneration/PRODUCT_FACTS.md` | Контент | 📦 Сырьё/промпт в коде | — | да; также источник чанкинга fact |
| `Info_ForGeneration/title-examples.md` | Контент | 📦 Сырьё/промпт в коде | парсер пишет в `Skills/title-examples.md` (файла нет), сид читает эту версию | да (⚠️ парсер по умолчанию пишет в `Skills/title-examples.md` — копирование вручную) |
| `Info_ForGeneration/Generation_Judge_Rules.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (судья G5: 10 правил) |
| `Info_ForGeneration/Generation_Cleaner_Prompt.md` | Промпт | 📦 Сырьё/промпт в коде | в БД (`PromptGenerationsFiles` v9, актуален) | да (cleaner G2: SEARCH/REPLACE, read-only якорь, смягчение внутриблочной чистки) |
| `Info_ForGeneration/Validation_Analyst_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v4, засижен 14.12.2026 — явный контракт «один JSON-объект целиком») | да (главный аналитик валидации: разбор текста — summary, карта абзацев, реестры, повторы, наблюдения; числа-метрики досчитывает код в блок `metrics` паспорта, score не ставит; вход — текст + `pillar/topic/format` + опциональный `title?`, без `PILLARS`/`VOICE`) |
| `Info_ForGeneration/Validation_Groundedness_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v4, пересид 16.12.2026 — убран `score`, модель возвращает только `{checkerId, issues[]}`; сид — `seed-validation-files.ts`) | да (чекер groundedness: сверка каждого `claims[]` по `claimId` с бандлом; находки с полным объяснением 4–6+ предложений; `score` считает код; base-промт прибавляется рантаймом из `Validation_SubAgents_Base_Prompt`; вход — пост с `[Pn]` + паспорт + бандл) |
| `Info_ForGeneration/Validation_Compliance_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v5, пересид 16.12.2026 — убран `score`, модель возвращает только `{checkerId, issues[]}`; сид — `seed-validation-files.ts`) | да (`ValidationFiles` v5) — промт чекера compliance валидации: красные линии GUARDRAILS §1 (обещания, кликбейт, давление, штампы, реклама в лоб, политика); вход — тело поста с `[Pn]` + паспорт, без бандла; `score` считает код; base-промт и полный GUARDRAILS прибавляются рантаймом |
| `Info_ForGeneration/Validation_Voice_Tone_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v4, пересид 16.12.2026 — убран `score`, модель возвращает только `{checkerId, issues[]}`; сид — `seed-validation-files.ts`) | да (промт чекера voice_tone валидации: голосовой компас и 9 групп маркеров тона, режим максимальной полноты, severity medium/low; `score` считает код; вход — тело поста с `[Pn]` + компактный паспорт, без бандла и без заголовка; base-промт прибавляется рантаймом) |
| `Info_ForGeneration/Validation_AI_Tells_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v4, пересид 16.12.2026 — убран `score`, модель возвращает только `{checkerId, issues[]}`; сид — `seed-validation-files.ts`) | да (промт чекера ai_tells валидации: 20 именованных маркеров M01–M20, режим максимальной полноты, 4 общих исключения, границы с соседями, severity medium/low; `score` считает код; вход — тело поста с `[Pn]` + паспорт, без бандла и без заголовка) |
| `Info_ForGeneration/Validation_Structure_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v2, сид 16.12.2026 — сокращён до 632 строк и убран `score`; сид — `seed-validation-files.ts`) | да (промт чекера structure валидации: 8 маркеров С01–С08, тест разумного прочтения, 15 законных композиционных исключений, severity medium/low; `score` считает код; вход — тело поста с `[Pn]` + полный паспорт, без бандла и без заголовка) |
| `Info_ForGeneration/Validation_SubAgents_Base_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v4, пересид 16.12.2026; сид — `seed-validation-files.ts`) | да (единый базовый текст для субагентов-чекеров: каждая проблема отдельным пунктом с полным объяснением 4–6+ предложений; возврат только `checkerId` и `issues[]` без `score` и `metrics`; оценку и вердикт считает код) |
| `Info_ForGeneration/Validation_Synthesizer_Prompt.md` | 📦 Сырьё/промпт в коде | в БД (`ValidationFiles` v1, сид 16.12.2026; сид — `seed-validation-files.ts`) | да (готовый промпт агента-синтезатора валидации: объединение дублей по предварительно отсортированному списку замечаний 5 чекеров без потери данных и обоснований, с вычисткой ссылок на внутренние пункты/правила/маркеры и без директив редактору; иерархия приоритетов (`groundedness`>`structure`>`ai_tells`>`compliance`>`voice_tone`) для `severity` и акцентов; `dropped[]` только для 100% буквальных галлюцинаций (с запретом для `groundedness`); строгий JSON `{issues, dropped}` с `sourceIds[]` для Loss-Check; без `Validation_SubAgents_Base_Prompt`) |
| `Info_ForGeneration/Markers/biomarkers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (био-маркеры; также словарь regex-маркеров) |
| `Info_ForGeneration/Markers/emotional_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (эмоциональные маркеры; словарь regex-маркеров) |
| `Info_ForGeneration/Markers/fear_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (маркеры закрытия 7 страхов → `case.fearClosed`/`audience.fearType`; словарь regex) |
| `Info_ForGeneration/Markers/anti_markers.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (анти-маркеры; словарь regex; также статика title) |
| `Info_ForGeneration/Skills/SKILL.md` | Промпт | 📦 Сырьё/промпт в коде | — | да (Humanizer v4) |
| `Info_ForGeneration/Skills/copy-writing-principles.md` | Промпт | 📦 Сырьё/промпт в коде | — | да |
| `Info_ForGeneration/Skills/SKILL(Title_generation).md` | Промпт | 📦 Сырьё/промпт в коде | — | да (title-скилл) |
| `Info_ForGeneration/Skills/SKILL(copy-writing).md` | Промпт (агентный) | ⚠️ Частично устарело | не сидится и не читается кодом (сидится `copy-writing-principles.md`) | нет — не в seed-списке, кодом не используется (сидится другой файл — `copy-writing-principles.md`) |
| `Info_ForGeneration/Skills/SKILL(copy-editing).md` | Промпт (агентный) | ⚠️ Частично устарело | не сидится и не читается кодом | нет — не в seed-списке, кодом не используется |
| `Info_ForGeneration/Skills/SKILL(angel-finder).md` | Промпт (агентный) | ⚠️ Частично устарело | не сидится и не читается кодом | нет — не в seed-списке, кодом не используется (имя: `angel` = Angle Finder) |
| `Info_ForGeneration/Skills/SKILL(complience-checker).md` | Промпт (агентный) | ⚠️ Частично устарело | не сидится и не читается кодом | нет — не в seed-списке, кодом не используется (опечатка `complience` в имени сохранена) |

### Данные для ручной чистки промптов

| Файл | Тип | Актуальность/реализация | Что устарело | Назначение |
|---|---|---|---|---|
| `System/Generation/data/CleanedPromptsData.md` | Данные | 📦 Сырьё/промпт в коде | — | Unified-диффы всех правок cleaner (G1 assembled → G2 cleaned) по якорям CASE_0042/CASE_0053/KNOW-0006 — материал для однократной ручной чистки статических промпт-файлов (секции 02–07 из `PromptGenerationsFiles`); пути кода в шапке верны, сам файл — снимок данных, не норматив. |

### Артефакты (не доки; не перемещать — пути в коде)

| Группа | Актуальность/реализация | Что устарело | Что это |
|---|---|---|---|
| `System/Retrieval/eval/report/*.md` (30 файлов) | ✅ Актуально | — | Отчёты retrieval-eval судьи; формат совпадает с текущим `eval/report.ts`, путь захардкожен в `src/features/retrieval/eval/config.ts`. |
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
- **17 метрик / 5 тактов:** старая спека Этапов 2–4 (plan-only, заменена планом валидации v3; в коде — только retrieval-eval шкалы 0–3). Актуальная валидация: аналитик (паспорт) → чекеры 0..1 → синтезатор → редактор; см. `System/Validation/plan/ValidationPlan.md`. Схема БД — `System/Validation/schema.md`, план аналитика — `System/Validation/AnalyticAgent/plan/AnalyticAgentPlan.md`.
- **Retrieval v6:** recall → rrf → depletion → mmr → rerank → assemble; бюджет 50k токенов.
- **Generation G1–G7:** assemble → cleaner(diff) → multi×3 → judge×2 → title → persist; статусы `assembled→cleaned→drafted→judged→titled→done/failed`.
- **Промпт:** 10 секций 00..09, статика из БД `PromptGenerationsFiles` (сид из `Facts:Case:Best` + `Info_ForGeneration`, см. `seed-prompt-files.ts`).
- **Модели:** реестр `src/config/model-registry.ts` (per-case primary/fallback/fallback2, прибитый провайдер).
- **Стек:** Next.js 16, Prisma 7, Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx.
- **БД/миграции:** Supabase через пулер 6543; приложение — `@prisma/adapter-pg` (`src/db/prisma.ts`), Prisma CLI по пулеру висит — миграции только ручным протоколом (SQL локально → `pg` → регистрация); см. `DB_MIGRATIONS.md`.
