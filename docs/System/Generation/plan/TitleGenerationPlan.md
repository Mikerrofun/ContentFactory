> **Статус: план реализован.** Тело в части clamp/fallback исторично; актуальный контракт — `../feature/TitleGenerationFeature.md` (throw после 3 попыток, без fallback в тело).

# План: генерация заголовка (отдельный шаг)

> Статус: утверждён (черновик решений). Связка: retrieve (готов) → generation (тело готово) → **title (этот план)** → validation (будущее).
> Решение: заголовок — **отдельный шаг** `generateTitle`, встраиваемый в `generatePost`. Пайплайн дальше будет резаться, поэтому title — самостоятельный шаг.
> **Актуализация:** `generatePost` заменён на `runGeneration` (G1..G7); `generateTitle` вызывается в G6. Аварийный фоллбэк на первую строку тела **убран** — при 3 неудачах шаг бросает ошибку. См. `FeatureTitleGeneration.md`.

---

## 1. Цель

Добавить в `src/features/generation/` отдельный шаг `generateTitle`, который по готовому телу поста + скиллу title + `title-examples` + короткому набору статики генерирует `title` (≤60). `body` отдаётся без дублирующей заголовка первой строки.

Почему отдельно (ресёрч): заголовок генерируют из готового поста; качество определяется контекстом (пост + голос + примеры), а не ключевым словом.

---

## 2. Что читать перед работой (куда встраивать)

Основной пайплайн генерации:
- `src/features/generation/index.ts` — `generatePost` (точка встраивания title: после `chat` тела).
- `src/features/generation/pipeline.ts` — `runPipeline` (pick → retrieve → eval → generate → save).
- `src/features/generation/prompt/assemble.ts` + `prompt/base/sections.ts` — промпт тела (title НЕ здесь).
- `src/features/generation/config/generation.config.ts` + `config/models.config.ts` — секции, `TITLE_MAX_CHARS`, модели.
- `src/features/generation/lib/` — `prompt-files.ts`, `llm.ts`, `openrouter.ts`, `chat-types.ts`, `title.ts`, `pick-anchor.ts`, `persist-generation.ts`.
- `src/features/generation/types/generation.types.ts` + `types.ts`.

Смежные файлы:
- `src/features/retrieval/index.ts` — `retrieveBundle → BundleResult` (вход).
- `src/features/retrieval/steps/assemble/assemble.ts` — состав бандла.
- `docs/System/Generation/GenerationPlan.md`, `TitleSpec.md`, `docs/Features(steps)/Generation/generationFeature.md`.
- `docs/Facts:Case:Best/*` (VOICE/GUARDRAILS/STANDARD), `docs/Info_ForGeneration/*` (скиллы, `title-examples`).

Где встраивать: `generateTitle` вызывается внутри `generatePost` (index.ts) **после** `chat` тела; это отдельный шаг, не часть `assemblePrompt`.

---

## 3. Контекст title-шага

`generateTitle` получает **не весь бандл**, а:

1. **`body`** — готовый текст поста (самое важное).
2. **Скилл title** — `title-skill` (уже в БД). Основной блок правил + антипаттерны.
3. **`title-examples`** — ~40–60 лучших заголовков канала + BEST + SWIPE с небольшими разборами (строка в `PromptGenerationsFiles`, order 17). Фиксированный набор, только для стиля (не копировать).
4. **6 статических файлов**: `VOICE`, `GUARDRAILS`, `STANDARD`, `VOICE_FINGERPRINT`, `anti_markers`, `biomarkers`.

Остальные файлы (`PILLARS`, `LESSONS`, `STYLE_TRANSLATION`, `CONTENT_LEVELS`, `PRODUCT_FACTS`, `TOPICS`, `emotional_markers`, `fear_markers`, `copy-writing`, `humanizer`) в title НЕ идут.

---

## 4. Порядок секций title-промпта

```
TITLE 00 ROLE + правила (TitleSpec)
TITLE 01 ТЕЛО (body)                         ← самое важное, первым
TITLE 02 СКИЛЛ (title-skill)                 ← основной блок правил + антипаттерны
TITLE 03 ПРИМЕРЫ (title-examples: заголовки + мини-разборы)
TITLE 04 СТАТИКА (6 файлов, немного)
TITLE 05 OUTPUT (верни только строку заголовка)
```

Каждая секция — XML-блок с source-id (как в основном assemble).

---

## 5. Скилл title (основное)

Жёсткие правила (зашить, взять из GUARDRAILS/STANDARD):
- Без кликбейта, без гарантий, без искусственной срочности, без выдуманных фактов/цифр/доходностей.
- Без AI-паттернов (No AI Tells): без «в современном мире», «раскройте силу», «не X, а Y», штампов.
- Конкретика > абстракция; одна мысль → один крючок.
- Говорить от лица человека, который хорошо относится к аудитории; ближе к аудитории (40–65), как будто от себя.
- 0–2 эмодзи, только по смыслу; ≤60 символов; первая строка, без кавычек/нумерации.

Антипаттерны (несколько, с мини-разбором «почему плохо»):
- Берём из спаренных заголовков (кликбейт/гарантии/интрига-пустышка) — почистим и оформим как «плохо → почему → правило».
- Сильные антипаттерны: **тревога/страх/смешанные эмоции** («95% умрут не заработав», «не дадут уснуть», «ты уже уволен», «пенсия 125.000?!»), **гарантии/кликбейт** («с нуля», «1 000→100 000», «сделают богаче»), **надменность/сравнение** («в 10 раз больше вас»), **fake-уведомления** («попытка входа», «это не твоё сообщение?»), **дефицит/давление** («только 1 раз», «либо/либо»).
- Заголовок должен цеплять, но опираться на **реальный факт из поста**, а не на пустую интригу/тревогу.
- Пример: «Как заработать с нуля (проверено)» → гарантия/клипбейт → нарушает GUARDRAILS.

---

## 6. title-examples (фиксированный, 40–60+ лучших)

- Отобрали лучшие (BEST/SWIPE + удачные спаренные), 40–60+ (можно больше — хорошие паттерны не теряем).
- Разборы **подробные**: за счёт чего цепляет + приём + когда уместно/на грани.
- Убрали: сильные антипаттерны (гарантии/кликбейт/тревога/смешанные эмоции/fake-уведомления/дефицит), семейные в BEST, политический SWIPE.
- Формат: заголовок + подробный разбор (механика/приём).
- Уже в БД (order 17), фиксированный набор, только для стиля — не копировать.

---

## 7. Контракт входа/выхода

Вход:
- `topic`, `pillar`, `type`, `format`
- `body`
- `files: Map<string,string>` (6 файлов + `title-examples` + `title-skill`)

Выход:
- `title` (≤60), `body` без дубля.

---

## 8. Flow

1. В `index.ts` после `body` вызвать `generateTitle({ topic, pillar, type, format, body, files }, deps)` (DI: `deps.chat`/мок, `deps.loadTitleFiles`).
2. `generateTitle`:
   - промпт в порядке §4;
   - `chat` через **withRetry** (VizeryTry, как в других фичах; primary GLM 5.3 Flash → fallback DeepSeek V4.1 Flash без ретраев);
   - **валидация** (сейчас только длина/пустота; полная — validation-этап): не прошёл → **передать ошибку агенту на перегенерацию** (тот же промпт + текст ошибки), **3 попытки**;
   - clamp ≤60 по границе слова, без разрыва эмодзи;
   - fallback: первая строка `body` (≤60), убрать из `body`;
   - если `title` совпал с началом `body` — вырезать дубль.

Валидация:
- Критерий: непустой + длина ≤60 (полный набор правил — в скилле, проверяется позже).
- При невалидном ответе (пусто / длина превышена) — ошибка передаётся агенту, повторный запрос; всего **3 попытки**.

---

## 9. Модели

- Primary — **GLM 5.3 Flash** (`z-ai/glm-5.3-flash`).
- Fallback — **DeepSeek V4.1 Flash** (`deepseek/deepseek-v4.1-flash-1017`).

---

## 10. БД

- 6 файлов + `title-examples` (order 17) + `title-skill` **уже в БД** (`PromptGenerationsFiles`). Миграции/seed не нужны — только обновляем текст (upsert по name).
- `TITLE_SECTION_SOURCES` в `generation.config.ts` — 6 файлов + `title-examples` + `title-skill`.

---

## 11. Тесты

- `generation.test.ts` — мок `generateTitle`: `title` заполнен, `body` без дубля.
- `title.test.ts` (новый) — clamp ≤60, fallback, снятие дубля, ретрай при невалидном.
- Без реальной БД/LLM.

---

## 12. Открытые вопросы

- Нет: N=3, критерий (длина/пустота), антипаттерны — в скилле.
