---

**Дата:** 06.12.2026
**Теги:** #features #generation #fsd

---

> **Архив.** Заменено каноном `docs/System/Generation/feature/GenerationFeature.md` (слияние с дельтой judge/cleaner, сверка с кодом 09.12.2026). Файл сохранён как история, правды не несёт — читать канон.


## 1. Зачем

Раньше генерация поста была «одна попытка»: собрал промпт → один вызов модели → что вышло, то и пост. Качество зависело от удачи: один прогон давал живой текст, другой — «усреднённого ИИ» с водой и AI-маркерами. Не было ни выбора из нескольких вариантов, ни судейства, ни следа в БД (что чистили, какие были черновики, почему выбран победитель).

Нужно было сделать генерацию **повторяемой и предсказуемой**: три независимых черновика вместо одного + судейство по правилам + полный след в БД по шагам. Плюс почистить собранный промпт от дублей инструкций, не потеряв факты. Это этап «generation» между готовым retrieve и будущей валидацией.

## 2. Где/что уже было

Задача была **не писать новое с нуля, а переиспользовать существующее**:

- `BodyGeneration` — сборка промпта и вызов модели: `buildSections`, `assemblePrompt`, `loadPromptFiles`, `chatWithFallback`.
- `title/` — готовый шаг заголовка (`generateTitle`, `loadTitleFiles`).
- `withRetry` (`src/shared/lib/net/with-retry.ts`) — ретраи primary→fallback.
- `prisma` singleton (`@/db/prisma`), `PromptGenerationsFiles` — тексты правил/микропромптов.
- `pipeline` — корень прогона `PipelineRun` + retrieve + eval.

Ключевой переиспользуемый кусок — сборка промпта и чат:

```ts
// src/features/generation/BodyGeneration/index.ts (существующее)
export async function generateBody(input: GenerationInput, deps: GenerateBodyDeps = {}): Promise<BodyResult> {
  const prompt = assemble(await loadSections(input));
  const llm = await chat([{ role: "system", content: prompt.text }, { role: "user", content: "Напиши пост." }]);
  return { body: llm.text.trim(), model: llm.model, fallback: llm.fallback, prompt, promptVersion: PROMPT_VERSION };
}
```

Новый шаг Generation **оборачивает** эти возможности в конвейер G1→G7, ничего не дублируя.

## 3. Архитектура

### 3.1 FSD-раскладка

Каждый под-шаг — отдельная подпапка (микромодуль): `index.ts` + `types.ts` (+ `config/` на фичу). Оркестратор — отдельный файл. Типы — в `types/`, константы — в `config/`.

```
src/features/generation/
├─ index.ts                         (реэкспорт BodyGeneration + title + Generation)
├─ Generation/                      ← НОВЫЙ оркестратор шага
│  ├─ index.ts                      ← runGeneration(flow): G1→G7, обновляет status
│  ├─ types/generation-flow.types.ts← FlowState, Draft, RunGenerationInput/Output, GenerationDeps
│  ├─ config/generation.config.ts   ← DRAFT_SLOTS, JUDGE_BASE_PROMPT, имена файлов, лимиты
│  └─ steps/
│     ├─ assemble/  index.ts        ← G1: buildSections→assemblePrompt
│     ├─ cleaner/   index.ts, prompt.ts, types.ts   ← G2: cleanPrompt (читает promptDraft из БД)
│     ├─ multi/     index.ts, types.ts              ← G3: 3 вызова (t + инструкция)
│     ├─ judge/     index.ts, step.ts, draft-judge.ts, types.ts ← G4 (DraftJudge) + G5 (2 шага)
│     └─ title/     (ссылка на существующий ../../title)
├─ lib/persist-prompts.ts           ← запись GeneratedPost.prompt/status
└─ BodyGeneration/                  (есть; переиспользуем сборку и чат)
```

### 3.2 Ответственность модулей

| Модуль | Принимает | Отдаёт | Пишет в БД |
|---|---|---|---|
| `assembleStep` | `GenerationInput` (бандл) | `string` (промпт XML 00..09) | нет |
| `cleanPrompt` | `generatedPostId`, `chat` | `string` (очищенный промпт) | читает `promptDraft` |
| `generateDrafts` | `cleanPrompt`, `chatTemp` | `Draft[]` (3) | нет |
| `judgeDrafts` | `generatedPostId`, `drafts`, `chat` | `{ winner, steps }` | `DraftJudge` + `DraftJudgeStep` |
| `runJudgeStep` | `stepNumber`, `JudgeStepInput`, `chat` | `JudgeStepRecord` | нет |
| `createGeneratedPost` | meta + `promptDraft` | `id` | `GeneratedPost` (status=assembled) |
| `persistPrompts` | `id`, `patch` | `void` | `prompt`/`status` |
| `saveGenerationResult` | `id`, result | `void` | финал + status=done |

### 3.3 Машина статусов

`GeneratedPost.status` — линейный автомат состояний, обновляется оркестратором после каждого шага:

```
pending ──(G1 create)──▶ assembled ──(G2)──▶ cleaned ──(G3)──▶ drafted
   ──(G4/G5)──▶ judged ──(G6)──▶ titled ──(G7)──▶ done
   любой шаг ──(ошибка)──▶ failed
```

`pending` — значение по умолчанию в БД (старые/ручные прогоны). `failed` ставится в `catch` оркестратора.

### 3.4 DI и тестируемость

Каждый шаг принимает `deps` — функции можно подменить в тестах (без БД/сети). Оркестратор собирает дефолты один раз:

```ts
// src/features/generation/Generation/types/generation-flow.types.ts (фрагмент)
export interface GenerationDeps {
  chat?: ChatFn;
  chatTemp?: ChatTempFn;
  assemble?: (input: GenerationInput) => Promise<string>;
  cleanPrompt?: (generatedPostId: string, chat: ChatFn) => Promise<string>;
  generateDrafts?: (cleanPrompt: string, chatTemp: ChatTempFn) => Promise<Draft[]>;
  judge?: (drafts: Draft[], chat: ChatFn) => Promise<{ winner: Draft; steps: JudgeStepRecord[] }>;
  generateTitle?: GenerateTitleFn;
  loadTitleFiles?: () => Promise<Map<string, string>>;
  createGeneratedPost?: (meta: { /* ... */ promptDraft: string }) => Promise<string>;
  persistPrompts?: (id: string, patch: { promptDraft?: string; prompt?: string; status?: GeneratedPostStatus }) => Promise<void>;
  saveResult?: (id: string, result: { title: string; body: string; model: string; fallback: boolean; status?: GeneratedPostStatus }) => Promise<void>;
}
```

### 3.5 Надёжность вызовов модели

Все вызовы идут через `withRetry` + `chatWithFallback` (primary→fallback). Ошибку (пустой/невалидный ответ) не скипаем — текст ошибки передаём в следующий user-message того же шага (паттерн `title/lib/title.ts`). Cleaner и judge дополнительно ограничены `CLEANER_MAX_ATTEMPTS` / `JUDGE_MAX_ATTEMPTS`.

```ts
// src/features/generation/BodyGeneration/lib/llm.ts (фрагмент)
export async function chatWithFallback(messages: ChatMessage[], deps: ChatDeps = {}): Promise<ChatResult> {
  const temperature = deps.temperature ?? GEN.temperature;
  const maxTokens = deps.maxTokens;
  const p = deps.primary ?? buildChat(GEN.model, temperature, maxTokens);
  const f = deps.fallback ?? buildChat(GEN.fallbackModel, temperature, maxTokens);
  try {
    const r = await withRetry(() => p(messages), { attempts: 3, backoffMs: 1500 });
    return { text: r.text, model: GEN.model, fallback: false };
  } catch (err) {
    const r = await f(messages);
    return { text: r.text, model: GEN.fallbackModel, fallback: true };
  }
}
```

## 4. Реализация

### 4.1 БД (схема)

Цепочка: `PipelineRun` → `GeneratedPost` (`promptDraft`, `prompt`, `status`) → `DraftJudge` (`drafts`, `winnerLabel`, `promptFileVersion`) → `DraftJudgeStep`.

```prisma
// prisma/schema.prisma
enum GeneratedPostStatus {
  pending
  assembled
  cleaned
  drafted
  judged
  titled
  done
  failed
}

model GeneratedPost {
  // ...existing fields...
  promptDraft String?
  prompt      String?
  status      GeneratedPostStatus @default(pending)

  draftJudge  DraftJudge?
}

model DraftJudge {
  id                String   @id @default(cuid())
  generatedPostId   String   @unique
  promptFileVersion String
  drafts            Json
  winnerLabel       String
  createdAt         DateTime @default(now())

  generatedPost GeneratedPost    @relation(fields: [generatedPostId], references: [id], onDelete: Cascade)
  steps         DraftJudgeStep[]
}

model DraftJudgeStep {
  id            String @id @default(cuid())
  draftJudgeId  String
  step          Int
  leftLabel     String
  rightLabel    String
  winnerLabel   String
  justification String

  draftJudge DraftJudge @relation(fields: [draftJudgeId], references: [id], onDelete: Cascade)

  @@index([draftJudgeId])
}
```

Миграции: `20261205170000_add_generation_v2` (promptDraft/prompt + DraftJudge/Step), `20261205210000_add_generated_post_status` (enum + status).

### 4.2 Оркестратор (главный поток)

`runGeneration` — точка входа. Принимает `{ pipelineRunId, pillar, anchorId, topic, format, description, bundle }`, возвращает `{ generatedPostId, title, body, model, fallback }`. Прокидывает `FlowState` через G1→G7 и обновляет `status` после каждого шага.

```ts
// src/features/generation/Generation/index.ts
export async function runGeneration(input: RunGenerationInput, deps: GenerationDeps = {}): Promise<RunGenerationOutput> {
  const chat = deps.chat ?? ((m) => chatWithFallback(m));
  const chatTemp = deps.chatTemp ?? ((m, t) => chatWithFallback(m, { temperature: t }));
  const chatCleaner = deps.chat ?? ((m) => chatWithFallback(m, { maxTokens: CLEANER_MAX_TOKENS }));

  const genInput: GenerationInput = { pillar: input.pillar, format: input.format, description: input.description, bundle: input.bundle, trace: input.trace };
  const flow: FlowState = { pipelineRunId: input.pipelineRunId, generatedPostId: null, input: genInput, bundle: input.bundle };

  const createPost = deps.createGeneratedPost ?? createGeneratedPost;
  const writePrompts = deps.persistPrompts ?? persistPrompts;
  const doAssemble = deps.assemble ?? assembleStep;
  const doClean = deps.cleanPrompt ?? cleanPrompt;
  const doDrafts = deps.generateDrafts ?? generateDrafts;
  const doJudge = deps.judge ?? ((d, c) => judgeDrafts(flow.generatedPostId!, d, c));
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const saveResult = deps.saveResult ?? saveGenerationResult;

  // G1. assemble (в памяти)
  flow.assembledPrompt = await doAssemble(genInput);

  // create GeneratedPost сразу с promptDraft + status=assembled (FK для judge)
  flow.generatedPostId = await createPost({
    pipelineRunId: input.pipelineRunId, type: pillarToPostType(input.pillar),
    anchorId: input.anchorId, topic: input.topic, format: input.format, promptDraft: flow.assembledPrompt,
  });

  try {
    // G2. cleaner читает promptDraft из БД → prompt + cleaned
    flow.cleanPrompt = await doClean(flow.generatedPostId, chatCleaner);
    await writePrompts(flow.generatedPostId, { prompt: flow.cleanPrompt, status: "cleaned" });

    // G3. multi ×3 → drafted
    flow.drafts = await doDrafts(flow.cleanPrompt, chatTemp);
    await writePrompts(flow.generatedPostId, { status: "drafted" });

    // G4/G5. judge → judged
    const judged = await doJudge(flow.drafts, chat);
    flow.winner = judged.winner;
    await writePrompts(flow.generatedPostId, { status: "judged" });

    // G6. title по телу победителя → titled
    const { title } = await makeTitle({ topic: input.topic, pillar: input.pillar, format: input.format, body: flow.winner.text, files: await loadTitle() }, chat);
    await writePrompts(flow.generatedPostId, { status: "titled" });

    // G7. persist → done
    await saveResult(flow.generatedPostId, { title, body: flow.winner.text, model: GEN.model, fallback: false, status: "done" });
    return { generatedPostId: flow.generatedPostId, title, body: flow.winner.text, model: GEN.model, fallback: false };
  } catch (e) {
    await writePrompts(flow.generatedPostId, { status: "failed" }).catch(() => {});
    throw e;
  }
}
```

### 4.3 G1 — assemble

```ts
// src/features/generation/Generation/steps/assemble/index.ts
export async function assembleStep(input: GenerationInput, deps: AssembleDeps = {}): Promise<string> {
  const files = await (deps.loadFiles ?? loadPromptFiles)();     // Map<name, text> из PromptGenerationsFiles
  const sections = (deps.build ?? buildSections)(files, input);  // 00..09
  return (deps.assemble ?? assemblePrompt)(sections).text;       // XML-блоки
}
```

### 4.4 G2 — cleaner

Читает `promptDraft` из БД (не собирает заново), микропромпт — из `PromptGenerationsFiles`:

```ts
// src/features/generation/Generation/steps/cleaner/index.ts
export async function cleanPrompt(generatedPostId: string, chat: CleanerDeps["chat"], deps: Partial<CleanerDeps> = {}): Promise<string> {
  const [assembled, cleanerPrompt] = await Promise.all([
    (deps.loadPromptDraft ?? loadPromptDraft)(generatedPostId), // SELECT promptDraft WHERE id
    (deps.loadCleanerPrompt ?? loadCleanerPrompt)(),            // SELECT text WHERE name=CLEANER_PROMPT_FILE
  ]);

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= CLEANER_MAX_ATTEMPTS; attempt += 1) {
    const messages = buildCleanerMessages({ assembled, cleanerPrompt, error: lastError });
    const llm = await withRetry(() => chat(messages), { attempts: 3, backoffMs: 1500 });
    const clean = llm.text.trim();
    if (clean.length > 0) return clean;                         // только очищенный промпт
    lastError = "Очищенный промпт пустой. Верни непустой очищенный промпт без обёрток.";
  }
  throw new Error("cleaner: не удалось получить непустой очищенный промпт");
}
```

```ts
// src/features/generation/Generation/steps/cleaner/prompt.ts
export const buildCleanerMessages: BuildCleanerMessages = ({ assembled, cleanerPrompt, error }) => [
  { role: "system", content: cleanerPrompt },
  {
    role: "user",
    content: error
      ? `Прошлая попытка невалидна: ${error}\nВерни только очищенный промпт, без обёрток и отчётов.\n\nСобранный промпт:\n${assembled}`
      : `Очисти этот промпт и верни только результат:\n\n${assembled}`,
  },
];
```

### 4.5 G3 — multi ×3

```ts
// src/features/generation/Generation/steps/multi/index.ts
export async function generateDrafts(cleanPrompt, chatTemp, pillar, seed = "default"): Promise<Draft[]> {
  const angles = pickAngles(pillar, seed, DRAFT_SLOTS.length); // 3 угла по пиллару + seed
  return Promise.all(DRAFT_SLOTS.map(async (slot, i) => {
    const angle = angles[i];
    const llm = await withRetry(() => chatTemp(messages(cleanPrompt, angle.instruction), slot.temperature), { attempts: 3, backoffMs: 1500 });
    return { label: slot.label, text: llm.text.trim(), temperature: slot.temperature, instruction: angle.instruction,
             angleId: angle.id, pillars: [...angle.pillars], model: llm.model, fallback: llm.fallback };
  }));
}
```

```ts
// src/features/generation/Generation/config/generation.config.ts (слоты)
export const DRAFT_SLOTS = [
  { label: "1", temperature: 0.8 },
  { label: "2", temperature: 0.95 },
  { label: "3", temperature: 1.1 },
] as const;
// Инструкция (угол) — из пула DRAFT_ANGLES (6 углов с пилларами), выбор по пиллару + seed.
// Подробности ротации — в GenerationJudge_Cleaner_ImproveFeature.md.
```

### 4.6 G4/G5 — judge

```ts
// src/features/generation/Generation/steps/judge/index.ts
export async function judgeDrafts(generatedPostId: string, drafts: Draft[], chat: JudgeDeps["chat"], deps: JudgeDeps = {}): Promise<JudgeResult> {
  const { rules, version } = await (deps.loadRules ?? loadRules)(); // Generation_Judge_Rules, раздел «2. Правила»
  const draftJudgeId = await (deps.createDraftJudge ?? createDraftJudge)({ generatedPostId, promptFileVersion: version, drafts });
  const base = { basePrompt: JUDGE_BASE_PROMPT, rules, preferences: "" };
  const byLabel = (l: string) => drafts.find((d) => d.label === l)!;

  // шаг 1: случайная пара из трёх (рандомный порядок)
  const shuffled = [...drafts].sort(() => Math.random() - 0.5);
  const [first, second, remaining] = shuffled;
  const step1 = await runJudgeStep(1, { ...base, left: first, right: second }, chat);
  await (deps.saveStep ?? saveJudgeStep)(draftJudgeId, step1);
  // шаг 2: победитель шага 1 vs оставшийся
  const step2 = await runJudgeStep(2, { ...base, left: byLabel(step1.winnerLabel), right: remaining }, chat);
  await (deps.saveStep ?? saveJudgeStep)(draftJudgeId, step2);
  await (deps.setWinner ?? setDraftJudgeWinner)(draftJudgeId, step2.winnerLabel);
  return { winner: byLabel(step2.winnerLabel), steps: [step1, step2] };
}
```

```ts
// src/features/generation/Generation/steps/judge/step.ts (фрагмент)
export async function runJudgeStep(stepNumber: number, input: JudgeStepInput, chat: ChatFn): Promise<JudgeStepRecord> {
  const { left, right } = input; // детерминированный порядок: winner vs оставшийся
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= JUDGE_MAX_ATTEMPTS; attempt += 1) {
    const llm = await withRetry(() => chat(buildMessages(input, lastError)), { attempts: 3, backoffMs: 1500 });
    const verdict = parseVerdict(llm.text); // JSON {winner, justification}
    if (verdict && (verdict.winner === left.label || verdict.winner === right.label)) {
      return { step: stepNumber, leftLabel: left.label, rightLabel: right.label, winnerLabel: verdict.winner, justification: verdict.justification };
    }
    lastError = "Ответ не содержит корректный JSON с winner (label одного из драфтов) и justification.";
  }
  throw new Error("judge: не удалось получить валидный вердикт");
}
```

```ts
// src/features/generation/Generation/steps/judge/draft-judge.ts (G4, запись)
export async function createDraftJudge(meta: { generatedPostId: string; promptFileVersion: string; drafts: Draft[] }, deps: DraftJudgeDeps = {}): Promise<string> {
  const row = await (deps.client ?? prisma).draftJudge.create({
    data: {
      generatedPostId: meta.generatedPostId,
      promptFileVersion: meta.promptFileVersion,
      drafts: meta.drafts as unknown as import("@/generated/prisma/client").Prisma.InputJsonValue,
      winnerLabel: "",
    },
    select: { id: true },
  });
  return row.id;
}
```

### 4.7 G6 — title

Переиспользуем `../../title` (`generateTitle`) по телу победителя, ≤60 символов. Новый код не писался.

### 4.8 G7 — persist

```ts
// src/features/generation/BodyGeneration/lib/persist-generation.ts
export async function createGeneratedPost(meta: GeneratedPostMeta & { promptDraft?: string }, deps: PersistDeps = {}): Promise<string> {
  const row = await (deps.client ?? prisma).generatedPost.create({
    data: { pipelineRunId: meta.pipelineRunId ?? null, type: meta.type, anchorId: meta.anchorId, topic: meta.topic, format: meta.format,
            title: "", body: "", model: "", promptDraft: meta.promptDraft ?? null, status: "assembled" },
    select: { id: true },
  });
  return row.id;
}

export async function saveGenerationResult(generatedPostId: string, result: { title: string; body: string; model: string; fallback: boolean; status?: "done" | "failed" }, deps: PersistDeps = {}): Promise<void> {
  await (deps.client ?? prisma).generatedPost.update({
    where: { id: generatedPostId },
    data: { title: result.title, body: result.body, model: result.model, fallback: result.fallback, ...(result.status ? { status: result.status } : {}) },
  });
}
```

```ts
// src/features/generation/lib/persist-prompts.ts
export async function persistPrompts(generatedPostId: string, patch: { promptDraft?: string; prompt?: string; status?: GeneratedPostStatus }, deps: PersistPromptsDeps = {}): Promise<void> {
  const client = deps.client ?? prisma;
  await client.generatedPost.update({ where: { id: generatedPostId }, data: patch });
}
```

### 4.9 Встройка в pipeline

`pipeline/index.ts` после retrieve/eval вызывает `runGeneration` вместо прямого `generateBody + generateTitle + save`:

```ts
// src/features/pipeline/index.ts (фрагмент)
const gen = await makeGeneration(
  { pipelineRunId: runId, pillar, anchorId, topic, format: format ?? null, description: topic ?? "", bundle, trace },
  { chat: deps.chat },
);
await updateRun(runId, { status: "generated" });
```

## 5. UI

Не применимо — фича серверная (конвейер генерации), UI нет.

## 6. Поток данных

```
runPipeline(pillar, anchorId)
  ↓ pickAnchor → createPipelineRun(pending)
  ↓ retrieveBundle → bundle
  ↓ saveBundle + evalRetrieve
runGeneration(input)
  ↓ G1 assembleStep(bundle, 16 файлов) → assembledPrompt (XML 00..09)
  ↓ createGeneratedPost(promptDraft=assembled, status=assembled) → generatedPostId
  ↓ G2 cleanPrompt(generatedPostId) читает promptDraft из БД → cleanPrompt
  ↓ persistPrompts(prompt=clean, status=cleaned)
  ↓ G3 generateDrafts(clean, chatTemp) → 3 draft (t=0.7/0.9/1.1)
  ↓ persistPrompts(status=drafted)
  ↓ G4/G5 judgeDrafts → create DraftJudge(3 draft) → step1(случайная пара) → step2(winner vs оставшийся) → winnerLabel
  ↓ persistPrompts(status=judged)
  ↓ G6 generateTitle(body=winner.text) → title (≤60)
  ↓ persistPrompts(status=titled)
  ↓ G7 saveGenerationResult(title, body, model, status=done)
  ↓ return { generatedPostId, title, body, model, fallback }
updatePipelineRun(generated)
```

## 7. Почему так, а не иначе

1. **Отдельный `GeneratedPost` создаётся рано (после G1), а не в конце** — нужен FK для `promptDraft`/`DraftJudge`; `title/body/model` — заглушки, заполняются в G7. Так у каждого шага есть id для записи и `status`.
2. **Cleaner читает `promptDraft` из БД, а не из памяти** — иначе промпт собирался бы дважды (retrieve-факты + сборка). Один источник правды — БД.
3. **Multi-gen без передачи прошлых драфтов** — каждый вызов независим (утверждено): сравниваем разные температуры/инструкции, а не «улучшаем предыдущий».
4. **Judge без tie** — шаг 1 = случайная пара из трёх драфтов, шаг 2 = победитель шага 1 vs оставшийся. Всегда есть победитель. Правила судьи — из БД (`PromptGenerationsFiles`), базовый промпт — константа.
5. **Все вызовы модели через `withRetry` + `chatWithFallback`** — ретраи и primary→fallback; ошибку (пустой/невалидный ответ) не скипаем, а передаём текст в следующий промпт.
6. **DI через `deps`** — каждый шаг подменяем в тестах без БД/сети; константы в `config/`, типы в `types/` (FSD).

## 8. Смена моделей и провайдеров (OpenRouter)

Модели generation (body/title/cleaner) переведены на **дешёвый fallback с жёстко прибитым провайдером** — чтобы OpenRouter не уводил запросы на дорогих провайдеров. Источник правды — реестр `src/config/model-registry.ts`, подробности — `docs/models.md`.

- **Primary + fallback — по «случаям» (per-task)** из `MODEL_REGISTRY` (у обеих моделей прибит провайдер):
  - `generation` / `title` → primary `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`), fallback `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`).
  - `cleaner` → primary `qwen/qwen4-35b-a3b` (`primeintellect/flex`, `primeintellect/fp8`), fallback `z-ai/glm-5.3-flash`.
- В запрос OpenRouter уходит объект `"provider": { "order": [...], "allow_fallbacks": false }` — клиент `BodyGeneration/lib/openrouter.ts` прокидывает его; `chatWithFallback` берёт primary/fallback-модель и провайдеры из реестра по `deps.case` (по умолчанию `generation`).
- Cleaner в оркестраторе (`Generation/index.ts`) получил свой `chatCleaner` с `case: "cleaner"` (кэш статичного промпта, cache read $0.0015).
