# Шаги пайплайна генерации поста (актуальный порядок)

> **Дата:** 20.12.2026
> **Теги:** `#pipeline` `#steps` `#generation` `#validation` `#regeneration` `#title`
> **Код:** `src/features/pipeline/index.ts` (`runPipeline`), `src/features/generation/Generation/index.ts`, `src/features/validation/Validation/index.ts`, `src/features/regeneration/index.ts`, `src/features/generation/title/index.ts`, `src/shared/lib/llm/llm.ts`, `src/features/pipeline-run/{config/index.ts,model/store.ts,model/from-db.ts}`.

---

## Порядок шагов

```text
1. bundle (retrieve)
   → 2. eval (evalKit)
   → 3. assembled (G1)
   → 4. cleaned (G2)
   → 5. drafts (G3 ×3)
   → 6. judge (G4/G5 + G7 persist body)
   → 7. validation (analyst → 5 checkers → synthesizer)
   → 8. regeneration (1 проход по телу → finalBody)
   → 9. title (генерация заголовка по finalBody)
   → 10. final (done)
```

> **Изменение от 20.12.2026:** шаг `title` перенесён из `Generation` (бывший G6) в отдельный финальный шаг `runPipeline` **после `Validation` и `Regeneration`**. Заголовок генерируется ровно один раз по итоговому тексту поста (`finalBody`), а из `Generation`, `BodyGeneration` и `Validation` (включая паспорт аналитика и `Validation_Analyst_Prompt` v6) упоминания и передача заголовка полностью убраны.

---

## Краткое описание каждого шага

1. **`bundle` (retrieve)** — по пиллару выбирается якорь (`pickAnchorByPillar`), собирается бандл контекста (`retrieveBundle`: recall → RRF → dedup → depletion → MMR → rerank → assemble), сохраняется `RetrievalBundle`.
2. **`eval` (evalKit)** — судья бандла оценивает `coherence / coverage / legibility / noise / composite` и пишет `EvalRun`. Без валидного `EvalContext` пайплайн падает fail-fast до старта генерации.
3. **`assembled` (G1)** — собирается первичный промпт тела поста из статики (`PromptGenerationsFiles`, без файлов заголовка) и бандла; создаётся строка `GeneratedPost` со статусом `assembled` и пустым `title: ""`.
4. **`cleaned` (G2)** — агент-чистильщик правит только секцию `01` (бандл) SEARCH/REPLACE-диффами с опорой на `EvalContext` и read-only якорем; результат сохраняется в `GeneratedPost.prompt`.
5. **`drafts` (G3 ×3)** — по очищенному промпту параллельно генерируются 3 черновика тела поста под разными углами пиллара и температурами.
6. **`judge` (G4/G5 + G7 persist)** — слепой судья в 2 раундах выбирает лучший драфт и пишет `DraftJudge` / `DraftJudgeStep`. В G7 `saveGenerationResult` сохраняет тело победителя (`body`, `model`, `fallback`, `status: "done"`) в `GeneratedPost` — `title` остаётся пустым.
7. **`validation` (Shadow)** — изолированный блок (`try/catch`): аналитик строит паспорт текста (только по телу, без заголовка), 5 чекеров (`groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`) проверяют текст параллельно в x2-ансамбле, синтезатор сводит замечания в `summary`, код считает финальный `verdict`. Результат пишется в `ValidationRun`.
8. **`regeneration`** — один проход перегенератора по `gen.body` и `validation.summary` (`surgical` или `deep`); результат сохраняется в `RegenerationRun`. Если перегенерация завершилась со статусом `done` и непустым `regeneratedText`, в `finalBody` идёт новый текст; при `skipped`, `failed` или сбое валидации — остаётся `gen.body`.
9. **`title`** — в `runPipeline` запускается `generateTitle` (кейс модели `"title"`, `temperature: 0`, `≤60` символов, до 3 попыток, дедлайн `TITLE_STEP_TIMEOUT_MS`) строго по `finalBody` (без бандла).
   - **Вход промпта (`00..05`):** `00 role` (роль, жёсткие правила, `pillar` / `format` / `topic`), `01 body` (`finalBody`), `02 title-skill`, `03 title-examples`, `04 static` (`VOICE`, `GUARDRAILS`, `STANDARD`, `VOICE_FINGERPRINT`, `anti_markers`), `05 output` (одна строка, без дубля первой строки тела).
   - **Завершение:** `savePostTitle` (обновляет `GeneratedPost.title`) → `recordCost("title")` → `updateRun(runId, { status: "generated" })` → SSE-событие `title`. При ошибке/таймауте частичная стоимость фиксируется, прогон получает `status: "failed"` и `error` с `step: "title"` (пост, валидация и перегенерация в БД сохраняются).
10. **`final` (`done`)** — формируется итоговый `GenerationResult` (`title` + `finalBody`) и эмитится финальное SSE-событие `done`.

---

## Профиль моделей `gemini` и нюансы UI / `/compare`

- **Профиль `"gemini"`** (`src/shared/lib/llm/llm.ts`): переключает на Google AI Studio (`gemini-helium → gemini-4-hydrogen → gemini-3.8-flash`, без отката на OpenRouter) кейсы `drafts`, `analyst`, `synthesizer`, `regenerator` и **`title`**. Для `drafts` используется `reasoningEffort: "medium"`, для `analyst`, `synthesizer`, `regenerator` и `title` — `"high"`.
- **Статус в БД и `/compare` (`from-db.ts`, `run-from-db.ts`):** `PipelineRun.status = "generated"` выставляется только после записи заголовка (`savePostTitle`), поэтому незавершённый или упавший на `title` прогон не помечается готовым. `steps.title` и `steps.final` в `/compare` строятся только при непустом `GeneratedPost.title` (и `!failed` для `final`); модель и файлы тела в блок `Title` из БД не подмешиваются (`model: ""`, `files: []`).
- **Ошибки в живой ленте (`store.ts`):** обработчик `error` ориентируется на `evt.step` из `STEP_ORDER` и сбрасывает зависшие `active`-шаги, чтобы красным подсвечивался именно упавший шаг.
