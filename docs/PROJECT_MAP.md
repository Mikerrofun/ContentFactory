# Карта документации проекта «Контент-завод»

Единый навигационный индекс по `/docs` (перегенерирован 09.12.2026 под структуру
`System/<часть>/{feature,plan,refactoring}`). Агент/разработчик: сначала найти часть системы ниже,
затем открыть файл нужного типа. Сначала — canonical feature, планы — история решений,
`_archive/` — заменённое (в шапке каждого файла указано, чем заменено).

Служебные авто-отчёты (`System/Retrieval/eval/report/*`, `System/Generation/runs/*`) построчно
не описаны — см. §10 «Артефакты».

Покрытие (аудит 09.12.2026): всего 124 `.md` в `docs/`; 20 автоотчётов `eval/report/` сгруппированы
в §10, остальные 104 (включая этот файл, `runs/`, `_archive/README.md`) перечислены по точным путям в §2–§11.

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

## 1. Дерево

```
docs/
├── PROJECT_MAP.md              ← этот файл (карта всей документации)
├── models.md                   ← какие модели/провайдеры OpenRouter для каких задач (реестр кейсов)
├── TZ/                         ← исходный бриф и оглавление ТЗ
├── System/                     ← системные доки: план, архитектура, этапы 1–6, frontend (Pipeline-Run, SSE), Shared (рефакторинги)
├── Facts:Case:Best/            ← базовый контент-сырьё (6 типов чанков)
├── Features(steps)/            ← планы и фичи чанкинга по типам + retrieval/generation
├── Info_ForGeneration/         ← промпты, правила, маркеры, скиллы для генерации
└── (eval/report, runs)         ← авто-генерируемые отчёты и прогоны (см. §8)
```

Пустые подпапки (только `.gitkeep` — заметок этого типа пока нет): `System/Architecture/feature`, `System/Architecture/refactoring`, `System/Retrieval/refactoring`, `System/Eval/refactoring`, `System/Pipeline/plan`, `System/Pipeline/refactoring`, `System/frontend/refactoring`, `System/Validation/feature`, `System/Validation/refactoring`, `System/Metrics/feature`, `System/Metrics/refactoring`, `System/Learning/feature`, `System/Learning/refactoring`, `System/Accounting/feature`, `System/Accounting/refactoring`, `System/Prompt/feature`, `System/Prompt/refactoring`. Полностью заполнены все три типа только у Chunking и Generation.

Быстрые маршруты:
- «Что за проект» → `TZ/brief.md`, `System/Architecture/plan/MainPlan.md` (исторический зонт).
- «Как нарезаются данные» → `System/Chunking/feature/*` (по типам), сырьё — `Facts:Case:Best/`.
- «Как собирается контекст» → `System/Retrieval/feature/RetrievalV6Feature.md`.
- «Как генерируется пост» → `System/Generation/feature/GenerationFeature.md` (КАНОН, включая judge/cleaner).
- «Заголовки» → `System/Generation/feature/TitleGenerationFeature.md`, парсер — `TitleParserFeature.md`.
- «Цены прогона» → `System/Pipeline/feature/PipelineCostsFeature.md`.
- «Фронт/SSE» → `System/frontend/feature/FrontendPipelineFeature.md`.
- «Качество/стиль/правила» → `System/Metrics/plan/MetricsPlan.md` (план), тексты — `Info_ForGeneration/` + `Facts:Case:Best/{PILLARS,VOICE,STANDARD,GUARDRAILS}.md`.

---

## 2. Architecture (сквозное; кода-фичи нет)

| Файл | Тип | Назначение |
|---|---|---|
| `System/Architecture/plan/MainPlan.md` | Plan (исторический зонт) | Главный план 6 этапов + хвост старого v3. По зонам заменён планами/фичами ниже; читать как контекст. |
| `System/Architecture/plan/ArchitecturePlan.md` | Plan (частично устарел) | Стек (Next.js 16, React 19, Prisma 7 + Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx), FSD-обещания, цепочка индексации. Список «6 фич» не совпадает с кодом: chunking — скрипты, validation/learning/accounting/bot — план-only/заглушки. |

## 3. Chunking (Этап 1; код — `src/scripts/chunking/`, `npm run chunk`)

Общий вход: `chunk.ts` диспетчит `fact|case|best|audience|swipe|knowledge|knowledge2`; специализированные энерго-проходы — `llm:validate`.

### feature/

| Файл | Назначение |
|---|---|
| `System/Chunking/feature/KnowledgeFeature.md` | knowledge: окно 300–600 (цель 500), перекрытие 12%, KNOW-####, LLM facts 3–7 + topic, pillar/format=null |
| `System/Chunking/feature/CaseFeature.md` | case: `CaseChunk` CASE_####, SINGLE_LINE-защита, валидация V1–V9, depletion/cooldown |
| `System/Chunking/feature/CaseFactsFeature.md` | case.facts: 5 фактов LLM-проходом + векторы фактов, очередь по `facts===null` |
| `System/Chunking/feature/FactsFeature.md` | fact (эталон per-type): общий `lib/` + `withRetry`, 71 FACTS + 27 PRODUCT_FACTS → 98 чанков, `canPublish` |
| `System/Chunking/feature/BestFeature.md` | best (бывш. voice): BEST-####, pillar/format из метаданных, 65 постов |
| `System/Chunking/feature/SwipeFeature.md` | swipe: SW-####, 5 секций → поля (whyItWorks/structure/…), Json через `Prisma.JsonNull` |
| `System/Chunking/feature/AudienceFeature.md` | audience: PHRASES_PER_CHUNK=3, emotion детерминированно, fearType 1–7 (LLM), 118 чанков |
| `System/Chunking/feature/EmbeddingsFeature.md` | Векторы pgvector для 624 чанков: `vector(4096)`, qwen3-embedding-8b, батч 32, гейт `validate-embed.ts` |
| `System/Chunking/feature/LlmContentFeature.md` | LLM-заполнение полей (167 чанков): `lib/llm/`, модели deepseek→glm, regex-маркеры |
| `System/Chunking/feature/ChunkingDatabase.md` | Служебный снимок БД чанков (02.12.2026): заполненность по типам, где поле участвует (recall/fusion/MMR/rerank/assemble) |

### plan/

| Файл | Назначение |
|---|---|
| `System/Chunking/plan/ChunkingPlanMain.md` | Главный план: clean→chunk→validate→load→embed→llm. ⚠️ Исторично: пишет `voice` (ныне `best`), «эмбеддинги не считаются» — неверно |
| `System/Chunking/plan/KnowledgePlan.md` | План knowledge v2 (BLOCK/OVERLAP, `KNOWLEDGE_TOPICS`) |
| `System/Chunking/plan/CasePlan.md` | План case (EXPECTED_CASE_COUNT=68, CASE_FIELDS, fearClosed) |
| `System/Chunking/plan/CaseFactsPlan.md` | План: добавить facts/factEmbeddings к case |
| `System/Chunking/plan/CaseSourceAnalysis.md` | Разбор структуры `CASE.md` (граница `## CASE_`, whitelist полей) |
| `System/Chunking/plan/FactsSourceAnalysis.md` | Разбор чанкинга fact: два формата карточек F-0001–0024/F-0025–0071 (плана у fact не было — только этот разбор + feature) |
| `System/Chunking/plan/BestPlan.md` | План best (EXPECTED_BEST_COUNT=65, V1–V9) |
| `System/Chunking/plan/SwipePlan.md` | План swipe (граница `**ЕДИНАЯ КАРТОЧКА ПОСТА**`) |
| `System/Chunking/plan/AudiencePlan.md` | План audience (`AudienceChunk` AUD-, 3 фразы) |
| `System/Chunking/plan/EmbeddingsPlan.md` | План векторов (миграция `add_chunk_embedding`, skip-по-хэшу) |
| `System/Chunking/plan/LlmContentPlan.md` | План LLM-заполнения per-type полей |
| `System/Chunking/plan/LlmContentFieldMap.md` | Карта LLM-заполняемых полей → где участвуют (бандл/метрики/износ) |
| `System/Chunking/plan/ChunkingArchitecturePlan.md` | Архитектура чанков: 2 изнашиваемых ядра (knowledge/case) + 4 эталонных пула; 5 слотов сборки, 3 поста/день одного типа |

### refactoring/

| Файл | Назначение |
|---|---|
| `System/Chunking/refactoring/AudienceRefactoringPlan.md` | Пере-нарезка audience «1 фраза = 1 чанк» → «1 чанк ≈ 3 фразы» (бывш. `src/scripts/chunking/audience/audienceRefactroring.md`) |
| `System/Chunking/refactoring/AudienceRefactoringFeature.md` | Отчёт о той же пере-нарезке (338→чанки по 3 фразы, повторный `llm:validate`) |

## 4. Retrieval (код — `src/features/retrieval/index.ts:35` `retrieveBundle()`)

Порядок стадий по коду: profile→recallCore→spices→union→dedup→depletion→гейт→MMR→rerank→assemble.

| Файл | Тип | Назначение |
|---|---|---|
| `System/Retrieval/feature/RetrievalV6Feature.md` | Feature (канон) | Реализация v6: `lib/rrf.ts` (RRF_K=60, PRIOR_K, FRESH_ALPHA), recall 0.55, depletion ≤0.7, MMR λ=0.7, rerank ядро+best/swipe, cap'ы (best 3/swipe 2/fact 10/audience 5), бюджет 50k, `retrieveBundle → BundleResult`, CLI `npm run retrieve` |
| `System/Retrieval/plan/RetrievalV6FullPlan.md` | Plan (реализован) | Полный план v6. Баннер в файле: ссылки на `steps/fusion/*`, `spices/caseProof.ts` — несуществующие модули, состав шагов брать из feature |
| `System/Retrieval/refactoring/.gitkeep` | — | Рефакторингов пока нет |

Архив retrieval (v2-план, короткий v6-план, старая копия фичи 30.11, презентация, flowState) — §11.

## 5. Generation (код — `src/features/generation/Generation/index.ts:53` `runGeneration`, G1–G7)

### feature/

| Файл | Назначение |
|---|---|
| `System/Generation/feature/GenerationFeature.md` | **КАНОН.** Слияние базы G1–G7 + judge/cleaner-дельты, сверено с кодом 09.12.2026: слепой судья (без t/угла), пул `DRAFT_ANGLES` (6 углов ×2 пиллара, фильтр по пиллару + seed=`generatedPostId`, t=0.8/0.95/1.1), cleaner diff-агент SEARCH/REPLACE (guard длина≤30%/цифры≤12%, секции 01 кодом не защищает), json-парсинг судьи, G7 пишет реальную модель победителя, цены шагов → `PipelineRun.costs` |
| `System/Generation/feature/TitleGenerationFeature.md` | Title-шаг G6: секции 00–05, ≤60 без обрезки, 3 попытки → throw, `TitleOutput{title,model,fallback,files,cost}` |
| `System/Generation/feature/TitleParserFeature.md` | Мини-парсер заголовков канала `webpuzat` (отчёт-стиль): код — `title/titpeParser/` (орфография в коде), CLI `npm run parse:titles`, выход `title-examples.md` |

### plan/

| Файл | Назначение |
|---|---|
| `System/Generation/plan/GenerationImprovePlan.md` | План улучшения G1..G7 (FSD-подпапки на шаг, `DraftJudge`, машина статусов). Реализован → см. канон |
| `System/Generation/plan/CleanerAgentPlan.md` | План cleaner-as-agent/diff (G2). Реализован частично: в файле баннер (токены 45000, GLM→Qwen, без защиты секции 01 в коде) |
| `System/Generation/plan/TitleGenerationPlan.md` | План title-шага (реализован; тело частично исторично — баннер в файле) |
| `System/Generation/plan/TitleParserPlan.md` | План парсера заголовков (реализован; фото-фильтр плана в коде отсутствует) |

### refactoring/

| Файл | Назначение |
|---|---|
| `System/Generation/refactoring/GenerationImproveRefactoringPlan.md` | План рефакторинга generation по блокам: честные model/fallback, fallback с контекстом + `withRetry`, title без body-fallback → throw, `loadRules` файлом целиком. Все пункты реализованы (бывш. опечатка `Generaton…` исправлена при переносе) |
| `System/Generation/refactoring/GenerationImproveRefactoringFeature.md` | Отчёт о реализации тех блоков (+`#refactoring`) |

## 6. Eval (код — `src/features/retrieval/eval/index.ts:13` `evalRetrieve()`; отчёты пишет в `System/Retrieval/eval/report/`)

| Файл | Тип | Назначение |
|---|---|---|
| `System/Eval/feature/EvalKitFeature.md` | Feature (канон) | 1 прогон = 1 строка `EvalRun` + файл-отчёт; judge+zod, `evalChatJSONWithFallback`, `force`/`pipelineRunId`, trace 8 стадий, 4 шкалы 0–3 |
| `System/Eval/plan/EvalKitPlan.md` | Plan (реализован) | План Retrieval Eval Kit (`eval/`, ключ `OPENROUTER_API_KEY_EVALKIT`) |

## 7. Pipeline (код — `src/features/pipeline/index.ts:17` `runPipeline()`)

| Файл | Тип | Назначение |
|---|---|---|
| `System/Pipeline/feature/PipelineFeature.md` | Feature | Оркестратор 5 шагов: pick→retrieve→eval→generate→save; EvalRun всегда (`force`) |
| `System/Pipeline/feature/PipelineRunFeature.md` | Feature | Корень прогона в БД: `PipelineRun`/`RetrievalBundle`, артефакты (`pipelineRunId`) |
| `System/Pipeline/feature/PipelineCostsFeature.md` | Feature | Цены по шагам в БД: `PipelineRun.costs` Json (миграция `add_pipeline_run_costs`), `recordPipelineRunCost`, tracked-учёт + частичная цена упавших шагов, `GET /api/pipeline/run?id=` → `{costs}`, итог считает фронт (`sumStepCosts`) |

## 8. Frontend / Pipeline-Run (код — `src/features/pipeline-run/`, API в `src/app/api/`)

| Файл | Тип | Назначение |
|---|---|---|
| `System/frontend/feature/FrontendPipelineFeature.md` | Feature (канон) | SSE-контракт, `emit`+цены, cleaner v2, angleId/pillars, judge cost/version, роуты `/api/anchors` + `/api/pipeline/run` (POST SSE + GET costs + DELETE) + `/api/summarize`, стор (localStorage), UI, копирование блока/карточки, скачивание HTML-снапшота, дедлайны без зависаний |
| `System/frontend/plan/FrontendPipelinePlan.md` | Plan (реализован) | Полный план фичи: контракт SSE, поля, UI-структура, FSD-раскладка (имя файла при переносе: `fronten…` → `Frontend…`) |

## 9. Plan-only зоны и Prompt (кода нет — только спеки, в каждой шапка-баннер)

| Файл | Назначение |
|---|---|
| `System/Validation/plan/ValidationPlan.md` | 5 тактов (черновик→self-check→исправление→повтор→финал) + 17 метрик, гейт `gate.ts`. НЕ РЕАЛИЗОВАНО |
| `System/Validation/plan/ValidationPresentation.md` | Презентация валидации (дубль простым языком) |
| `System/Metrics/plan/MetricsPlan.md` | 17 метрик: формулы/пороги/веса (1–4 детерм, 5 LLM, 6–10 детерм, 11–17 LLM-ранжирование). НЕ РЕАЛИЗОВАНО как система |
| `System/Learning/plan/LearningPlan.md` | 3 слоя (правила/веса/эпизоды), жизненный цикл правила. НЕ РЕАЛИЗОВАНО (только Prisma-модели) |
| `System/Learning/plan/LearningPresentation.md` | Презентация обучения |
| `System/Accounting/plan/AccountingPlan.md` | Учёт после человека + 3 поста/день, износ knowledge/case. НЕ РЕАЛИЗОВАНО |
| `System/Prompt/plan/PromptPlan.md` | Промпт-бук 00..09 (ранняя спека). ЧАСТИЧНО: секции материализовались в generation assemble; самокритика/17 метрик — нет |

## 10. Корень, сырьё и артефакты

### Служебное / ТЗ

| Файл | Тип | Назначение |
|---|---|---|
| `models.md` | Служебное | Реестр OpenRouter per-case: `chunking`/`retrieve` DeepSeek→GLM; `generation`/`title` GLM→DeepSeek→Qwen2; `cleaner` GLM→Qwen. Все с прибитым провайдером. Источник в коде — `src/config/model-registry.ts` |
| `TZ/brief.md` | План/TЗ | Исходный бриф разработчику (26 строк): продукт Роман Пузат/Пузат.ру, 6 этапов, деплой, OpenRouter-only |
| `TZ/README.md` | Служебное | Стартовый README (Python/contentgen-шаблон); его внутренние ссылки (`rag-guide.md`, `extras/…`) в репозитории отсутствуют — досуществующий битый набор |

### Сырьё чанкинга — `Facts:Case:Best/` (пути читают чанкеры; без изменений)

| Файл | Тип | Куда нарезается |
|---|---|---|
| `Facts:Case:Best/Knowledge/KNOWLEDGE.md` | Контент | `knowledge` (окно 300–600, перекрытие ~12%) |
| `Facts:Case:Best/Knowledge/KNOWLEDGE2.md` | Контент | `knowledge` (второй источник, multi-label pillar 1–3) |
| `Facts:Case:Best/CASE.md` | Контент | `case` (CASE_0001…0069, полный износ + cooldown) |
| `Facts:Case:Best/FACTS.md` | Контент | `fact` (F-0001…0071) |
| `Facts:Case:Best/BEST.md` | Контент | `best` (64–67 эталонов, бывш. voice) |
| `Facts:Case:Best/SWIPES.md` | Контент | `swipe` (56 шаблонов) |
| `Facts:Case:Best/AUDIENCE.md` | Контент | `audience` (банк языка 40–65, 7 страхов) |
| `Facts:Case:Best/TOPICS.md` | Контент | Справочник тем для `knowledge.topic` (также сидится в промпты) |
| `Facts:Case:Best/PILLARS.md` | Промпт/правила | 4 пиллара + типы A–M (сидится в промпты) |
| `Facts:Case:Best/VOICE.md` | Промпт/правила | Голос автора + S-схемы S1–S15 (чанкинг-энричмент + сид) |
| `Facts:Case:Best/STANDARD.md` | Промпт/правила | Стандарты оформления (сидится) |
| `Facts:Case:Best/GUARDRAILS.md` | Промпт/правила | Жёсткие запреты (сидится) |

### Промпты/правила — `Info_ForGeneration/` (сидятся в БД; без изменений)

| Файл | Тип | Сидится |
|---|---|---|
| `Info_ForGeneration/CONTENT_LEVELS.md` | Промпт | да (L1–L4 Ханта) |
| `Info_ForGeneration/LESSONS.md` | Промпт | да (правила L1–L10) |
| `Info_ForGeneration/VOICE_FINGERPRINT.md` | Промпт | да (голос, 21 правило) |
| `Info_ForGeneration/STYLE_TRANSLATION.md` | Промпт | да (словарь AI→Пузат) |
| `Info_ForGeneration/PRODUCT_FACTS.md` | Контент | да; также источник чанкинга fact |
| `Info_ForGeneration/title-examples.md` | Контент | да (выход парсера заголовков; ⚠️ парсер по умолчанию пишет в `Skills/title-examples.md` — копирование вручную) |
| `Info_ForGeneration/Generation_Judge_Rules.md` | Промпт | да (судья G5: 10 правил) |
| `Info_ForGeneration/Generation_Cleaner_Prompt.md` | Промпт | да (cleaner G2: SEARCH/REPLACE) |
| `Info_ForGeneration/Markers/biomarkers.md` | Промпт | да (био-маркеры: возраст/семья/профессии/здоровье; также словарь regex-маркеров) |
| `Info_ForGeneration/Markers/emotional_markers.md` | Промпт | да (эмоциональные маркеры; словарь regex-маркеров) |
| `Info_ForGeneration/Markers/fear_markers.md` | Промпт | да (маркеры закрытия 7 страхов → `case.fearClosed`/`audience.fearType`; словарь regex) |
| `Info_ForGeneration/Markers/anti_markers.md` | Промпт | да (анти-маркеры, −adaptability для L1–L2; словарь regex; также статика title) |
| `Info_ForGeneration/Skills/SKILL.md` | Промпт | да (Humanizer v4) |
| `Info_ForGeneration/Skills/copy-writing-principles.md` | Промпт | да |
| `Info_ForGeneration/Skills/SKILL(Title_generation).md` | Промпт | да (title-скилл) |
| `Info_ForGeneration/Skills/SKILL(copy-writing).md` | Промпт (агентный) | нет — кодом не используется |
| `Info_ForGeneration/Skills/SKILL(copy-editing).md` | Промпт (агентный) | нет — кодом не используется |
| `Info_ForGeneration/Skills/SKILL(angel-finder).md` | Промпт (агентный) | нет — кодом не используется (имя: `angel` = Angle Finder) |
| `Info_ForGeneration/Skills/SKILL(complience-checker).md` | Промпт (агентный) | нет — кодом не используется (опечатка `complience` в имени сохранена) |

### Артефакты (не доки; не перемещать — пути в коде)

| Группа | Что это |
|---|---|
| `System/Retrieval/eval/report/*.md` | Отчёты retrieval-eval судьи по кейсам; путь захардкожен в `src/features/retrieval/eval/config.ts` |
| `System/Generation/runs/generation-path-3.md` | Полный снапшот шагов 3 прогонов (33 842 строки) — историческая выборка, не норматив |
| `System/Generation/runs/audit/audit.md` | Ручной аудит 11 якорей (старый vs новый путь) — входной материал канона generation |
| `System/Generation/run.md` | Снапшот 4 постов со старой моделью вне реестра — историческая выборка |

## 11. Архив `_archive/` (superseded; в шапке файла — чем заменён)

| Файл | Заменён |
|---|---|
| `System/_archive/README.md` | — (индекс архива) |
| `System/_archive/generation/featureGenerationImprove.md` | `Generation/feature/GenerationFeature.md` |
| `System/_archive/generation/GenerationJudge_Cleaner_ImproveFeature.md` | `Generation/feature/GenerationFeature.md` (влита дельта) |
| `System/_archive/generation/FeatureGeneration.md` | `Generation/feature/GenerationFeature.md` (v1) |
| `System/_archive/generation/generationFeature.md` | `Generation/feature/GenerationFeature.md` (v1 дубль) |
| `System/_archive/generation/GenerationPlan.md` | `Generation/feature/GenerationFeature.md` + `Generation/plan/GenerationImprovePlan.md` (v1 план) |
| `System/_archive/generation/TitleSpec.md` | `Generation/feature/TitleGenerationFeature.md` |
| `System/_archive/eval/EvalDBPlan.md` | `Eval/feature/EvalKitFeature.md` (`EvalRun`) |
| `System/_archive/retrieval/RetrievalPlan.md` | `Retrieval/feature/RetrievalV6Feature.md` (ранний план v2) |
| `System/_archive/retrieval/RetrievalVersion6Plan.md` | `Retrieval/plan/RetrievalV6FullPlan.md` (короткий дубль) |
| `System/_archive/retrieval/RetrieveFeature.md` | `Retrieval/feature/RetrievalV6Feature.md` (копия от 30.11.2026) |
| `System/_archive/retrieval/PresentationRetrieve.md` | `Retrieval/feature/RetrievalV6Feature.md` (презентация) |
| `System/_archive/retrieval/flowState.md` | `Retrieval/feature/RetrievalV6Feature.md` (устаревшие стадии) |
| `System/_archive/chunking/chunkPresentation.md` | `Chunking/plan/ChunkingArchitecturePlan.md` |

### 3.9. Eval / Pipeline

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Eval/EvalPlan.md` | План/TЗ | Retrieval Eval Kit: модуль `eval/`, 4 шкалы 0–3 (coherence/coverage/legibility/noise), composite=среднее, trace 8 стадий, ключ `OPENROUTER_API_KEY_EVALKIT`. |
| `System/Eval/EvalDBPlan.md` | План/TЗ | Ранний план записи eval в БД (таблица `RetrieveTracking`, tracker/final) — **заменён** единой таблицей `EvalRun` (см. `Feature_EvalKit.md`). |
| `System/Eval/Feature_EvalKit.md` | Фича-описание | Реализация EvalKit: 1 прогон = 1 строка `EvalRun` + файл-отчёт; judge+zod (v2), `evalChatJSONWithFallback` (deepseek→glm, fallback с ретраями), `force`/`pipelineRunId`, trace 8 стадий, `proxy`. |
| `System/Pipeline/featurePipeline.md` | Фича-описание | Оркестратор 5 шагов: pick→retrieve→eval→generate→save. `src/features/pipeline/`, `pickAnchorByPillar`, EvalRun всегда (force). |
| `System/Pipeline/PipelineRun.md` | Служебное | Запуск pipeline: `npm run pipeline -- PROOF [topic] [format]`; DI, поток 5 шагов, `pipelineRunId`. |
| `System/Pipeline/features/FeaturePipelineCosts.md` | Фича-описание | Реализация цены по шагам в системе: `PipelineRun.costs` Json (миграция `add_pipeline_run_costs`), `recordPipelineRunCost`/`recordCost` в pipeline→Generation, tracked-учёт всех попыток + частичная цена упавших шагов из накопленных `partialCosts` (`recordCostOnce` идемпотентен; eval — через `err.cost`), `cost` убран из SSE-событий, чтение `GET /api/pipeline/run?id=` → `{costs}`, итог считает фронт (`sumStepCosts`). |

### 3.9.1 Shared (рефакторинги)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Shared/Refactoring/RetryDefaultsRefactoring.md` | Рефакторинг | Единый дефолт ретрая на весь репозиторий (`RETRY_DEFAULTS` в `shared/lib/net/with-retry.ts`: attempts/backoff/validateAttempts), отмена HTTP-запросов через существующие корневые/шаговые `AbortController` без per-request таймаута, ускорение пайплайна (retrieval recall параллельно, eval параллельно со сборкой промпта, cleaner ждёт промис). Структура папки: `Feature/` (описания фич shared), `Refactoring/` (заметки рефакторингов), `Plan/` (планы). |

### 3.10 Frontend / Pipeline-Run (дашборд, SSE)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/frontend/frontendPipeline/frontenPipeline_Plan.md` | План/TЗ | Полный план фичи: контракт SSE-событий, поля, UI-структура, FSD-раскладка. |
| `System/frontend/frontendPipeline/feature.md` | Фича-описание | Реализация: SSE-контракт, `emit`+`totalCost`, cost/usage, cleaner v2, angleId/pillars, judge cost/version, роуты `/api/anchors` + `/api/pipeline/run` (POST SSE + DELETE) + `/api/summarize` (stateless микро-summary, хардкод GLM), стор (localStorage), UI, копирование данных блока и всей карточки (в т.ч. в статичном снапшоте), скачивание HTML-снапшота, дедлайны без зависаний (gen 15 мин + по шагам, eval 5 мин, route 25 мин), карта файлов/env. |

---

## 4. Блок `Facts:Case:Best/` — базовый контент-сырьё

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Facts:Case:Best/Knowledge/KNOWLEDGE.md` | Контент/данные | Прозаическое ядро (биография/путь/бизнес Романа, ~1109 слов) → `knowledge`. Нарезка окном 300–600 слов (перекрытие ~12%). LLM извлекает facts 3–7 + topic; pillar/format=null. depletion=0. |
| `Facts:Case:Best/Knowledge/KNOWLEDGE2.md` | Контент/данные | Второй источник ядра (`chunk knowledge2`, id с KNOW-0004). Multi-label pillar 1–3, режим `--pillars-only`. Матчинг по пересечению pillar. |
| `Facts:Case:Best/CASE.md` | Контент/данные | 68–69 кейсов учеников (CASE_0001…0069) → `case`. Поля source/proof/date/topic/pillar(PROOF)/START/GOAL/ACTIONS/RESULT/INSIGHT/STEP; fearClosed 1–7; depletion/cooldown. Полный износ. |
| `Facts:Case:Best/FACTS.md` | Контент/данные | 71 карточка-история про автора (F-0001…0071) → `fact`. Два формата карточек. Поля Период/Сцена/Контекст/Что произошло/Вывод/Эмоция/Можно публично/Запреты/Теги. canPublish yes/partial/no. |
| `Facts:Case:Best/BEST.md` | Контент/данные | 64–67 эталонных «золотых» постов → `best` (бывш. voice). Поле Пиллар (HUMAN/METHOD/PROOF/TRUST), Формат A–M, S-схемы S1–S15, типы финалов, маркеры. Эталон стиля для few-shot. |
| `Facts:Case:Best/SWIPES.md` | Контент/данные | 56 карточек-шаблонов чужих постов (5 секций) → `swipe`. META/КЛАССИФИКАЦИЯ/ТЕГИ/TEXT/РАЗБОР (whyItWorks/structure/patternsToBorrow/doNotCopy/adaptation). pillar HUMAN 42/METHOD 13/PROOF 1. |
| `Facts:Case:Best/AUDIENCE.md` | Контент/данные | Банк живого языка аудитории 40–65 → `audience`. 7 страхов, фразы-узнавание дословно. 1 чанк ≈ 3 фразы. Основа `adaptability` и слота «узнавание». |
| `Facts:Case:Best/TOPICS.md` | Контент/данные | Справочник тем/ниш для `knowledge.topic`. 8 базовых тем (контентные сайты, монетизация, обучение, трафик, делегирование, предпринимательство, реинвестирование, личный бренд). |
| `Facts:Case:Best/PILLARS.md` | Промпт/правила | 4 пиллара (PROOF/METHOD/TRUST/HUMAN) + типы постов A–M. Ортогонально CONTENT_LEVELS и LESSONS. pillar: у best/swipe/case один, у knowledge 1–3. |
| `Facts:Case:Best/VOICE.md` | Промпт/правила | Описание голоса/стиля Романа + каталог S-схем S1–S15 и типов финалов. Спокойная уверенность наставника, анти-иллюзии + маршрут. |
| `Facts:Case:Best/STANDARD.md` | Промпт/правила | Стандарты оформления постов: заголовок ≤60, одна мысль на абзац, короткие предложения 6–12 слов, один финальный приём, без перебора оформления. |
| `Facts:Case:Best/GUARDRAILS.md` | Промпт/правила | Жёсткие гарды: нельзя «гарантированно/100%/без усилий», выдуманные цифры/кейсы/регалии. Если факта нет — гипотеза/пример/вопрос/принцип. Безопасный микро-шаг = 10–30 мин с телефона. |

---

## 5. Блок `Features(steps)/` — планы и фичи чанкинга

### 5.1. Общий план чанкинга

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Features(steps)/Chunking/ChunkingPlanMain.md` | План/TЗ | Главный план: пайплайн clean→chunk→validate→load→embed→llm, 6 типов. Per-type чанкер + общий `lib/` + `withRetry`. Весь контент в `text` (он же в вектор). Износ: knowledge по фактам, case полный, эталоны почти нет. |

### 5.2. Чанкинг по типам

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Features(steps)/Chunking/knowledge/knowledgePlan.md` | План/TЗ | План knowledge v2: BLOCK 300/600/500, OVERLAP 0.12, `KNOWLEDGE_TOPICS`, счётчик динамический, depletion=0. facts/factEmbeddings — LLM-проход. |
| `Features(steps)/Chunking/knowledge/KnowledgeFeature.md` | Фича-описание | Реализация knowledge: окно 300–600 (цель 500), перекрытие 12%, KNOW-####. LLM facts 3–7 + topic + векторы. pillar/format=null. |
| `Features(steps)/Chunking/case/case.md` | План/TЗ | Разбор структуры CASE.md: шапка отсекается, граница `## CASE_`, whitelist полей, text=6 секций. fearClosed/embedding=null. |
| `Features(steps)/Chunking/case/casePlan.md` | План/TЗ | План case: EXPECTED_CASE_COUNT=68, CASE_FIELDS, TEXT_ORDER, fearClosed (7 страхов, заполнит LLM), load без canPublish, depletion=1.0. |
| `Features(steps)/Chunking/case/CaseFeature.md` | Фича-описание | Реализация case: `CaseChunk` (id CASE_####, text, topic, pillar, fearClosed, depletion, cooldownUntil), SINGLE_LINE-защита, валидация V1–V9. |
| `Features(steps)/Chunking/case/CaseFactsPlan.md` | План/TЗ | План добавления facts/factEmbeddings к case: 5 фактов, расширить `case/llm-validating`, `getChunksMissing` по facts===null. |
| `Features(steps)/Chunking/case/CaseFactsFeature.md` | Фича-описание | Реализация case.facts: FACTS_MIN=MAX=5, LLM-проход + векторы фактов (ключ `OPENROUTER_API_KEY_EMBEDING`), очередь по facts===null. |
| `Features(steps)/Chunking/facts/facts.md` | План/TЗ | Разбор чанкинга fact: два формата карточек (F-0001–0024 / F-0025–0071), canPublish yes/partial/no, PRODUCT_FACTS id=PF-0001. |
| `Features(steps)/Chunking/facts/FactsFeature.md` | Фича-описание | Реализация fact (эталон per-type): общий `lib/` + `withRetry` (3 попытки), 71 FACTS + 27 PRODUCT_FACTS → 98 чанков, миграция `add_canpublish`. |
| `Features(steps)/Chunking/best/bestPlan.md` | План/TЗ | План best: EXPECTED_BEST_COUNT=65, BEST_FIELDS, PILLAR_VALUES, валидация V1–V9, load upsert `{type:"best",...}`. |
| `Features(steps)/Chunking/best/BestFeature.md` | Фича-описание | Реализация best (voice→best): id BEST-####, pillar/format из метаданных, sScheme/closingType/markers/embedding=null (LLM позже), 65 постов. |
| `Features(steps)/Chunking/swipe/swipePlan.md` | План/TЗ | План swipe: EXPECTED_SWIPE_COUNT=56, граница `**ЕДИНАЯ КАРТОЧКА ПОСТА**`, SWIPE_FIELDS, секция 5 → 4 массива. |
| `Features(steps)/Chunking/swipe/SwipeFeature.md` | Фича-описание | Реализация swipe: `SwipeChunk` (id SW-####, text, pillar, format, whyItWorks/structure/patternsToBorrow/doNotCopy), Json через `Prisma.JsonNull`. |
| `Features(steps)/Chunking/audience/audiencePlan.md` | План/TЗ | План audience: `AudienceChunk` (id AUD-, text 3 фразы, emotion, fearType, phrases), fearType 1..7\|null, вектор — позже. |
| `Features(steps)/Chunking/audience/AudienceFeature.md` | Фича-описание | Реализация audience: PHRASES_PER_CHUNK=3, emotion детерминированно, fearType 1–7 (LLM), 118 чанков, без вектора. |
| `Features(steps)/Chunking/embeddings/embeddingPlan.md` | План/TЗ | План векторов: 624 чанка, размерность 4096, модель qwen, миграция `add_chunk_embedding`, `lib/embed/` skip-по-хэшу. |
| `Features(steps)/Chunking/embeddings/EmbeddingsFeature.md` | Фича-описание | Универсальные эмбеддинги (pgvector) для 624 чанков: `chunkEmbedding vector(4096)`, модель `qwen/qwen3-embedding-8b`, батч 32, гейт `validate-embed.ts`. |
| `Features(steps)/Chunking/llm-content/llmContent.md` | Промпт/правила | Карта LLM-заполняемых полей: case.fearClosed, best.sScheme/closingType/markers, audience.fearType, knowledge.facts/topic + как встроены в бандл/метрики/износ. |
| `Features(steps)/Chunking/llm-content/llmContentPlan.md` | План/TЗ | План LLM-заполнения: общий клиент OpenRouter с фоллбэком, per-type валидация полей, запись одного поля по id, 3 повтора → null+failed. |
| `Features(steps)/Chunking/llm-content/llmContentFeature.md` | Фича-описание | Реализация LLM-заполнения (167 чанков): `lib/llm/` (openrouter/with-fallback/concurrency), модели deepseek-v4.1-flash-1017→glm-5.3-flash, regex-маркеры 355 правил. |

### 5.3. Retrieval / Generation (фичи)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Features(steps)/Retrieval/RetrieveFeature.md` | Фича-описание | Retrieval v2/v6: роли anchor/donor/case_proof/best/swipe/fact/audience, recall ≥0.55 K=120, `lib/rrf.ts`, depletion ≤0.7, MMR λ=0.7, rerank ядро+best/swipe, cap'ы, бюджет 50k. |
| `Features(steps)/Generation/generationFeature.md` | Фича-описание | Генерация сырого поста из `BundleResult` + оркестратор pipeline. Промпт 10 секций `00..09`, `generateTitle` ≤60, `pickAnchorByPillar` `(1−depletion)^α`, EvalRun всегда. |

---

## 6. Блок `Info_ForGeneration/` — промпты и правила

### 6.1. Правила и уровни

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Info_ForGeneration/CONTENT_LEVELS.md` | Промпт/правила | Уровни глубины L1–L4 (лестница Ханта): L1 40–50%, L2 30–35%, L3 10–15%, L4 5–10%. Серия 2–3 поста L1–L2; 3 L4 подряд запрещено. Уровень = угол подачи. |
| `Info_ForGeneration/LESSONS.md` | Промпт/правила | Канонические правила L1–L10 из правок Романа. L2 заголовок ≤60, L7 простая лексика 40+, L9 подача цифр, L10 матрица роли кейса (cooldown 180/60/30). |
| `Info_ForGeneration/VOICE_FINGERPRINT.md` | Промпт/правила | 21 структурное правило голоса Пузата: именуй сцену, договаривай референт, короткие предложения 6–12 слов, «вы» не «ты», один closing-приём. |
| `Info_ForGeneration/STYLE_TRANSLATION.md` | Промпт/правила | Словарь «AI говорит → Пузат говорит»: корпоративное→разговорное, абстракция→конкретный страх, сложно→проще, бренд-термины. |
| `Info_ForGeneration/Generation_Judge_Rules.md` | Промпт/правила | 10 правил судьи драфтов: живой язык 6–12 слов, без AI-паттернов, голос автора, без обещаний, целостность/финал, польза «И что», близость. |
| `Info_ForGeneration/Generation_Cleaner_Prompt.md` | Промпт/правила | Микропромпт чистильщика промпта: ничего не теряем (числа/имена/даты ровно раз), секцию 01 не трогать, порядок 00..09 сохранять. |
| `Info_ForGeneration/PRODUCT_FACTS.md` | Контент/данные | Паспорт проверенных продуктовых/числовых фактов (number-guard): цены/сроки/обороты; чего НЕ обещаем; TODO(Роман). |
| `Info_ForGeneration/title-examples.md` | Контент/данные | Примеры заголовков (webpuzat/BEST/SWIPE) с разбором приёмов (образ/цифра/вопрос/контраст/признание). |

### 6.2. Маркеры

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Info_ForGeneration/Markers/biomarkers.md` | Промпт/правила | Био-маркеры (+ к human_factor): возраст 30–80, семья, профессии 40–65 (исключены айти/маркетолог/дизайнер), здоровье, география. |
| `Info_ForGeneration/Markers/emotional_markers.md` | Промпт/правила | Эмоциональные маркеры (+ к human_factor): страхи, выгорание, сомнения, перелом/катарсис, радость без пафоса, семейный контекст. |
| `Info_ForGeneration/Markers/fear_markers.md` | Промпт/правила | Маркеры закрытия 7 страхов (индексация case.fearClosed/audience.fearType). Каждый закрытый страх → + к adaptability. |
| `Info_ForGeneration/Markers/anti_markers.md` | Промпт/правила | Анти-маркеры (− к adaptability для L1–L2): тех-жаргон, бизнес-абстракции, пенальти за доход >500к/мес. |

### 6.3. Скиллы

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Info_ForGeneration/Skills/SKILL.md` | Промпт/правила | Humanizer v4 — убрать паттерны ИИ-письма (§1–§22): постановка/ритм/раздувание/форматирование/остатки чата. |
| `Info_ForGeneration/Skills/SKILL(copy-writing).md` | Промпт/правила | Написание конверсионных текстов с нуля: диагностика A/B/C, гейт 3 вопроса, принципы, No AI Tells, CTA-формулы. |
| `Info_ForGeneration/Skills/copy-writing-principles.md` | Промпт/правила | Вырезка принципов copy-writing для постов (без лендинг-фреймворка): ясность/выгоды/конкретность/язык клиента, punch 1–2. |
| `Info_ForGeneration/Skills/SKILL(copy-editing).md` | Промпт/правила | Редактирование текста через 7 проходов (Clarity/Voice/So What/Prove It/Concreteness/Emotion/Zero Risk), режимы A/B/C, экспертная панель. |
| `Info_ForGeneration/Skills/SKILL(Title_generation).md` | Промпт/правила | Генерация одного заголовка ≤60 без кликбейта: главная мысль → 3–5 вариантов → лучший; 6 антипаттернов. |
| `Info_ForGeneration/Skills/SKILL(angel-finder).md` | Промпт/правила | Angle Finder: генерация свежих углов/хуков (Direct/Translocate), 7 шагов, 20–26 карточек, топ-3. |
| `Info_ForGeneration/Skills/SKILL(complience-checker).md` | Промпт/правила | Проверка direct-response на комплаенс (Meta/Google/TikTok/YouTube/ClickBank): классификация, 7 грехов FB, оценка X/10. |

---

## 7. Блок `Features/` (пустой маркер)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `Features/` | — | Папка-маркер без собственных .md (основное содержимое фич — в `Features(steps)/` и `System/`). |

---

## 8. Служебные авто-отчёты (группы, без построчного описания)

Эти файлы генерируются автоматически и пересоздаются при прогонах. Агентам обычно не нужно читать
их целиком — достаточно знать, что они существуют и где.

| Группа | Тип | Что это |
|---|---|---|
| `System/Retrieval/eval/report/*.md` | Служебное | Отчёты LLM-судьи retrieval по кейсам (CASE_00xx / KNOW-000x + дата). Прогон = файл. |
| `System/Retrieval/runs/*.md` | Служебное | Снапшоты/бандлы прогонов retrieval (`KNOW-0001.bundle(version retrieve N)`, `new`) для сравнения версий. |
| `System/Generation/runs/*.md` | Служебное | Прогоны генерации по кейсам (CASE_0033/0045, KNOW-0002). |
| `**/.DS_Store` | Служебное | Метаданные macOS, игнорировать. |

---

## 9. Сквозные сущности (глоссарий)

- **6 типов чанков:** `knowledge`, `case` (изнашиваемые ядра) + `fact`, `best` (бывш. voice), `swipe`, `audience` (эталоны).
- **5 типов постов / 4 пиллара:** HUMAN / PROOF / METHOD / TRUST (+PROOF-«мой путь»); типы A–M.
- **17 метрик / 5 тактов:** спеки Этапов 2–4 (plan-only; в коде — только retrieval-eval шкалы 0–3).
- **Retrieval v6:** recall → rrf → depletion → mmr → rerank → assemble; бюджет 50k токенов.
- **Generation G1–G7:** assemble → cleaner(diff) → multi×3 → judge×2 → title → persist; статусы `assembled→cleaned→drafted→judged→titled→done/failed`.
- **Промпт:** 10 секций 00..09, статика из БД `PromptGenerationsFiles` (сид из `Facts:Case:Best` + `Info_ForGeneration`, см. `seed-prompt-files.ts`).
- **Модели:** реестр `src/config/model-registry.ts` (per-case primary/fallback/fallback2, прибитый провайдер).
- **Стек:** Next.js 16, Prisma 7, Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx.
