# План: генерация заголовка (отдельный шаг)

> Статус: черновик. Связка: retrieve (готов) → generation (тело готово) → **title (этот план)** → validation (будущее).
> Решение: заголовок — **отдельный шаг** `generateTitle`, с коротким набором статики.

---

## 1. Цель

Добавить в `src/features/generation/` отдельный шаг `generateTitle`, который по готовому телу поста + короткому набору статики + скиллу title + примерам с разборами генерирует `title` (≤60). `body` отдаётся без дублирующей заголовка первой строки.

Почему отдельно (ресёрч): заголовок генерируют из готового поста; качество определяется полнотой контекста (весь пост + голос + примеры), а не ключевым словом. Отдельный шаг даёт title-специфичный набор и порядок, не тащит весь бандл.

---

## 2. Что читать перед работой

- `src/features/generation/index.ts` — текущий `generatePost` (тело + `generateTitle`).
- `src/features/generation/lib/title.ts` — текущий шаг (переделать под новый набор/порядок).
- `src/features/generation/prompt/assemble.ts`, `prompt/base/sections.ts` — сборка секций.
- `src/features/generation/config/generation.config.ts` — `SECTION_ORDER`, `SECTION_HEADERS`, `SECTION_SOURCES`, `TITLE_MAX_CHARS`.
- `src/features/generation/lib/prompt-files.ts` — загрузка статики из БД.
- `docs/System/Generation/TitleSpec.md` — правила заголовка.

---

## 3. Контекст title-шага (короткий)

`generateTitle` получает **не весь бандл**, а:

1. **`body`** — готовый текст поста (самое важное).
2. **Скилл title** — `title-skill` (новый файл, создаёт пользователь; принципы copy-writing/humanizer применительно к заголовкам).
3. **Примеры с разборами** — `title-examples` ✅ **ГОТОВО и в БД**: файл
   `docs/Info_ForGeneration/Skills/title-examples.md` (159 заголовков: 84 из парсера
   webpuzat + 64 BEST + 11 SWIPE; к каждому под-буллет `Разбор:` — чем цепляет,
   близость к теме инвестиций, приём). Загружен в `PromptGenerationsFiles` (name
   `title-examples`, order 17) через `seed-prompt-files.ts`.
4. **6 статических файлов** (короткий набор):
   `VOICE`, `GUARDRAILS`, `STANDARD`, `VOICE_FINGERPRINT`, `anti_markers`, `biomarkers`.

Остальные файлы (`PILLARS`, `LESSONS`, `STYLE_TRANSLATION`, `CONTENT_LEVELS`, `PRODUCT_FACTS`, `TOPICS`, `emotional_markers`, `fear_markers`, `copy-writing`, `humanizer`) в title НЕ идут — лишнее. Упор на `title-examples`.

---

## 4. Контракт входа/выхода

Вход:
- `topic` (тема якоря), `pillar` (PROOF/METHOD/TRUST/HUMAN), `type`, `format` (A–M или null)
- `body` (уже сгенерированный текст)
- `files: Map<string,string>` (6 файлов + title-skill + title-examples)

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

1. В `index.ts` после получения `body` вызвать `generateTitle({ topic, pillar, type, format, body, files }, deps)` (DI: `deps.chat`/мок, `deps.loadTitleFiles`).
2. `generateTitle`:
   - собирает system-промпт в порядке §5;
   - `chat(...)` → `title`;
   - clamp ≤60 по границе слова, без разрыва эмодзи;
   - если `title` пустой/мусорный — fallback: первая строка `body` (≤60), убрать её из `body`;
   - если `title` совпал с началом `body` — вырезать дубль.
3. Обновить тесты: `generation.test.ts` — мок-LLM возвращает заголовок; `title` заполнен, `body` без дубля.

---

## 7. БД

- 6 файлов уже в `PromptGenerationsFiles`.
- `title-examples` ✅ **добавлен и в БД** (name `title-examples`, order 17) через
  `seed-prompt-files.ts` (upsert по name).
- Осталось добавить `title-skill` (создаёт пользователь) в seed.
- `TITLE_SECTION_SOURCES` в `generation.config.ts` — 6 файлов + `title-examples` (+ `title-skill` позже).

---

## 8. Тесты

- `generation.test.ts` — мок `generateTitle`: `title` заполнен, `body` без дубля.
- `title.test.ts` (новый) — clamp ≤60, fallback на первую строку, снятие дубля.
- Без реальной БД/LLM.

---

## 9. Открытые вопросы

1. Имена строк в БД: `title-skill` / `title-examples` — ок?
2. Сколько примеров в `title-examples` (10–20) и формат разбора (1 строка «почему»)?
3. `title-skill` — отдельный файл или секция внутри `title-examples`?