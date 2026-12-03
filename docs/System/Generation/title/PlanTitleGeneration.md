# План: генерация заголовка (отдельный шаг)

> Статус: черновик. Связка: retrieve (готов) → generation (тело готово) → **title (этот план)** → validation (будущее).
> Решение: заголовок — **отдельный шаг** `generateTitle`, с коротким набором статики и упором на `title-examples`.
> Пайплайн генерации будет дальше резаться на части, поэтому title — отдельный шаг, встраиваемый в `generatePost`.

---

## 1. Цель

Добавить в `src/features/generation/` отдельный шаг `generateTitle`, который по готовому телу поста + короткому набору статики + скиллу title + `title-examples` генерирует `title` (≤60). `body` отдаётся без дублирующей заголовка первой строки.

Почему отдельно (ресёрч): заголовок генерируют из готового поста; качество определяется полнотой контекста (весь пост + голос + примеры), а не ключевым словом.

---

## 2. Что читать перед работой (куда встраивать)

Основной пайплайн генерации (главное):
- `src/features/generation/index.ts` — `generatePost` (точка встраивания title: после получения `body`).
- `src/features/generation/pipeline.ts` — `runPipeline` (pick → retrieve → eval → generate → save).
- `src/features/generation/prompt/assemble.ts` + `prompt/base/sections.ts` — сборка промпта тела (title НЕ здесь).
- `src/features/generation/config/generation.config.ts` + `config/models.config.ts` — секции, `TITLE_MAX_CHARS`, модели.
- `src/features/generation/lib/` — `prompt-files.ts`, `llm.ts`, `openrouter.ts`, `chat-types.ts`, `title.ts`, `pick-anchor.ts`, `persist-generation.ts`.
- `src/features/generation/types/generation.types.ts` + `types.ts` — контракты.

Смежные файлы (вход/контекст):
- `src/features/retrieval/index.ts` — `retrieveBundle → BundleResult` (вход генерации).
- `src/features/retrieval/steps/assemble/assemble.ts` — состав бандла.
- `docs/System/Generation/GenerationPlan.md`, `docs/System/Generation/TitleSpec.md`, `docs/Features(steps)/Generation/generationFeature.md`.
- `docs/Facts:Case:Best/*` (VOICE/GUARDRAILS/STANDARD), `docs/Info_ForGeneration/*` (скиллы, `title-examples`).

Где встраивать: `generateTitle` вызывается внутри `generatePost` (index.ts) **после** `chat` тела; это отдельный шаг, не часть `assemblePrompt` (тот собирает промпт тела).

---

## 3. Контекст title-шага (короткий)

`generateTitle` получает **не весь бандл**, а:

1. **`body`** — готовый текст поста (самое важное).
2. **Скилл title** — `title-skill` (в БД, уже загружен; не перезагружаем).
3. **`title-examples`** — реальные заголовки канала + BEST + SWIPE с разборами (строка в `PromptGenerationsFiles`, order 17). Просто кидаем в контекст как есть, без приоритетов.
4. **6 статических файлов**: `VOICE`, `GUARDRAILS`, `STANDARD`, `VOICE_FINGERPRINT`, `anti_markers`, `biomarkers`.

Остальные файлы (`PILLARS`, `LESSONS`, `STYLE_TRANSLATION`, `CONTENT_LEVELS`, `PRODUCT_FACTS`, `TOPICS`, `emotional_markers`, `fear_markers`, `copy-writing`, `humanizer`) в title НЕ идут.

> `title-examples` — общая строка (order 17), встраивается в этап генерации постов как дополнительная секция.

---

## 4. Контракт входа/выхода

Вход:
- `topic` (тема якоря), `pillar` (PROOF/METHOD/TRUST/HUMAN), `type`, `format` (A–M или null)
- `body` (уже сгенерированный текст)
- `files: Map<string,string>` (6 файлов + `title-examples` + `title-skill`)

Выход:
- `title` — строка ≤60, первая строка поста
- `body` — без дублирования заголовка

---

## 5. Порядок секций title-промпта

```
TITLE 00 ROLE + правила (TitleSpec)
TITLE 01 ТЕЛО (body)                         ← самое важное, первым
TITLE 02 СКИЛЛ (title-skill)
TITLE 03 ПРИМЕРЫ (title-examples: заголовки + разборы)
TITLE 04 СТАТИКА (6 файлов, немного)
TITLE 05 OUTPUT (верни только строку заголовка)
```

Каждая секция — XML-блок с source-id (как в основном assemble).

---

## 6. Flow (без кода)

Модели (как в основной генерации): **primary — ERNIE 5.5 Flash** (`baidu/ernie-5.5-flash-preview:free`), **fallback — GLM 5.3 Flash** (`z-ai/glm-5.3-flash`). Primary через withRetry → fallback без ретраев.

1. В `index.ts` после получения `body` вызвать `generateTitle({ topic, pillar, type, format, body, files }, deps)` (DI: `deps.chat`/мок, `deps.loadTitleFiles`).
2. `generateTitle`:
   - собирает system-промпт в порядке §5;
   - `chat(...)` через **withRetry** (визари-драй) → `title`;
   - **валидация** заголовка (≤60, непустой, без кавычек/нумерации): не прошёл → повторный запрос тем же промптом (withRetry, N попыток);
   - clamp ≤60 по границе слова, без разрыва эмодзи;
   - если после ретраев `title` пустой/мусорный — fallback: первая строка `body` (≤60), убрать её из `body`;
   - если `title` совпал с началом `body` — вырезать дубль.
3. Обновить тесты: `generation.test.ts` — мок-LLM возвращает заголовок; `title` заполнен, `body` без дубля.

---

## 7. БД

- 6 файлов + `title-examples` (order 17) + `title-skill` уже в `PromptGenerationsFiles`. Ничего не перезагружаем.
- `TITLE_SECTION_SOURCES` в `generation.config.ts` — 6 файлов + `title-examples` + `title-skill`.

---

## 8. Тесты

- `generation.test.ts` — мок `generateTitle`: `title` заполнен, `body` без дубля.
- `title.test.ts` (новый) — clamp ≤60, fallback на первую строку, снятие дубля, ретрай при невалидном.
- Без реальной БД/LLM.

---

## 9. Ревью входных файлов

**title-examples.md** — сильный: реальные заголовки + разборы (механика/приём/релевантность), 3 блока (канал/BEST/SWIPE), 159 записей, год — верно.
- Механики (в т.ч. кликбейт/гарантии) могут быть ок — уточняется у собственника.
- Почти-дубли между блоками — ок (дедуп не критичен).

**SKILL(Title_generation).md** — каркас хороший; уже в БД. Подтянуть (не блокирует):
1. `name`/«аудитория 25–65» — сделать общим под проект (Пузат.ру, 40–65).
2. Явно: примеры — механика, не шаблоны; не копировать гарантии/кликбейт.
3. Короткий анти-AI-чек + «конкретика > абстракция».
4. «Первая строка, без кавычек, ≤60».

---

## 10. Открытые вопросы

1. N попыток ретрая при невалидном заголовке (3?) — ок?
2. Критерий валидации заголовка: только длина/пустота или ещё запрет кликбейта/гарантий?