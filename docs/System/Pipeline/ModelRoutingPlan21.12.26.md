# План реализации: маршрутизация моделей, `cleaner`, промпты и `lastStep`

> **Дата:** 21.12.2026
> **Статус:** 📋 **План не реализован** (код `src/**` не менялся; `Regeneration_Prompt` пересижен в БД 21.12.2026)
> **Основание:** живой аудит прогонов — [`ModelProfilesAudit21.12.26.md`](./ModelProfilesAudit21.12.26.md)
> **Включено:** **№1, №2, №4, №5, №6, №7, №11**.
> **Исключено по решению владельца (не делать):** **№3** (`punctuation` — владелец калибрует отдельно), **№8** (`gemini` 503 — сбой Google), **№9** (`pg.Pool`), **№10** (отмена sibling-запросов в `drafts`), **№12** (лейбл/обрезка ошибки в `openrouter.ts`). Задач по созданию/обновлению документации в плане нет.

---

## 1. Контекст проекта (что изучить исполнителю)

- `src/config/model-registry.ts` — единый реестр `MODEL_REGISTRY` (`base` / OpenRouter): все кейсы `ModelCase`, `ModelSpec`, `CaseSpec`, `ProviderRoute`.
- `src/shared/lib/llm/llm.ts` — оркестратор `chatWithFallback`, ветки `gemini` и `claudehub`, `CLAUDEHUB_EXCLUDED_CASES`, `claudehubCostFromUsage`.
- `src/shared/lib/llm/types.ts` — контракты `ChatTextOptions`, `ChatResult`, `ChatDeps`, `ChatFn`.
- `src/shared/lib/llm/config.ts` — `PROVIDER_MAX_TOKENS_CAP`, таймауты и дефолты SSE-транспорта.
- `src/shared/lib/llm/openrouter.ts` — `chatText`: точка, где при пустом ответе (`finish=length`) теряется `cost` из финального `usage`-чанка до `throw`.
- `src/features/generation/Generation/config/generation.config.ts` — `CLEANER_MAX_TOKENS` (сейчас `25000`), `DRAFTS_MAX_TOKENS`, `STEP_TIMEOUTS`.
- `src/features/generation/Generation/index.ts` — фабрики `makeChatTemp`, `makeChatCleaner`, `makeChatJudge` и `partialCosts` / `recordCostOnce`.
- `src/features/generation/Generation/steps/multi/index.ts` и `types.ts` — `generateDrafts`, `DRAFT_SLOTS`, `ChatTempFn`.
- `src/features/generation/Generation/steps/cleaner/index.ts` — цикл ретраев `cleanPrompt` (важно: якорь `anchorPrefix` физически `read-only` и не редактируется `applyDiffBlocks` / `checkGuard`).
- `src/features/validation/Validation/index.ts` — вызовы `analyst`, 5 чекеров (слот A + слот B) и `synthesizer`.
- `src/features/generation/BodyGeneration/prompt/base/sections.ts` — `roleSection` (строки 6–22).
- `src/features/pipeline/index.ts` — `executePipeline`, `lastStep` (строки 67, 79, 101, 125, 307, 354, 375–380).
- `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md`, `Regeneration_Prompt.md`, `Validation_Groundedness_Prompt.md`, `Validation_AI_Tells_Prompt.md`, `Markers/anti_markers.md` — промпты и маркеры (рантайм читает **только БД**!).
- `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` и `src/features/validation/scripts/seed-validation-files.ts` — скрипты пересида БД.
- `src/features/generation/BodyGeneration/__tests__/markers-compat.test.ts` — проверка парсинга `anti_markers.md`.

---

## 2. Уже проверенные модели и слаги (проверки выполнены 21.12.2026)

### OpenRouter (только для `base`)
- **`mistralai/mistral-5-flash`** — `ctx 1 048 576`, `max_out 262 144`, `response_format: true`, `uptime 100%`. Провайдер (дешевле → резерв): `order: ["mistral/contributor", "mistral/zdr"]`, `allow_fallbacks: false` (`contributor`: `$0.084 / $0.24`, `zdr`: `$0.105 / $0.30`).
- **`mistralai/mistral-5-nano`** — `ctx 1 048 576`, `max_out 262 144`, `response_format: true`, `uptime 100%`. Провайдер: `order: ["mistral/contributor", "mistral/zdr"]`, `allow_fallbacks: false` (`contributor`: `$0.042 / $0.12`, `zdr`: `$0.0525 / $0.15`).

### ClaudeHub (только для `claudehub`, все 6/6 вернули `HTTP 200`)
- `claude-opus-5` (`3.7 с`)
- `gpt-6-astra` (`3.4 с`)
- `kimi-k3.1-pro` (`2.6 с`)
- `qwen-3.8-max` (`7.9 с`, сервер эхом возвращает `Qwen-3.8-Max`)
- `qwen3-8-flash` (`3.8 с`)
- `minimax-m4` (`2.9 с`, **thinking-модель**: отдаёт `reasoning_content` даже на коротком ответе — держать `max_tokens = 8 192` и проследить на первом живом `title`)

---

## 3. Архитектура и правила организации кода

- Конфигурация моделей живёт отдельно от логики:
  - `base` — `src/config/model-registry.ts`;
  - `claudehub` — отдельная per-case карта в `src/config/` (рядом с `model-registry.ts`) либо вынесенная константа в `src/shared/lib/llm/config.ts`, без хардкода веток внутри `chatWithFallback`.
- Типы и интерфейсы расширяются только в существующих файлах: `src/shared/lib/llm/types.ts`, `src/features/generation/Generation/steps/multi/types.ts`, `src/features/generation/Generation/types/generation-flow.types.ts`.
- Комментарии — только для неочевидных решений (например, зачем слоты B разделены на 5 отдельных кейсов или зачем `onCost` вызывается до `throw`).
- `reasoning_effort` для OpenRouter **не передаём** (не трогаем `openrouter.ts` в этой части).

---

## 4. Flow изменений по блокам

### Блок A. `base` (OpenRouter) — `src/config/model-registry.ts` и 5 отдельных слотов B (#7)

1. Удалить константу `INKLING` (`thinkingmachines/inkling-2-small`). **`GLM` (`z-ai/glm-5.3-flash`) оставить** только для `cleaner`.
2. Добавить `MISTRAL_5_FLASH` (`mistralai/mistral-5-flash`) и `MISTRAL_5_NANO` (`mistralai/mistral-5-nano`) с `provider: { order: ["mistral/contributor", "mistral/zdr"], allow_fallbacks: false }`.
3. **Разбить общий `validation_ensemble_b` полностью** на 5 независимых кейсов в `ModelCase`, `MODEL_REGISTRY` и `src/features/validation/Validation/index.ts`:
   - `groundedness_ensemble_b` (уже есть)
   - `compliance_ensemble_b` (новый)
   - `voice_tone_ensemble_b` (новый)
   - `ai_tells_ensemble_b` (новый)
   - `structure_ensemble_b` (новый)
   *(Это даёт независимую замену любого слота B и в `base`, и в `claudehub`.)*

**Карта `MODEL_REGISTRY` (`base`):**

| Кейс | Primary | Fallback | Fallback 2 |
|---|---|---|---|
| `chunking` | `deepseek-1017` | `mistral-5-nano` | — |
| `retrieve` | `deepseek-1214` | `mistral-5-nano` | — |
| `cleaner` | **`deepseek-1017`** | **`glm-5.3-flash`** | **`deepseek-1214`** |
| `drafts` | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `generation` (`judge`) | **`mistral-5-nano`** | `deepseek-1214` | `deepseek-1017` |
| `title` | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `analyst` | `deepseek-1214` | **`mistral-5-flash`** | `deepseek-1017` |
| `groundedness` (A) | **`deepseek-1214`** | **`deepseek-1017`** | **`mistral-5-nano`** |
| `compliance` (A) | `deepseek-1214` | `deepseek-1017` | — |
| `voice_tone` (A) | `deepseek-1214` | `deepseek-1017` | — |
| `ai_tells` (A) | **`mistral-5-flash`** | `deepseek-1214` | `mistral-5-nano` |
| `structure` (A) | `deepseek-1214` | `deepseek-1017` | — |
| `groundedness_ensemble_b` (B) | **`mistral-5-flash`** | `deepseek-1214` | `mistral-5-nano` |
| `compliance_ensemble_b` (B) | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `voice_tone_ensemble_b` (B) | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `ai_tells_ensemble_b` (B) | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `structure_ensemble_b` (B) | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |

> *Примечание:* у `compliance`, `voice_tone` и `structure` совпадение `primary = deepseek-1214` в слотах A и B — **намеренное решение владельца**, менять на `mistral-5-nano` не нужно.
| `synthesizer` | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `regenerator` | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |
| `punctuation` | `deepseek-1214` | `deepseek-1017` | `mistral-5-nano` |

---

### Блок B. `claudehub` — per-case матрица и микс `drafts` (#2)

1. Убрать `"cleaner"` из `CLAUDEHUB_EXCLUDED_CASES` (исключённым остаётся только `"retrieve"`).
2. Заменить общую цепочку `CLAUDEHUB_PROFILE_MODELS` на per-case карту (топовая тройка `claude-opus-5` / `gpt-6-astra` / `kimi-k3.1-pro` на основных этапах и во всех 5 чекерах без `qwen`; `qwen` — на лёгких этапах; `minimax-m4` — на `title`).
3. **Гетерогенный `drafts` (`opus / astra / opus`):**
   - В `generateDrafts` (`steps/multi/index.ts`) передавать `slot.label` (`"1" | "2" | "3"`) необязательным третьим аргументом в `chatTemp(messages, temperature, slotLabel?)` (обратная совместимость со старыми тестами/моками сохраняется).
   - В `makeChatTemp` (`Generation/index.ts`) прокидывать `slotLabel` в `chatWithFallback`.
   - В `claudehub`-ветке `llm.ts` выбирать цепочку по `slotLabel` (`"1"` → `opus`, `"2"` → `astra`, `"3"` → `opus`).
4. **Per-model потолки `max_tokens` и тарифы в `claudehub`:**
   - Потолки вывода: `minimax-m4` = `8 192`, `qwen-3.8-max` = `64 000`, `qwen3-8-flash` = `131 072`, `claude-opus-5` / `gpt-6-astra` / `kimi-k3.1-pro` = `128 000`.
   - Если прокси не вернул `usage.cost`, считать по per-model тарифу (вход / выход за 1M): `qwen-3.8-max` (`$0.06 / $0.09`), `qwen3-8-flash` (`$0.04 / $0.10`), `minimax-m4` (`$0.071 / $0.071`), `kimi-k3.1-pro` (`$0.30 / $0.30`), `claude-opus-5` и `gpt-6-astra` (текущий fallback `$0.40 / 1M`).

| Кейс | Primary | Fallback-цепочка |
|---|---|---|
| `retrieve` | OpenRouter | без изменений |
| `cleaner` | `qwen3-8-flash` | `qwen-3.8-max` → `gpt-6-astra` |
| `drafts` (`"1"` / `"3"`) | `claude-opus-5` | `gpt-6-astra` → `kimi-k3.1-pro` |
| `drafts` (`"2"`) | `gpt-6-astra` | `claude-opus-5` → `kimi-k3.1-pro` |
| `generation` (`judge`) | `kimi-k3.1-pro` | `gpt-6-astra` → `claude-opus-5` |
| `analyst` | `gpt-6-astra` | `claude-opus-5` → `kimi-k3.1-pro` |
| `compliance` (A) / `compliance_ensemble_b` (B) | `gpt-6-astra` / `claude-opus-5` | внутри топовой тройки |
| `voice_tone` (A) / `voice_tone_ensemble_b` (B) | `gpt-6-astra` / `claude-opus-5` | внутри топовой тройки |
| `groundedness` (A) / `groundedness_ensemble_b` (B) | `gpt-6-astra` / `kimi-k3.1-pro` | внутри топовой тройки |
| `structure` (A) / `structure_ensemble_b` (B) | `kimi-k3.1-pro` / `gpt-6-astra` | внутри топовой тройки |
| `ai_tells` (A) / `ai_tells_ensemble_b` (B) | `kimi-k3.1-pro` / `gpt-6-astra` | внутри топовой тройки |
| `synthesizer` | `qwen-3.8-max` | `qwen3-8-flash` → `gpt-6-astra` |
| `regenerator` | `claude-opus-5` | `gpt-6-astra` → `kimi-k3.1-pro` |
| `punctuation` | `qwen3-8-flash` | `qwen-3.8-max` → `gpt-6-astra` |
| `title` | `minimax-m4` | `qwen3-8-flash` → `gpt-6-astra` |

---

### Блок C. `cleaner` — `64 000` токенов и честный учёт цены (#1)

1. В `src/features/generation/Generation/config/generation.config.ts` поднять `CLEANER_MAX_TOKENS` с `25_000` до **`64_000`** (`reasoning_effort` не передаём).
2. **Починить потерю `costs.cleaned = 0` при откате:**
   - В `ChatTextOptions` и `ChatDeps` (`src/shared/lib/llm/types.ts`) добавить опциональный `onCost?: (cost: number) => void`.
   - В `chatText` (`src/shared/lib/llm/openrouter.ts`) перед выбросом ошибки пустого ответа (`finish=length`) вызывать `opts.onCost?.(cost)`, если `cost > 0`.
   - В `chatWithFallback` (`src/shared/lib/llm/llm.ts`) гарантированно учитывать `cost` каждой попытки через `deps.onCost` (и успешной, и отбракованной `!isUsableChatResult`) — без двойного сложения.
   - В `makeChatCleaner` (`src/features/generation/Generation/index.ts`) передавать `onCost: trackCost("cleaned")` (и не прибавлять `r.cost` второй раз после возврата).

---

### Блок D. Промпты без лишнего мусора (#4, #5, #6)

1. **`src/features/generation/BodyGeneration/prompt/base/sections.ts` (`roleSection`):**
   - Убрать слова **«Романа Пузата»**: оставить просто *«Ты — автор Telegram-постов. Пишешь как живой человек для аудитории 40–65.»*.
   - **Не** добавлять списки запретов про «знакомого», «описание истории» или «не сказано».
   - Добавить **1 короткую фразу**: ссылки и служебные техпометки источника (`(puzat.ru)`, `(страница кейса)`, `(Пузат)`, `(по интервью)`, таймкоды) в текст поста не переносить — нужен живой текст, а не справочник.
2. **`docs/Info_ForGeneration/Generation_Cleaner_Prompt.md`:**
   - Добавить 1–2 короткие фразы: в редактируемой части бандла вырезать служебные сноски и пометки источника (`(puzat.ru)`, `(страница кейса)`, `(Пузат)`, `(по интервью)`, таймкоды, URL), сохраняя сам факт.
   - *Архитектурное напоминание:* якорь (`anchorPrefix`) в `cleaner/index.ts` остаётся `read-only` — значит, пометки внутри самого якоря `cleaner` не затронет; главный барьер для них ставят `sections.ts` и `Regeneration_Prompt.md`.
3. **`docs/Info_ForGeneration/Validation_Groundedness_Prompt.md`:**
   - Не зажимать конкретные фразы вроде «знакомый». Уточнить, что чекер проверяет **весь текст** на фактическое соответствие бандлу: допустимы небольшие переформулировки и детали ради живости, если они не меняют и не выдумывают факты; а вот служебные техпометки источника, попавшие в текст, и неподтверждённые факты/связи нужно отмечать.
4. **`docs/Info_ForGeneration/Regeneration_Prompt.md`:**
   - Убрать/запретить перенос служебных пометок источника (`(puzat.ru)`, `(страница кейса)`, `(по интервью)`, таймкоды, ссылки) и «экзаменаторские» приписки в стиле *«об этом не сказано»* при правке замечаний `groundedness`/`structure`.
   - Запретить при замене штампов вносить свежие клише из аудита (*«и знаете, что важно»*, *«без фанфар»*, *«упирается в свои 24 часа»*, *«но вот нюанс, о котором честно:»*, *«не бесплатная страховка»*, *«друзья, сегодня про одну вещь…»*, *«если вам откликается эта история…»*).
   - В `deep`-режиме проверять, не остался ли оборванный контекст после вырезки (как *«Ссылки покупать перестал.»* без упоминания ссылок выше).
5. **`docs/Info_ForGeneration/Markers/anti_markers.md` и `Validation_AI_Tells_Prompt.md`:**
   - Добавить найденные фразовые штампы в `anti_markers.md` в формате `- «…»` (проверить, чтобы `markers-compat.test.ts` проходил без ложных префиксных срабатываний) и как иллюстрации механизмов `М02`/`М04`/`М17` в `Validation_AI_Tells_Prompt.md`.
6. **Пересид БД после правок:**
   - `npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts --only=Generation_Cleaner_Prompt,Regeneration_Prompt,anti_markers`
   - `npx tsx src/features/validation/scripts/seed-validation-files.ts --only=Validation_Groundedness_Prompt,Validation_AI_Tells_Prompt`

---

### Блок E. `lastStep` и фиксация шага в `PipelineRun.error` (#11)

**Файл:** `src/features/pipeline/index.ts` (без миграций БД и без правок фронта).
1. Обернуть `onEvent`, передаваемый в `makeGeneration(...)`:
   - после события `assembled` → `lastStep = "cleaned"`;
   - после `cleaned` → `lastStep = "drafts"`;
   - после `drafts` → `lastStep = "judge"`.
2. В `catch (e)` передавать в `updateRun(runId, { status: "failed", error })` сообщение с префиксом `[${lastStep}]` (если его там ещё нет), а в SSE-событие `error` по-прежнему передавать `step: lastStep`.

---

## 5. Тестирование (в конце реализации)

Только прогон сборки и существующих тестов (новые адресные проверки и живые прогоны владелец выполняет сам):

- `npm run typecheck`
- `npm run test:generation` (включая `markers-compat.test.ts`, `assemble.test.ts`, `cleaner.test.ts`)
- `npm run test:pipeline`
- `npm run test:validation`
- `npm run test:regeneration`
- `node --import tsx --test src/shared/lib/llm/__tests__/claudehub-profile.test.ts` (актуализировать под новую per-case карту `claudehub`, если сломается старое ожидание)
