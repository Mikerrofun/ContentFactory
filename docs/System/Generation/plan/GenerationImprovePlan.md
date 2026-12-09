# GenerationImprovePlan — улучшение сырой генерации

> Статус: v16 (детальный, с точками встройки в код). Ничего не убираем — только добавляем.
> Связка: retrieve (готов) → **generation (этот план)** → validation (отдельный этап).
> Модели: **GLM 5.3 Flash** (primary) → **DeepSeek V4.1 Flash** (fallback), withRetry→fallback.
> Принципы: **FSD** (подпапка на каждый под-шаг), типизация — в `types/` внутри шага, конфиги — в `config/`, микромодули, без дублирования. Комментарии — минимум.
> **withRetry (Visory Dry) — ВЕЗДЕ**: каждый вызов модели (cleaner, multi-gen, judge, title) идёт через `withRetry` из `src/shared/lib/net/with-retry.ts` (primary→fallback, ретраи). Ошибку (напр. невалидный JSON/пустой ответ) не скипаем — передаём её текст в следующий промпт, чтобы модель её не повторяла (паттерн из `title/lib/title.ts`: `validateTitle` → error → следующий user-message с ошибкой).

---

## 0. Основные файлы для изучения

Код (существующее):
- `src/features/generation/index.ts` — публичный API.
- `src/features/generation/BodyGeneration/pipeline.ts` — `runPipeline` (retrieve→Generation).
- `src/features/generation/BodyGeneration/index.ts` — `generateBody` (loadSections→assemble→chat).
- `src/features/generation/BodyGeneration/prompt/assemble.ts` + `prompt/base/sections.ts` + `config/generation.config.ts`.
- `src/features/generation/BodyGeneration/types/generation.types.ts` — контракты.
- `src/features/generation/BodyGeneration/lib/{llm,openrouter,chat-types,prompt-files,persist-generation,pick-anchor}.ts`.
- `src/features/generation/title/*` — `generateTitle`, `title-assemble`, `title.config`.
- `src/features/generation/types.ts`, `src/features/generation/lib/prompt-file-usage.ts`.
- `prisma/schema.prisma` — `PipelineRun`, `RetrievalBundle`, `EvalRun`, `GeneratedPost`, `PromptGenerationsFiles`, `PromptFileUsage`, enum `PostType` (4).

Доки: `FeatureGeneration.md`, `GenerationPlan.md`, `title/PlanTitleGeneration.md`, `Retrieval/PresentationRetrieve.md`, `docs/Info_ForGeneration/Generation_Judge_Rules.md` (правила судьи; в рантайме — из БД `PromptGenerationsFiles`).

---

## 1. Куда встраивать (FSD-структура)

Каждый под-шаг — отдельная подпапка (index.ts + types/ + config/ при необходимости); оркестратор — отдельный файл. Ответственность файлов:

```
src/features/generation/
├─ index.ts                         (есть; реэкспорт Generation + BodyGeneration + title)
├─ Generation/                      ← НОВЫЙ оркестратор шага Generation
│  ├─ index.ts                      ← runGeneration(flow): G1→G6, прокидывает FlowState
│  ├─ types/generation-flow.types.ts← FlowState { pipelineRunId, generatedPostId, bundle, assembledPrompt, cleanPrompt, drafts, winner }
│  ├─ config/generation.config.ts   ← константы шага (температуры, инструкции, лимиты)
│  └─ steps/
│     ├─ assemble/   index.ts       ← G1: buildSections→assemblePrompt (обёртка над BodyGeneration/prompt)
│     ├─ cleaner/   index.ts, prompt.ts, types.ts   ← G2: cleanPrompt + запись promptDraft/prompt
│     ├─ multi/     index.ts, types.ts              ← G3: 3 вызова (t + инструкция), drafts в памяти
│     ├─ judge/     index.ts, draft-judge.ts, step.ts, types.ts ← G4 (DraftJudge+drafts) + G5 (2 шага)
│     └─ title/     (ссылка на существующий ../../title)
├─ lib/persist-prompts.ts           ← НОВЫЙ: запись GeneratedPost.promptDraft/prompt
└─ BodyGeneration/                  (есть; generateBody — переиспользуем в multi)
```

Порядок создания: `types/` → `config/` → `lib/persist-prompts.ts` → `steps/assemble` → `steps/cleaner` → `steps/multi` → `steps/judge` → `Generation/index.ts` (оркестратор) → правка `BodyGeneration/pipeline.ts` (после retrieve вызвать `runGeneration`).

`BodyGeneration/pipeline.ts` (верхний уровень): после retrieve вызывает `runGeneration(flow)` вместо прямого `generateBody`.

---

## 2. Шаги — детально (вход/выход/модель/запись/DI/файл)

### 1. retrieve (есть)
`pickAnchorByPillar(pillar)` → `anchorId`; `retrieveBundle({anchorId,trace})` → `BundleResult`.

### 2. Generation (оркестратор `Generation/index.ts`)
`runGeneration(flow)` последовательно вызывает G1→G6, прокидывая `FlowState`.
Все вызовы модели — через `withRetry`. Если шаг вернул невалидный JSON/пустой ответ — ошибку (текст) передаём в следующий user-message того же шага («прошлая попытка невалидна: … исправь»), а не начинаем с нуля (паттерн `title/lib/title.ts`).

**G1. assemble** — файл `Generation/steps/assemble/index.ts`
- Вход: `flow.bundle` + 16 файлов (`loadPromptFiles`).
- Действие: `buildSections(files,input)` → `assemblePrompt(sections)` → собранный промпт (XML 00..09).
- Выход: `flow.assembledPrompt` (строка).

**G2. cleaner** — `Generation/steps/cleaner/{index.ts,prompt.ts,types.ts}`
- **G2.1** Записать `flow.assembledPrompt` в БД: `GeneratedPost.promptDraft` (через `lib/persist-prompts.ts`).
- **G2.2** Cleaner-вызов: модель **Qwen4 35B A3B**/GLM. Вход: собранный промпт + `Generation_Cleaner_Prompt` (микропромпт чистильщика из `PromptGenerationsFiles`, версия = `fileVersion`).
- **G2.3** Действие: чистит дубли/противоречия в **инструкциях**; факты бандла не трогает; без подсчёта токенов; без отчётов/логов. Минимальная очистка микро-моментов, ничего кардинально не меняется
- **G2.4** Записать результат в `GeneratedPost.prompt`. Выход cleaner — только очищенный промпт (без changelog/обёрток).
- Выход: `flow.cleanPrompt` → G3.
- DI: `deps.cleanPrompt`.

**G3. multi-gen ×3** — `Generation/steps/multi/{index.ts,types.ts}` (в БД не пишется)
Три **независимых** вызова. Прошлые драфты НЕ передаём и НЕ записываем — каждый вызов просто берёт тот же очищенный промпт (G2) с другой температурой + фиксированной инструкцией (одинаковой каждый прогон; **утверждено**):
- **G3.1** draft1: t=**0.7**, инструкция «Строго следуй формату и структуре, без самодеятельности.»
- **G3.2** draft2: t=**0.9**, инструкция «Живой разговорный тон, короткие фразы, воздух между абзацами.»
- **G3.3** draft3: t=**1.1**, инструкция «Нестандартный заход: начни с конкретного факта или цифры, без шаблонных вступлений.»
- Модель **GLM 5.3 Flash**/DeepSeek, вход — `flow.cleanPrompt` (+ инструкция слота).
- Выход: `flow.drafts` = 3 объекта (в памяти), схема:
  `{ label: "1"|"2"|"3", text: string, temperature: number, instruction: string }`.
- DI: `deps.generateBody` ×3.

**G4. DraftJudge** — `Generation/steps/judge/draft-judge.ts`
- **G4.1** Создать `DraftJudge` (FK `GeneratedPost`, `promptFileVersion` = `PromptGenerationsFiles.fileVersion`).
- **G4.2** Записать 3 драфта в `DraftJudge.drafts` JSON (с t и инструкцией): `[{label:"1",text,temperature,instruction},{label:"2",...},{label:"3",...}]`.

**G5. judge steps 1–2** — `Generation/steps/judge/step.ts`
Вход judge-вызова: `basePrompt` + `rules` + `left`,`right` (2 драфта по label; каждому передаём его `temperature` и `instruction` — чтобы судья знал, как он генерировался) + `preferences` (слот самообучения, пустой).
- **basePrompt** — базовый промпт судьи. Составим прямо в `judge.ts` (минимальное описание задачи, НЕ 16 файлов). Текст:

  ```
  Ты — судья черновиков тела поста. Твоя задача: определить, какой из двух драфтов лучше, и вернуть winner + justification.
  Победитель выбирается всегда (без tie) — минимальная разница есть всегда, дальнейшая валидация отсеет слабый результат.

  Ты НЕ проверяешь (это вне твоего входа):
  - факты и их соответствие бандлу (бандл не передаётся) — это этап валидации;
  - заголовок — генерируется отдельной итерацией;
  - соответствие промпту, уровню контента, типу поста — это этап валидации.

  Ты сравниваешь сами тексты: насколько они живые, человеческие, близкие к нужному нам посту — по правилам ниже.

  Как делать обоснование (justification):
  1. Прикрепляй все правила, по которым сделан вывод — не ограничивайся одним-тремя. Если вывод опирается на пять правил — прикрепи все пять.
  2. По каждому правилу: назови правило (номер/название), кратко укажи, как оно проявилось в драфтах, и приведи конкретное место (абзац/фраза), где правило нарушено или соблюдено.
  3. Можно опираться не только на правила, но и на собственные данные/наблюдения (общий стиль, логика, читаемость) — если это помогло выбрать лучший.
  4. Вывод: какой драфт лучше и почему (по совокупности правил и наблюдений). Победитель — всегда один из двух.
  ```
- **rules** — файл правил `Generation_Judge_Rules` (раздел «2. Правила»). Лежит в БД в таблице `PromptGenerationsFiles` (версия = `fileVersion`) — берём запросом к БД.
- **G5.1 (шаг 1):** labels "1","2", рандом порядка → модель **GLM 5.3 Flash**/DeepSeek сравнивает **по правилам** → `winner`+`justification` (всегда, RU) → `DraftJudgeStep{step:1,...}`.
- **G5.2 (шаг 2):** победитель шага 1 + label "3", рандом → `DraftJudgeStep{step:2,...}`.
- **G5.3** `DraftJudge.winnerLabel` = победитель шага 2; вернуть только текст.
- DI: `deps.judge`.

**G6. title** — `../../title` (есть). **GLM 5.3 Flash**/DeepSeek, ≤60, по телу победителя.

**G7. persist result** — `GeneratedPost` (body/title/model/fallback победителя). Промпты (G2) и DraftJudge (G4/G5) уже записаны.

---

## 3. БД (УТВЕРЖДЕНО)

Цепочка: `PipelineRun` → `GeneratedPost` (колонки `promptDraft`, `prompt`) → `DraftJudge` → `DraftJudgeStep`.

- `GeneratedPost.promptDraft` — собранный промпт (до чистки).
- `GeneratedPost.prompt` — очищенный промпт (после).
- `DraftJudge.drafts` — 3 драфта `[{label,text,temperature,instruction}]` (не связаны с promptDraft/prompt).
- новые колонки только две что снизу все остальное пишем в generationPost
```prisma
model DraftJudge {
  id String @id @default(cuid())
  generatedPostId String @unique
  generatedPost GeneratedPost @relation(fields:[generatedPostId], references:[id])
  promptFileVersion String
  drafts Json
  winnerLabel String
  createdAt DateTime @default(now())
  steps DraftJudgeStep[]
}
model DraftJudgeStep {
  id String @id @default(cuid())
  draftJudgeId String
  draftJudge DraftJudge @relation(fields:[draftJudgeId], references:[id])
  step Int
  leftLabel String
  rightLabel String
  winnerLabel String
  justification String
}
```

Файл правил судьи (6–10 правил) — в `PromptGenerationsFiles` (версия = `fileVersion`).

---

## 4. Самообучение (на будущее; НЕ влияет сейчас)

- В judge-вызове слот `preferences` — позже правила самообучения («автор чаще выбирает X», возможно метрики).
- Позже — отдельная таблица `LearningRule`; судья читает её и подмешивает в `preferences`.
- Сейчас ничего не делаем — только закладываем место.

---

## 5. Анти-паттерны (НЕ делать — уже забраковано)

1. ❌ Не вводить brief/сжатие контента — ужимает факты.
2. ❌ Не вводить отдельный style-контракт — доки (16 файлов) уже покрывают стиль.
3. ❌ Не вводить метрики судьи — это этап валидации.
4. ❌ Не плодить таблицы/колонки: только `DraftJudge` + `DraftJudgeStep`; `promptDraft`/`prompt` — колонки `GeneratedPost`; `drafts` — только в `DraftJudge`.
5. ❌ Не привязывать `DraftJudge` к `PipelineRun` напрямую — только через `GeneratedPost`.
6. ❌ Не передавать прошлые драфты в multi-gen и не записывать их как «предыдущие» — каждый вызов независим.
7. ❌ Не перегенерировать похожие черновики/«оба плохи» — это валидация.
8. ❌ Не трекать правки чистильщика отдельно (никаких audit-колонок).
9. ❌ Не убирать существующее — только добавлять (убирать только по прямому запросу).
10. ❌ Не скипать ошибку и не начинать с нуля — передавать текст ошибки в следующий промпт.
11. ❌ Не вызывать модель без `withRetry`.
12. ❌ Не хардкодить константы/типы в логике — константы в `config/`, типы в `types/` (FSD).
13. ❌ Не дублировать код — микромодули, переиспользовать `BodyGeneration`/`title`.
14. ❌ Не писать комментарии в каждом углу — только неочевидное.
15. ❌ Не трогать `retrieval/*` — он готов.
16. ❌ Не писать заголовок в теле — `title` отдельным шагом.
17. ❌ Не передавать `facts` (сжатые факты) в судью — не нужно.
