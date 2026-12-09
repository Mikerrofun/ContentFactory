# Карта документации проекта «Контент-завод»

Навигационный файл по всей документации в `/docs`. Содержит дерево папок и таблицу по каждому
содержательному документу: путь, тип, назначение и ключевые пункты. Служебные авто-отчёты
(`System/Retrieval/eval/report/*`, `System/Retrieval/runs/*`, `System/Generation/runs/*`, `.DS_Store`)
не описаны построчно — они собраны в конце как группы.

Как пользоваться: агент/разработчик сначала смотрит нужный блок ниже, по таблице находит файл,
затем открывает сам файл. Цель — понять, «что где лежит и о чём», не читая все 90+ документов.

---

## 0. Легенда типов

| Тип | Что значит |
|---|---|
| **План/TЗ** | План реализации или техническое задание (что делать, этапы, поля, пороги). |
| **Фича-описание** | Описание уже реализованной фичи (структура кода, поведение). |
| **Контент/данные** | Базовый контент/сырьё (кейсы, факты, эталоны, банк языка). |
| **Промпт/правила** | Промпты, чек-листы, словарь, правила и метрики качества. |
| **Презентация** | Простое объяснение для людей (без кода). |
| **Служебное** | Команды запуска, конфиги, снимки БД, оглавления. |

## 1. Карта блоков верхнего уровня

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

Быстрый маршрут по типовым задачам:
- «Что за проект и из чего состоит» → `TZ/brief.md`, `System/MainPLAN.md`.
- «Как устроены данные/чанки» → `System/Chunks/chunks.md`, `Facts:Case:Best/*`.
- «Как собирается контекст (retrieval)» → `System/Retrieval/*`, `Features(steps)/Retrieval/*`.
- «Как генерируется пост» → `System/Generation/*`, `Features(steps)/Generation/*`, `System/Prompt/prompt.md`.
- «Правила качества/стиля/метрики» → `System/Metrics/metrics.md`, `Info_ForGeneration/*`.
- «Фронт/дашборд прогонов (SSE)» → `System/frontend/frontendPipeline/feature.md` (+ `frontenPipeline_Plan.md`).

---

## 1.1. Модели и провайдеры (OpenRouter)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `models.md` | Служебное | Справочник моделей/провайдеров OpenRouter: primary + fallback по «случаям» (per-task), у обеих моделей жёстко прибит провайдер (`provider.order` + `allow_fallbacks:false`). Кейсы: `chunking`/`retrieve` → primary DeepSeek V4.1 Flash 1017 (sail-research), fallback GLM 5.3 Flash (wafer/us); `generation`/`title` → primary GLM 5.3 Flash (wafer/us), fallback DeepSeek; `cleaner` → primary Qwen4 35B A3B (primeintellect/flex), fallback GLM. Вне реестра — `/api/summarize` (хардкод GLM-5.3-flash/wafer). Источник правды в коде — `src/config/model-registry.ts`. |

---

## 2. Блок `TZ/` — исходный бриф

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `TZ/brief.md` | План/TЗ | Исходный бриф. Продукт: Роман Пузат / Пузат.ру / BINET.PRO; аудитория 40–65 (5 сегментов, 7 страхов). 5 типов постов: HUMAN-история / PROOF-кейс / METHOD-чек-лист / TRUST-границы / PROOF-«мой путь». 6 этапов; 3 поста/день одного типа + учёт после человека. Деплой: 217.16.20.42, factory.puzat.ru, AI — только OpenRouter. |
| `TZ/README.md` | Служебное | Оглавление ТЗ: что где лежит (ПД, архитектура, фичи, этапы). Навигационная страница. |

---

## 3. Блок `System/` — системная документация

### 3.1. Общие планы и архитектура

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/MainPLAN.md` | План/TЗ | Главный план: 6 этапов. 1 чанки → 2 валидация (5 тактов + 17 метрик) → 3 обучение → 4 промпт+самокритика → 5 учёт → 6 бот. 17 метрик: 1–4 детерм, 5 LLM, 6–10 детерм, 11–17 LLM-ранжирование. 5 типов постов, гейты G1–G5. MVP = Этапы 1–2; 3 поста/день одного типа. В конце — старый план v3 (скоры/выработка чанков, bundle ~20, MMR, tokenBudget). |
| `System/Architecture/architecture.md` | План/TЗ | Архитектура/стек (Этап 6). Стек: Next.js 16, React 19, Prisma 7 + Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx. FSD 6 фич: chunking/generation/validation/learning/accounting/bot. Индексация: бот→Source(received)→cron:index→тип→чанкер→эмбеддинг→active. `depletion @default(1.0)`. |

### 3.2. Чанки (Этап 1)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Chunks/chunks.md` | План/TЗ | Архитектура чанков: 2 изнашиваемых ядра + 4 эталонных пула. Класс A: knowledge (по фактам), case (полный+cooldown). Класс B: fact/voice/swipe/audience. fearClosed (7 страхов), 5 слотов сборки, 3 поста/день одного типа. |
| `System/Chunks/chunkPresentation.md` | Презентация | Простое объяснение 6 типов. Тратятся: знания, кейсы; не тратятся: факты/золотые/свайпы/язык. 3 темы/день + обвязка. Правки идут в обучение. |
| `System/Chunking/database.md` | Служебное | Снимок БД чанков (02.12.2026): общие поля, заполненность по типам (fact 98, case 68, best 64, swipe 56, audience 118, knowledge 9), где поле участвует (recall/fusion/MMR/rerank/assemble). |

### 3.3. Валидация и метрики (Этап 2)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Validation/validation.md` | План/TЗ | Валидация: 5 тактов (черновик→self-check→исправление→повтор→финал) + 17 метрик (8 детерм + 2 LLM + 7 LLM-ранжирование), гейт `gate.ts`, вердикт `verdict.ts`. `src/features/validation/`. |
| `System/Validation/validationPresentation.md` | Презентация | Простое объяснение 5 тактов + 17 метрик, гейт G2, связь с Этапом 3. |
| `System/Metrics/metrics.md` | План/TЗ | 17 метрик качества: формулы, пороги, веса. 1–4 детерм, 5 LLM (0–3), 6–10 детерм, 11–17 LLM-ранжирование (стиль/структура/факты/голос/гарды/язык/свежесть). Веса: стиль 1.4 … свежесть 1.0. |

### 3.4. Обучение (Этап 3)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Learning/learning.md` | План/TЗ | Самообучение: 3 слоя — правила/веса/эпизоды (`Rule`/`Weight`/`Episode`). Жизненный цикл правила candidate→active→deprecated. `recordPreference`, `extractRules`. 4 источника сигналов. |
| `System/Learning/learningPresentation.md` | Презентация | Простое объяснение 3 слоёв (правила/веса/память эпизодов) и источников сигналов. |

### 3.5. Промпт (Этап 4)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Prompt/prompt.md` | Промпт/правила | Промпт-бук: 10 секций `00..09`. 00 ROLE/задача, 01 BUNDLE, 02..07 статика (гарды/голос/пиллары/стандарт/копирайт/словари), 08 few-shot, 09 OUTPUT. Рендер в XML `<section id source>`. Статика из БД (`PromptGenerationsFiles`, 16 строк). Без подсчёта токенов. |

### 3.6. Учёт (Этап 5)

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Accounting/accounting.md` | План/TЗ | Учёт после человека + 3 поста/день. Утро: 3 якоря одного типа → 5 генераций (15); выбор лучшей по 17 метрикам + LLM-критик. 3 лучших → копирайтеру; учёт после правок. Износ: knowledge по фактам, case полный+cooldown. Эпизод → Этап 3. |

### 3.7. Retrieval

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Retrieval/RetrievalPlan.md` | План/TЗ | Ранний базовый пайплайн: recall→fusion→depletion→mmr→rerank→assemble. Якорь `(1−depletion)^α`, recall ≥0.55 K=120, MMR λ=0.7, rerank ядра top-8, бюджет 50k. |
| `System/Retrieval/RetrievalVersion6Plan.md` | План/TЗ | Краткий план v6 (v2→v6): единый честный скор `lib/rrf.ts`; гейты 0.55; rerank только best/swipe; cap'ы; бюджет 50k. Сравнение прогонов KNOW-0001. |
| `System/Retrieval/RetrievalVersion6FullPlan.md` | План/TЗ | Полный детальный план v6: `lib/rrf.ts` (взвешенное среднее + relative presence), recall 0.55, depletion ≤0.7, MMR λ=0.7, rerank ядро+best/swipe, cap'ы best 3/swipe 2/fact 10/audience 5, бюджет 50k (js-tiktoken gpt-4o). |
| `System/Retrieval/Feature_RetrievalV6.md` | Фича-описание | Реализация v6: `lib/rrf.ts` (RRF_K=60, PRIOR_K, FRESH_ALPHA), recall 0.55, MMR λ=0.7, cap'ы, donors top-8, бюджет 50k. `retrieveBundle → BundleResult`, CLI `npm run retrieve`. |
| `System/Retrieval/PresentationRetrieve.md` | Презентация | Простое объяснение сборки контекста: якорь + доноры + кейс + эталоны + шаблон + факты + фразы; 5 стадий recall→rrf→depletion→mmr→rerank. |
| `System/Retrieval/flowState.md` | Служебное | Состояние потока: 5 стадий и накопление скоров (trace с id/type/score); presence-бонус относительный. |

### 3.8. Генерация

| Файл | Тип | Назначение и ключевые пункты |
|---|---|---|
| `System/Generation/Generation/GenerationPlan.md` | План/TЗ | План сырой генерации: 16 статических файлов (голос/гарды/словари/скиллы), промпт 10 секций `00..09` (XML, без подсчёта токенов), `generatePost` (assemble→chat→title), `runPipeline` (pick→retrieve→eval→generate→save). |
| `System/Generation/Generation/FeatureGeneration.md` | Фича-описание | Реализация сырой генерации: `generatePost` (одна попытка: assemble→chat→`generateTitle` ≤60), `runPipeline` (5 шагов), `pickAnchorByPillar` `(1−depletion)^α`, EvalRun всегда, DI. |
| `System/Generation/GenerationImprove/GenerationImprovePlan.md` | План/TЗ | План улучшения генерации: оркестратор `runGeneration` G1..G7 (assemble→cleaner→multi ×3→judge→title→persist), FSD-подпапки на шаг, `DraftJudge`/`DraftJudgeStep`, `withRetry` везде, ошибка в следующий промпт. |
| `System/Generation/GenerationImprove/GeneratonImproveRefactoring.md` | План/TЗ | План рефакторинга generation: честные model/fallback в БД (Блок 1), fallback с контекстом ошибок + `withRetry` в 3 реализациях (Блок 2), title без `fallbackFromBody` → throw (Блок 3), `loadRules` файлом целиком (Блок 4), мелочи (Блок 5). |
| `System/Generation/GenerationImprove/featureGenerationImprove.md` | Фича-описание | Реализация улучшения: оркестратор `runGeneration` G1..G7, FSD-раскладка (`steps/assemble|cleaner|multi|judge`), машина статусов `GeneratedPost`, DI, `withRetry`+`chatWithFallback`. |
| `System/Generation/GenerationImprove/generationImproveRefactoringFeature.md` | Фича-описание | Реализация рефакторинга: `Draft`+`model`/`fallback` (G7 пишет реальные), fallback с контекстом+3 ретраями (3 копии), title `throw` вместо body-фоллбэка, `loadRules` целиком, `Promise.all` в multi ×3. |
| `System/Generation/GenerationImprove/GenerationJudge_Cleaner_ImproveFeature.md` | Фича-описание | Улучшение judge/cleaner/multi: слепой судья (`draftBlock` без t/угол), пул `DRAFT_ANGLES` (6 углов с пилларами) + выбор по пиллару + ротация по seed=generatedPostId, температуры 0.8/0.95/1.1; cleaner — формат SEARCH/REPLACE + «чисти смело» + maxTokens 15000 (БД v2); Правило 7 эмодзи (БД v2). |
| `System/Generation/CleanerAgent/CleanerAgentPlan.md` | План/TЗ | План CleanerAgent (G2): cleaner как агент с diff (Aider SEARCH/REPLACE) — возвращает только блоки правок, применяет код-аппликатор (секунды вместо 10 мин). Под-шаги `input→diff→applicator→guard`; guard по % (длина ≤30%, цифры ≤12%, секция 01 не меняется) + ретрай diff с ошибкой; модель cleaner → Qwen4 Flex (кэш), `CLEANER_MAX_TOKENS=15000`; fallback с контекстом+withRetry(3). |
| `System/Generation/TitleSpec.md` | Промпт/правила | Контракт заголовка ≤60, 2–5 слов, без клише/эмодзи/кавычек + 5 типов (Результат-цифра/Вектор/Анти-code/Наблюдение/Сравнение). |
| `System/Generation/run.md` | Служебное | Снапшот прогонов генерации (KNOW-0005/KNOW-0003/CASE_0020/CASE_0045): заголовок + тело + model/fallback по каждому якорю. |
| `System/Generation/title/TitleGeneration/PlanTitleGeneration.md` | План/TЗ | План title-шага: отдельный `generateTitle` (6 секций XML: ROLE/ТЕЛО/СКИЛЛ/ПРИМЕРЫ/СТАТИКА/OUTPUT), ≤60, 3 попытки с ошибкой агенту, DI `deps.chat`/`deps.loadTitleFiles`. |
| `System/Generation/title/TitleGeneration/FeatureTitleGeneration.md` | Фича-описание | Реализация title-шага: 1 заголовок (≤60), 3 попытки, при неудаче — throw; `TitleOutput {title,model,fallback,files,cost}`, `loadTitleFiles`/`loadTitleFileRefs`, DI `deps.chat`. |
| `System/Generation/title/TitleParser/PlanTitleParser.md` | План/TЗ | План мини-парсера заголовков канала `webpuzat` (t.me/s/) → `title-examples.md`: первая строка поста, фильтры (длина 10–120, дедуп), regex-парс HTML, без БД/LLM. |
| `System/Generation/title/TitleParser/TitleParserFeature.md` | Фича-описание | Реализация парсера: `src/features/generation/title/titpeParser/`, CLI `npm run parse:titles`, 159 заголовков (парсер + BEST + SWIPE) в `title-examples.md`, без БД/LLM. |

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
- **5 типов постов:** HUMAN / PROOF / METHOD / TRUST / PROOF-«мой путь».
- **4 пиллара:** PROOF / METHOD / TRUST / HUMAN; типы постов A–M.
- **17 метрик:** 1–4 детерм, 5 LLM, 6–10 детерм, 11–17 LLM-ранжирование (0–3).
- **5 тактов валидации:** черновик → self-check → исправление → повтор → финал.
- **5 стадий retrieval:** recall → rrf → depletion → mmr → rerank (→ assemble).
- **Промпт:** 10 (→17) секций `00..09/16`; статика из `PromptGenerationsFiles`.
- **Стек:** Next.js 16, Prisma 7, Neon + pgvector, grammY, AI SDK + OpenRouter, Zod, tsx.
