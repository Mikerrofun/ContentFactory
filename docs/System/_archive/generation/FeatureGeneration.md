> **Архив (v1).** Описывает ныне несуществующий `generatePost`/`runPipeline` той эпохи. Актуально: `docs/System/Generation/feature/GenerationFeature.md`.


---

  

**Дата:** 02.12.2026

**Теги:** #features #generation #llm

  

---

  

> **Актуализация:** этот документ описывает первый (одношаговый) вариант генерации — `generatePost`. Текущий конвейер — G1..G7 (`runGeneration`), см. `GenerationImprove/featureGenerationImprove.md` и `GenerationImprove/GenerationJudge_Cleaner_ImproveFeature.md`. `generatePost` заменён на `runGeneration`; `runPipeline` переехал в `src/features/pipeline/`.

## 1. Зачем

  

Retrieval отдаёт готовый бандл фактуры вокруг якоря, но поста из него нет. Нужна точечная фича: **взять `BundleResult` и получить сырой пост** — `generatePost` собирает промпт из 16 статических файлов (голос/гарды/словари/скиллы) + бандл, шлёт в LLM, отдельным шагом делает заголовок и возвращает `{title, body}`. Плюс оркестратор `pipeline`: по пиллару выбирает якорь, гоняет retrieve → eval → generate и пишет сырой пост в `GeneratedPost`.

  

Ключевое: на входе генерации **нет подсчёта токенов и обрезки** — вход огромный, и это нормально. Считать токены на входе — анти-паттерн. Обрезка/бюджет — задача retrieval (уже сделана там).

  

## 2. Где/что уже было

  

Задача была не писать новое, а переиспользовать существующее:

  

- `src/features/retrieval` — `retrieveBundle(input) → BundleResult` (вход генерации), `evalRetrieve` (пишет `EvalRun`), `pickAnchor` (образец взвешенного выбора по depletion).

- `src/shared/lib/net/with-retry.ts` — `withRetry`, `RetryableError`, `isRetryableStatus`. Новый транспорт ретраев не писался.

- `src/db/prisma.ts` — singleton Prisma.

- `src/config/env.ts` — `LLM_TEMPERATURE`, `OPENROUTER_*`; модели — в реестре `config/model-registry.ts`.

- `prisma/schema.prisma` — `PromptGenerationsFiles` (16 строк промпт-файлов, уже засеяны).

  

Ключевой переиспользованный кусок — ретрай:

  

```ts

// src/shared/lib/net/with-retry.ts (переиспользуется как есть)

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, options?: WithRetryOptions): Promise<T>

```

  

## 3. Реализация

  

### 3.0 Структура (FSD)

  

```

src/features/generation/

index.ts pipeline.ts run.ts types.ts

config/ generation.config.ts models.config.ts

types/ generation.types.ts

lib/ prompt-files.ts llm.ts openrouter.ts chat-types.ts

title.ts pick-anchor.ts persist-generation.ts

prompt/ assemble.ts base/sections.ts

scripts/ seed-prompt-files.ts clean-prompt-files.ts

__tests__/ assemble.test.ts generation.test.ts pipeline.test.ts

```

  

Слои не импортируют друг друга по кругу; `types.ts` — единая точка типов pipeline, общие контракты — в `types/generation.types.ts`.

  

### 3.1 Контракт входа

  

Вход — ровно то, что возвращает `retrieveBundle`:

  

```ts

// src/features/generation/types/generation.types.ts

export interface GenerationInput {

type: PostType; // "human" | "proof" | "method" | "trust"

pillar: Pillar; // "PROOF" | "METHOD" | "TRUST" | "HUMAN"

format?: string | null; // A–M, если не задан — модель выберет сама

description: string; // тема/описание

bundle: BundleResult; // ← выход retrieveBundle

trace?: boolean;

}

  

export interface GenerationResult {

title: string; // заголовок (отдельный шаг generateTitle, ≤60; проверка — в validation)

body: string; // текст поста без дублирующей заголовка первой строки

type: PostType;

pillar: Pillar;

format: string | null;

model: string; // фактически использованная модель

fallback: boolean; // был ли фоллбэк

promptVersion: string;

prompt?: AssembledPrompt; // отладка (при trace)

}

```

  

### 3.2 Сборка промпта

  

Промпт = 10 секций в фиксированном порядке `SECTION_ORDER` (`00..09`). `00/01/08/09` — код, `02..07` — статика из БД.

  

```ts

// src/features/generation/prompt/assemble.ts

export function buildSections(files: Map<string, string>, input: GenerationInput): PromptSection[]

// 00 ROLE + задача, 01 BUNDLE (context+anchor), 08 FEW-SHOT (пусто), 09 OUTPUT (тело, первая строка — хук).

// 02..07 — склейка статических файлов по SECTION_SOURCES через SECTION_JOIN.

  

export function assemblePrompt(sections: PromptSection[]): AssembledPrompt

// Рендер каждой секции в XML-блок <section id source>…</section>, склейка через "\n\n".

// БЕЗ подсчёта токенов и БЕЗ обрезки — вход может быть огромным.

```

  

Загрузка статики — только из БД (никакого файлового fallback):

  

```ts

// src/features/generation/lib/prompt-files.ts

export async function loadPromptFiles(): Promise<Map<string, string>>

// prisma.promptGenerationsFiles.findMany({select:{name,text}}) → Map<name,text>.

```

  

Единый source-id → XML-тег живёт в конфиге (используется и в `sections`, и в `assemble`):

  

```ts

// src/features/generation/config/generation.config.ts

export const SECTION_ORDER = ["00","01","02","03","04","05","06","07","08","09"] as const;

export const SECTION_HEADERS: Record<string,string> = { "00":"role", /* … */ "09":"output" };

export const SECTION_SOURCES: Record<string,string[]> = {

"02": ["GUARDRAILS","PRODUCT_FACTS","LESSONS","humanizer","anti_markers"],

"03": ["VOICE","VOICE_FINGERPRINT"],

"04": ["PILLARS","STYLE_TRANSLATION"],

"05": ["STANDARD","CONTENT_LEVELS","TOPICS"],

"06": ["copy-writing"],

"07": ["biomarkers","emotional_markers","fear_markers"],

"00": [], "01": [], "08": [], "09": [],

};

export const DEFAULT_MAX_TOKENS = 7000; // лимит OUTPUT модели (не вход!)

export const TITLE_MAX_CHARS = 60; // ≤60, LESSONS L2

```

  

### 3.3 LLM-слой

  

```ts

// src/features/generation/lib/chat-types.ts

export type ChatFn = (messages: ChatMessage[]) => Promise<ChatResult>; // {text,model,fallback}

export interface ChatDeps { primary?: ChatFn; fallback?: ChatFn; }

  

// src/features/generation/lib/llm.ts

export async function chatWithFallback(messages: ChatMessage[], deps?: ChatDeps): Promise<ChatResult>

// primary через withRetry(3, backoff 1500) → fallback без ретраев → throw наверх.

  

// src/features/generation/lib/openrouter.ts

export async function chatText(messages: ChatMessage[], opts?: ChatTextOptions): Promise<ChatResult>

// POST /chat/completions, БЕЗ response_format=json_object (сырой текст),

// max_tokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS (7000). 429/5xx → RetryableError.

```

  

### 3.4 Оркестратор `generatePost`

  

```ts

// src/features/generation/index.ts

export async function generatePost(input: GenerationInput, deps?: GenerateDeps): Promise<GenerationResult>

// defaultLoadSections: buildSections(await loadPromptFiles(), input)

// assemble → chat([system=prompt.text, user="Напиши пост."]) → тело (первая строка — хук)

// → generateTitle({topic,pillar,type,format,body,bundle}, chat) → { title, body без дубля }

// DI: deps.loadSections / deps.assemble / deps.chat / deps.generateTitle — мок для тестов.

```

  

### 3.4.1 Заголовок `lib/title.ts` (TitleSpec)

  

```ts

// src/features/generation/lib/title.ts

export const generateTitle: GenerateTitleFn

// Вход: {topic,pillar,type,format,body,bundle}; выход: {title, body}.

// Промпт: правила TitleSpec + best-заголовки (срез секции best из bundle.context) + тело → chat.

// title ≤60 (TITLE_MAX_CHARS) по границе слова, без разрыва эмодзи (по код-поинтам).

// Fallback: пустой ответ → первая строка тела (≤60), убирается из body.

// Если title совпал с началом body — дубль вырезается.

```

  

### 3.5 Pipeline + запись в БД

  

```ts

// src/features/generation/lib/pick-anchor.ts

export async function pickAnchorByPillar(pillar: Pillar, alpha?: number): Promise<string>

// SELECT id, depletion FROM "Chunk"

// WHERE type IN ('case','knowledge') AND pillar @> '["PROOF"]'::jsonb

// → взвешенно-случайно по (1−depletion)^α.

  

// src/features/generation/lib/persist-generation.ts

export async function saveGeneratedPost(meta: GeneratedPostMeta, result: GenerationResult, deps?: PersistDeps): Promise<string>

// prisma.generatedPost.create({ data:{pillar,anchorId,topic,format,title,body,model,fallback}, select:{id} })

export function pillarToPostType(pillar: Pillar): PostType // "PROOF" → "proof"

  

// src/features/generation/pipeline.ts

export async function runPipeline(pillar: Pillar, deps?: PipelineDeps): Promise<PipelineOutput>

// pickAnchorByPillar → retrieveBundle({anchorId, trace:true})

// → evalRetrieve(bundle, trace, {}, {force:true}) ← EvalRun пишется ВСЕГДА

// → generatePost({type:pillarToPostType(pillar), …}) → saveGeneratedPost(...)

// → { id, anchorId, pillar, topic, format, result }.

// Ошибка retrieval → падаем (retrieval — основа). Всегда пишет в БД.

```

  

Схема (миграция `20261203000000_alter_posttype_to_4_add_generated_post`, enum `PostType` ужат до 4):

  

```prisma

// prisma/schema.prisma

model GeneratedPost {

id String @id @default(cuid())

pillar PostType

anchorId String?

topic String?

format String?

title String

body String

model String

fallback Boolean @default(false)

createdAt DateTime @default(now())

@@index([pillar, createdAt])

}

```

  

Не тронуто: `retrieval/*`, `Post`/`Episode`/`Rule`, остальная логика чанкеров.

  

## 4. UI

  

Не применимо — CLI (`npm run pipeline -- PROOF`), без UI.

  

## 5. Поток данных

  

```

npm run pipeline -- PROOF

↓

runPipeline("PROOF")

↓ pickAnchorByPillar("PROOF")

SELECT id,depletion FROM "Chunk" WHERE type IN ('case','knowledge') AND pillar @> '["PROOF"]'::jsonb

→ взвешенно-случайно по (1−depletion)^α → anchorId

↓

retrieveBundle({anchorId, trace:true}) → BundleResult { context, anchor, chunks, composition, truncated, proxy }

↓ topic = bundle.anchor.profile.topic ; format = bundle.anchor.profile.format

↓

evalRetrieve(bundle, trace, {}, {force:true}) → INSERT "EvalRun" ← пишется ВСЕГДА

↓

generatePost({ type:"proof", pillar:"PROOF", format, description:topic, bundle, trace })

↓ defaultLoadSections → loadPromptFiles() (БД: 16 строк) → buildSections(files,input) [00..09]

↓ assemblePrompt(sections) → { sections, text } (без токенов/обрезки)

↓ chatWithFallback([{system:text},{user:"Напиши пост."}])

├─ primary: chatText(GEN.model) через withRetry(3)

└─ fallback: chatText(GEN.fallbackModel) без ретраев

↓ → тело (первая строка — хук)

↓ generateTitle({topic,pillar,type,format,body,bundle}, chat) → { title ≤60, body без дубля }

↓ → { title, body, model, fallback, promptVersion }

↓

saveGeneratedPost({pillar:"proof",anchorId,topic,format}, result)

↓ INSERT "GeneratedPost" → id

↓

print: id / pillar / anchorId / topic / format / title / body / meta

```

  

Основные функции и что делают:

  

- `runPipeline(pillar, deps)` — принимает пиллар, отдаёт `PipelineOutput`; связывает 5 шагов (pick → retrieve → eval → generate → save), DI для тестов.

- `pickAnchorByPillar(pillar)` — принимает пиллар, отдаёт `anchorId`; фильтр ядра по jsonb-pillar + вес по depletion.

- `generatePost(input, deps)` — принимает `GenerationInput` (с `BundleResult`), отдаёт `GenerationResult`; load → assemble → chat → generateTitle.

- `generateTitle(input, chat)` — принимает `{topic,pillar,type,format,body,bundle}`, отдаёт `{title,body}`; отдельный LLM-вызов, ≤60, fallback на первую строку.

- `assemblePrompt(sections)` — принимает секции, отдаёт `{sections,text}`; склейка XML без бюджета.

- `chatWithFallback(messages, deps)` — принимает сообщения, отдаёт `{text,model,fallback}`; primary→fallback.

- `saveGeneratedPost(meta, result, deps)` — принимает мета+результат, отдаёт `id`; запись в `GeneratedPost`.

  

## 6. Почему так, а не иначе

  

1. **Нет подсчёта токенов на входе.** Вход огромный (бандл + 16 файлов) — это нормально; считать/резать — анти-паттерн. Обрезка уже сделана в retrieval, дублировать не нужно.

2. **Вход = `BundleResult`.** Контракт не изобретается заново — генерация принимает ровно выход retrieval, связь жёсткая.

3. **БД — единственный источник статики.** Никакого файлового fallback: система связана с БД, `PromptGenerationsFiles` уже засеян.

4. **Заголовок — отдельный шаг, без валидации.** `generateTitle` (TitleSpec) делает свой LLM-вызов: правила + best-примеры + тело → `title` (≤60), fallback на первую строку. Проверка ≤60/«цепляет» — validation; тут только получение и снятие дубля из `body`.

5. **DI во всех точках.** `loadSections/assemble/chat/generateTitle` и `pickAnchor/retrieve/eval/generate/save` подменяемы — тесты без реальной БД/LLM.

6. **Pipeline всегда пишет в БД.** `GeneratedPost` — промежуточный слой без связи с `Post`; `promptVersion` не пишем (промпт динамический).

7. **EvalRun — постоянный.** `evalRetrieve` форсируется (`force:true`), поэтому на каждый прогон в БД ложится снимок + оценки judge, независимо от `EVAL_KIT_ENABLED`. Сбой judge не роняет pipeline.

  

## Преимущества

  

- ✅ вход = готовый `BundleResult`, без дублирования контрактов

- ✅ без подсчёта токенов и обрезки на входе (анти-паттерн устранён)

- ✅ статика только из БД, без файлового fallback

- ✅ заголовок отдельным шагом (TitleSpec), `body` без дубля

- ✅ EvalRun пишется всегда, `GeneratedPost` — сырой пост

- ✅ DI-функции на всех шагах — тесты без БД/LLM

- ✅ переиспользованы `withRetry`, `env`, `prisma`, `retrieveBundle`, `evalRetrieve` — нового транспорта нет
