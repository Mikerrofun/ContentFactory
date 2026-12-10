---

**Дата:** 03.12.2026
**Теги:** #features #generation #llm

---

## 1. Зачем

Заголовок нельзя писать вместе с телом: модель тратит первый абзац на хук и дублирует его в тексте, а качество заголовка зависит не от ключевого слова, а от контекста — готового поста, голоса автора и примеров. Поэтому заголовок вынесен в **отдельный шаг** `generateTitle`, который запускается после тела и получает только тело + `title-skill` + `title-examples` + 6 файлов статики. Тело теперь генерируется без заголовка, а `body` больше не чистится от дублирующей первой строки. Пайплайн режется на части, поэтому шаг самостоятельный.

## 2. Где/что уже было

Задача была не писать новое, а переиспользовать существующее:

- `src/features/generation/BodyGeneration/lib/llm.ts` — `chatWithFallback` (primary GLM 5.3 Flash → fallback DeepSeek V4.1 Flash, ретраи через `withRetry`). Title-шаг ходит в LLM тем же `chat`, без нового транспорта.
- `src/shared/lib/net/with-retry.ts` — `withRetry` (3 попытки, backoff) — переиспользуется как есть.
- `src/features/generation/BodyGeneration/prompt/assemble.ts` — паттерн «секции → XML-блоки `<section id source>`». Title-промпт собран по тому же принципу.
- `prisma.promptGenerationsFiles` — 8 нужных файлов уже в БД (`title-skill`, `title-examples`, `VOICE`, `GUARDRAILS`, `STANDARD`, `VOICE_FINGERPRINT`, `anti_markers`, `biomarkers`). Миграции/seed не нужны.
- `src/db/prisma.ts` — singleton Prisma.

Ключевой переиспользованный кусок — LLM-вызов с фоллбэком:

```ts
// src/features/generation/BodyGeneration/lib/llm.ts
export async function chatWithFallback(messages: ChatMessage[], deps?: ChatDeps): Promise<ChatResult>
// primary через withRetry(3, backoff 1500) → fallback с контекстом ошибки + withRetry(3) → throw наверх
```

## 3. Реализация

### 3.1 Структура (FSD)

```
src/features/generation/
index.ts            — баррель (BodyGeneration + title + типы)
types.ts            — типы pipeline (PipelineDeps/PipelineOutput)
BodyGeneration/     — генерация тела: config, lib, prompt, types, scripts, pipeline, run, __tests__
title/              — генерация заголовка: config, lib, prompt, types, __tests__, titleParser
```

### 3.2 Контракт title-шага

```ts
// src/features/generation/title/types/title.types.ts
export interface TitleInput {
  topic: string | null;
  pillar: Pillar;
  format: string | null;
  body: string;                 // тело поста — заголовок только по нему
  files: Map<string, string>;   // 6 статики + title-examples + title-skill
  fileRefs?: PromptFileRef[];   // ссылки (имя+версия) для вывода
}

export interface TitleOutput {
  title: string;
  model: string;                // реально ответившая модель (primary/fallback)
  fallback: boolean;
  files: PromptFileRef[];       // использованные промпт-файлы
  cost: number;                 // USD (free → 0)
}

export type GenerateTitleFn = (input: TitleInput, chat: ChatFn) => Promise<TitleOutput>;
```

### 3.3 Промпт title-шага (6 секций, XML)

```ts
// src/features/generation/title/prompt/title-assemble.ts
export function buildTitleSections(input: TitleInput): PromptSection[]
// 00 ROLE+правила, 01 ТЕЛО, 02 СКИЛЛ (title-skill), 03 ПРИМЕРЫ (title-examples),
// 04 СТАТИКА (6 файлов), 05 OUTPUT (верни только строку)

export function assembleTitlePrompt(sections: PromptSection[]): AssembledPrompt
// рендер <section id source>…</section>, склейка через "\n\n"
```

Константы секций — в конфиге, ничего не хардкодится:

```ts
// src/features/generation/title/config/title.config.ts
export const TITLE_MAX_CHARS = 60;
export const TITLE_MAX_ATTEMPTS = 3;
export const TITLE_SECTION_ORDER = ["00","01","02","03","04","05"] as const;
export const TITLE_SECTION_SOURCES: Record<string, string[]> = {
  "02": ["title-skill"],
  "03": ["title-examples"],
  "04": ["VOICE","GUARDRAILS","STANDARD","VOICE_FINGERPRINT","anti_markers","biomarkers"],
  "00": [], "01": [], "05": [],
};
export const TITLE_FILE_NAMES = [...new Set(Object.values(TITLE_SECTION_SOURCES).flat())];
```

### 3.4 Шаг `generateTitle`

```ts
// src/features/generation/title/lib/title.ts
export function validateTitle(raw: string): string | null
// пусто → "Заголовок пустой…"; длина > 60 → "Заголовок длиннее 60…"; иначе null

export const generateTitle: GenerateTitleFn
// 3 попытки: chat(промпт + текст ошибки) → validateTitle → успех: { title, model, fallback, files, cost }
// все попытки невалидны → throw (аварийного фоллбэка на тело нет)
```

Обрезки нет: ответ возвращается как есть, длина > 60 отправляет агента на перегенерацию.

### 3.5 Загрузка файлов (только БД)

```ts
// src/features/generation/title/lib/title-files.ts
export async function loadTitleFiles(): Promise<Map<string, string>>
// prisma.promptGenerationsFiles.findMany({ where:{ name:{ in: TITLE_FILE_NAMES } } }) → Map<name,text>
```

### 3.6 Тело без заголовка

```ts
// src/features/generation/BodyGeneration/prompt/base/sections.ts (00 ROLE / 09 OUTPUT)
"Заголовок НЕ пишем — он генерируется отдельным шагом. Только тело поста."
"Не пиши заголовок: он генерируется отдельным шагом. Начни сразу с текста поста."
```

```ts
// src/features/generation/BodyGeneration/index.ts
export async function generateBody(input: GenerationInput, deps?: GenerateBodyDeps): Promise<BodyResult>
// loadSections → assemble → chat → { text, model, fallback, prompt, promptVersion }
```

### 3.7 Pipeline: тело → заголовок

```ts
// src/features/generation/BodyGeneration/pipeline.ts
export async function runPipeline(pillar: Pillar, deps?: PipelineDeps): Promise<PipelineOutput>
// pickAnchor → retrieve → eval → generateBody → loadTitleFiles → generateTitle → save
// generateTitle получает body.text готового тела; результат: { title, body, model, fallback, promptVersion }
```

DI-точки: `pickAnchor / retrieve / eval / chat / generateBody / generateTitle / loadTitleFiles / save` — тесты без БД/LLM.

Не тронуто: `retrieval/*`, `titleParser/*`, `GeneratedPost`/`PromptGenerationsFiles` (схема), остальная логика BodyGeneration.

## 4. UI

Не применимо — CLI (`npm run pipeline -- PROOF`, `npm run generate <anchorId>`).

## 5. Поток данных

```
npm run pipeline -- PROOF
↓
runPipeline("PROOF")
↓ pickAnchorByPillar("PROOF") → anchorId
↓ retrieveBundle({anchorId, trace:true}) → BundleResult
↓ evalRetrieve(bundle, trace, {}, {force:true}) → INSERT EvalRun
↓ generateBody({type,pillar,format,description,bundle}, {chat}) → BodyResult { text, model, fallback, prompt }
↓ loadTitleFiles() → Map<name,text> (8 файлов из PromptGenerationsFiles)
↓ generateTitle({topic,pillar,format,body:body.text,files,fileRefs}, chat) → { title, model, fallback, files, cost }
↓ G1: createGeneratedPost({..., promptDraft}) → INSERT GeneratedPost (status=assembled) → id; G7: saveGenerationResult({title, body, model, fallback}) → UPDATE GeneratedPost (status=done)
↓ print: id / pillar / anchorId / topic / format / ЗАГОЛОВОК / тело / meta
```

Основные функции:

- `runPipeline(pillar, deps)` — принимает пиллар, отдаёт `PipelineOutput`; связывает шаги и DI.
- `generateBody(input, deps)` — принимает `GenerationInput` (с `BundleResult`), отдаёт `BodyResult` (тело без заголовка).
- `generateTitle(input, chat)` — принимает `{topic,pillar,format,body,files,fileRefs}`, отдаёт `{title,model,fallback,files,cost}`; 3 попытки, при неудаче — throw.
- `buildTitleSections(input)` / `assembleTitlePrompt(sections)` — собирают 6 XML-секций промпта.
- `loadTitleFiles()` — читает 8 промпт-файлов из БД.
- `validateTitle(raw)` — непустой + длина ≤ 60, иначе текст ошибки агенту.

## 6. Почему так, а не иначе

1. **Заголовок — отдельный шаг, а не часть промпта тела.** Качество определяется контекстом (пост + голос + примеры), а не ключевым словом; пайплайн всё равно режется на части.
2. **Никакой обрезки и чистки тела.** Модель возвращает одну строку — резать нечего; длина > 60 → перегенерация. `body` не трогаем (дубль не вырезаем).
3. **Статика только из БД, без файлового fallback.** `PromptGenerationsFiles` уже засеян; `loadTitleFiles` грузит ровно 8 нужных файлов одним запросом.
4. **DI во всех точках.** `chat / generateBody / generateTitle / loadTitleFiles / save` подменяемы — тесты без БД и сети.

## Преимущества

- ✅ тело генерируется без заголовка, `body` не чистится
- ✅ заголовок отдельным шагом: 6 секций, ≤60, 3 попытки с ошибкой агенту
- ✅ файлы title-шага только из БД, в фиксированном порядке
- ✅ переиспользованы `chatWithFallback`, `withRetry`, `prisma`, паттерн assemble — нового транспорта нет
- ✅ DI на всех шагах — тесты без БД/LLM
