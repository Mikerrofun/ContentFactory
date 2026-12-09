> **Архив (v1 план).** Реализован и заменён каноном `docs/System/Generation/feature/GenerationFeature.md` + планом улучшения в `Generation/plan/`.

# Generation — план (сырая генерация постов)

> Статус: v4 (добавлены humanizer + copy-writing; валидация — суб-агенты со скиллами).
> Связка: retrieve (готов) → **generation (этот этап)** → validation (будущее) → learning (будущее).
> **Актуализация:** это план первого (одношагового) варианта генерации — `generatePost`. Текущий конвейер — G1..G7 (`runGeneration`), см. `GenerationImprove/GenerationImprovePlan.md` и `GenerationImprove/featureGenerationImprove.md`. `generatePost` заменён на `runGeneration`; `runPipeline` переехал в `src/features/pipeline/`.

---

## 0. Основные файлы для изучения

- `docs/System/MainPLAN.md` — карта этапов (генерация = Этап 4).
- `docs/System/Prompt/prompt.md` — черновик архитектуры промпта.
- `docs/System/Validation/validation.md` — «что хорошо» + §11 скиллы для валидации.
- `docs/System/Metrics/metrics.md` — 17 метрик (в генератор не дампим).
- `docs/System/Retrieval/PresentationRetrieve.md` + `src/features/retrieval/index.ts` + `steps/assemble/assemble.ts` — состав бандла.
- `docs/TZ/brief.md` — сервер + БД. `AGENTS.md` — стек.

---

## 1. Состав статики (16 файлов, полными)

Facts:Case:Best (5): `PILLARS`, `VOICE`, `GUARDRAILS`, `STANDARD`, `TOPICS`
Info_ForGeneration (5): `LESSONS`, `STYLE_TRANSLATION`, `VOICE_FINGERPRINT`, `CONTENT_LEVELS`, `PRODUCT_FACTS`
Markers (4): `anti_markers`, `biomarkers`, `emotional_markers`, `fear_markers`
Skills (2): `humanizer` (SKILL.md — основной анти-AI-блок), `copy-writing` (принципы: No AI Tells, гейт 3 вопросов, ясность; page-часть вырезаем)

НЕ идут (в бандле / данные): `AUDIENCE`, `FACTS`, `KNOWLEDGE`, `KNOWLEDGE2`, `BEST`, `CASE`, `SWIPES`.
Валидация/редактура — отдельный этап, в этом плане не расписывается.

Динамика (вход): тип поста (пиллар+формат) + описание (из PILLARS) + бандл. Вывод: свободный текст + заголовок ≤60.

---

## 2. Архитектура (FSD; типы/конфиги отдельно)

`src/features/generation/` по образцу `retrieval/`: `types/`, `config/`, `prompt/base/`,
`prompt/assemble.ts` (бандл → base → тип → few-shot → output), `lib/`, `index.ts` (DI), `run.ts`, `scripts/`.
Модель: OpenRouter `glm 5.3 flash` (primary), fallback `deepseek v4.1 flash`. Тесты: vitest.

---

## 3. Порядок блоков (бандл — в начале)

```
00 ROLE + задача
01 BUNDLE
02 HARD: GUARDRAILS + PRODUCT_FACTS + LESSONS + humanizer + anti_markers
03 ГОЛОС: VOICE + VOICE_FINGERPRINT
04 СТРУКТУРА: PILLARS + STYLE_TRANSLATION
05 ОФОРМЛЕНИЕ: STANDARD + CONTENT_LEVELS + TOPICS
06 КОПИРАЙТ: copy-writing (принципы)
07 СЛОВАРИ: biomarkers + emotional_markers + fear_markers
08 FEW-SHOT (пусто)
09 OUTPUT
```
Каждая секция — XML-блок с source-id; бандл — блок с подзаголовками полок.

---

## 4. Нормализация исходников (сделано)

8 конфликтов разрешены + чистка артефактов (VOICE/GUARDRAILS/STANDARD).

---

## 5. БД

Таблица `PromptGenerationsFiles` (id, name unique, text, fileVersion, order, createdAt, updatedAt).
Сид `scripts/seed-prompt-files.ts` — upsert по name. Применено: **16 строк** (14 + humanizer + copy-writing).

---

## 6. Задачи (flow, без кода; ссылки)

1. БД: расширить сид до 16 (humanizer + copy-writing) + применить. Образец `prisma/schema.prisma` (`EvalRun`).
2. Каркас `src/features/generation/` по слоям — образец `retrieval/`.
3. Типы/конфиги — образец `retrieval.types.ts` / `retrieval.config.ts`.
4. Секции `prompt/base/` (§3) — XML + source-id.
5. Ассемблер `assemble.ts` (образец `steps/assemble/assemble.ts`).
6. Загрузка секций из БД (fallback файлы).
7. `index.ts` (`generatePost`) + `run.ts`; DI.
8. Запись результата в БД.
9. Тесты (§7).

---

## 7. Тесты (минимальные, в конце)

- `assemble.test.ts` — порядок блоков, бандл в начале, все 16 секций на месте.
- `generation.test.ts` — `generatePost` с мок-LLM (DI), контракт вывода.
- Без реальной БД/LLM. Образец `retrieval/__tests__/`.

---

## 8. Открытые вопросы

1. Формат записи результата согласовать с validation.
2. Кто передаёт тип+формат на вход.
3. copy-writing: брать полный файл или вырезанный «принципы» (рекомендую вырезанный, без page-фреймворка).
