> **Статус: план реализован частично.** Раскладка `input/diff/applicator/guard` в коде есть; противоречия плану: `CLEANER_MAX_TOKENS` = 45000 (не 15000), cleaner GLM→Qwen (не Qwen primary), защита секции 01 НЕ в коде. Актуальное поведение — `../../feature/GenerationFeature.md` §4.4.

# CleanerAgentPlan — чистильщик как агент с diff (SEARCH/REPLACE)

> Статус: v1 (детальный, с точками встройки в код). Ничего не убираем из Generation — только меняем G2 cleaner.
> **Реализовано** (см. `GenerationJudge_Cleaner_ImproveFeature.md`): guard `CLEANER_MAX_DIGIT_DROP=0.12` (в плане было 0.15), `CLEANER_MAX_TOKENS=15000` **оставлен** (в плане предлагалось убрать) — под большие SEARCH/REPLACE диффы.
> Связка: retrieve (готов) → **generation (этот план, шаг G2)** → validation (отдельный этап).
> Модели: cleaner — **Qwen4 35B A3B** (primary, кэш статик. промпта) → **GLM 5.3 Flash** (fallback), withRetry→fallback.
> Принципы: **FSD** (под-шаги cleaner — отдельные микромодули), типизация — в `types/`, константы — в `config/`, микромодули, без дублирования. Комментарии — минимум.
> **withRetry — ВЕЗДЕ**: каждый вызов модели через `withRetry` (primary→fallback).

---

## Требования к плану

1. **Основные файлы для изучения — в начале.** Перед задачами перечислить ключевые файлы, которые агенту нужно прочитать, чтобы понять проект и именно место работы (G2 cleaner): `Generation/index.ts`, `steps/cleaner/*`, `BodyGeneration/lib/{llm,chat-types,openrouter}.ts`, `lib/persist-prompts.ts`, `config/generation.config.ts`, `types/generation-flow.types.ts`, `prisma/schema.prisma` (GeneratedPost), `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md`.
2. **Тесты — в конце и минимальные.** Не перегружать агента тестами; только точечная проверка ключевых мест (diff-парсер, аппликатор, guard, ретрай).
3. **В задачах — не код, а подробный флоу.** Описывать поток данных словами и на что ссылаться (какие файлы/функции), а не приводить готовый код.
4. **Не просить документацию.** Документацию пользователь сделает после полного рефакторинга — в плане её не запрашивать.
5. **Типизация — в файлы типов, конфиги — в `config/` (FSD).** Никакой типизации/констант внутри файлов с логикой; всё по принципу FSD.
6. **Комментарии — только важные.** Только по самым важным и на первый взгляд непонятным моментам, не в каждом углу.

---

## 0. Зачем (проблема)

Текущий cleaner (G2) требует **вернуть весь очищенный промпт целиком** (~196k символов). Модель обязана напечатать весь текст токен-за-токеном → **10+ минут** на один прогон (а с ретраями — десятки минут). Это узкое место всего пайплайна.

Решение (как в больших проектах, напр. Aider `diff` edit format): cleaner возвращает **не весь файл, а SEARCH/REPLACE блоки** (только изменения). Их применяет **код-аппликатор**. Выход модели — 0.5–2k символов → **секунды**. Факты не теряются (детерминированное применение + guard).

---

## 1. Что меняется (кратко)

1. **Формат выхода cleaner** → Aider SEARCH/REPLACE блоки (вместо целого промпта).
2. **Модель cleaner** → **Qwen4 35B A3B** (primary), GLM (fallback). Убрать отдельную `LLM_CLEANER_MODEL` (DeepSeek) и `CLEANER_MAX_TOKENS` (не ограничиваем вывод).
3. **Вход cleaner** → system = микропромпт чистильщика (переписываем под diff-выход + «блок 01 не менять»), user = **полный assembled-промпт 200k**.
4. **Шаг cleaner разбивается** на под-шаги: `input → diff → applicator → guard` (внутри `steps/cleaner/`).
5. **Guard** → проверка по % (длина ≤30% потери, цифры ≤15% потери, секция 01 не изменена). При провале — **повтор diff** с передачей ошибки guard + прошлого diff. После исчерпания ретраев — **откат на оригинальный assembled-промпт (берём promptDraft, в `prompt` ничего не пишем — это будет значить ошибку)** (прогон продолжается).

---

## 2. Архитектура (FSD)

```
src/features/generation/Generation/steps/cleaner/
├─ index.ts        ← оркестратор cleaner: input → diff → applicator → guard (с ретраями)
├─ input.ts        ← loadPromptDraft(id) + loadCleanerPrompt() (микропромпт из БД)
├─ prompt.ts       ← buildCleanerMessages(micro, assembled, error?, lastDiff?)
├─ diff.ts         ← parseDiffBlocks(raw) → DiffBlock[] (SEARCH/REPLACE)
├─ applicator.ts   ← applyDiffBlocks(original, blocks) → { text, rejected }
├─ guard.ts        ← checkGuard(original, cleaned) → { ok, reason? }
└─ types.ts        ← DiffBlock, ApplyResult, GuardResult, CleanerDeps
```

Константы — в `Generation/config/generation.config.ts`. Типы — в `types.ts`.

### 2.1. Контракты (types.ts)

```ts
export interface DiffBlock {
  search: string;   // дословный кусок оригинала
  replace: string;  // на что заменить (пусто = удалить)
}

export interface ApplyResult {
  text: string;     // промпт после применения блоков
  rejected: number; // сколько блоков не найдено/отклонено
}

export interface GuardResult {
  ok: boolean;
  reason?: string;  // текст ошибки для следующего diff-запроса
}

// Результат cleaner: ok=false → откат (prompt не пишем, cleanPrompt = assembled)
export interface CleanerResult {
  text: string;
  ok: boolean;
}

export interface CleanerDeps {
  loadPromptDraft?: (generatedPostId: string) => Promise<string>;
  loadCleanerPrompt?: () => Promise<string>;
  chat: import("../../../BodyGeneration/lib/chat-types").ChatFn;
}
```

### 2.2. Поток cleaner (index.ts)

```
cleanPrompt(generatedPostId, chat, deps):
  [assembled, micro] = [loadPromptDraft(id), loadCleanerPrompt()]   // input
  lastError = null; lastDiff = null
  for attempt in 1..CLEANER_MAX_ATTEMPTS:                            // diff
    raw      = chat(buildCleanerMessages(micro, assembled, lastError, lastDiff))
    blocks   = parseDiffBlocks(raw)
    {text, rejected} = applyDiffBlocks(assembled, blocks)            // applicator
    guard    = checkGuard(assembled, text, rejected)                // guard
    if guard.ok: return text                                        // успех → пишем prompt
    lastError = guard.reason; lastDiff = raw                        // передаём в следующий запрос
  // исчерпаны ретраи → откат: используем assembled (promptDraft), в prompt НИЧЕГО не пишем (сигнал ошибки)
  return { text: assembled, ok: false }
```

> Возврат cleaner — `{ text, ok }`. Оркестратор пишет `prompt` только при `ok: true`; при `ok: false` (откат) `prompt` остаётся пустым, а `cleanPrompt` для G3 берётся из `assembled` (promptDraft).

---

## 3. Под-шаги — детально

### 3.1. input.ts
- `loadPromptDraft(id)` — `SELECT promptDraft WHERE id` (уже есть, переносим).
- `loadCleanerPrompt()` — `SELECT text WHERE name = CLEANER_PROMPT_FILE` (уже есть).

### 3.2. prompt.ts (сообщения cleaner)
- system = микропромпт чистильщика (обновлённый, см. §5).
- user = **полный assembled-промпт**.
- Если есть `lastError` (guard) и `lastDiff` — добавляем в user:
  ```
  Прошлая попытка не прошла guard: {lastError}.
  Прошлый diff (не применять повторно, перепроверь промпт и дай новый):
  {lastDiff}
  Верни только новые SEARCH/REPLACE блоки.
  ```

### 3.3. diff.ts (парсер SEARCH/REPLACE)
- Регэксп по маркерам Aider:
  ```
  <<<<<<< SEARCH
  ...search...
  =======
  ...replace...
  >>>>>>> REPLACE
  ```
- Возвращает `DiffBlock[]`. Пустой/битый блок игнорируется.
- Допускаем несколько блоков подряд.

### 3.4. applicator.ts (применение к оригиналу)
- Для каждого блока по порядку:
  1. `idx = text.indexOf(search)` — точное совпадение.
  2. Если `idx < 0` — попытка **гибкого совпадения по пробелам** (нормализуем пробелы/переводы строк, ищем нормализованный search в нормализованном тексте, мапим обратно).
  3. Если всё ещё не найдено — **блок отклоняется** (`rejected++`), пропускаем.
  4. **Защита секции 01**: если `idx` попадает в диапазон секции 01 оригинала — блок отклоняется (`rejected++`).
  5. Иначе — заменяем `text = text[:idx] + replace + text[idx+search.length:]`.
- Возвращает `{ text, rejected }`.

### 3.5. guard.ts (проверка)
Пороги (config):
```
CLEANER_MAX_LEN_DROP   = 0.30   // потеря длины > 30% → fail
CLEANER_MAX_DIGIT_DROP = 0.12   // потеря цифр > 12% → fail (в плане было 0.15)
```
Проверки:
1. **Длина**: `lenDrop = (origLen - newLen) / origLen`; если `> 0.30` → fail `«слишком сильная обрезка: потеряно {..}% длины»`.
2. **Цифры/факты**: `digDrop = (origDigits - newDigits) / origDigits`; если `> 0.15` → fail `«потеряно {..}% цифр/фактов»`.
3. **Секция 01**: если `section01(original) !== section01(new)` → fail `«секция 01 (факты retrieve) изменена»`.
4. `rejected > 0` не валит guard (часть блоков могла не найтись — это нормально), но если `rejected === blocks.length` и длина не изменилась — считаем «нет правок» (ok, вернём оригинал).
- Иначе `ok: true`.

### 3.6. index.ts (оркестратор) — см. §2.2.
- `CLEANER_MAX_ATTEMPTS` — число попыток diff (напр. 3).
- Возвращает `CleanerResult`. При `ok: false` (исчерпаны ретраи) — откат: `text = assembled`, `prompt` не пишем.

---

## 4. Модель и конфиг

- **Убрать** `LLM_CLEANER_MODEL` из `src/config/env.ts` и `.env`.
- **Убрать** `CLEANER` export из `BodyGeneration/config/models.config.ts`.
- `CLEANER_MAX_TOKENS` **оставлен** в `Generation/config/generation.config.ts` = `15000` (в плане предлагалось убрать; на практике вывод ограничен под большие SEARCH/REPLACE диффы).
- `chatCleaner` в `Generation/index.ts` → кейс `cleaner` (Qwen4 Flex, кэш статик. промпта) с `maxTokens: CLEANER_MAX_TOKENS`.
- Добавить в config: `CLEANER_MAX_LEN_DROP`, `CLEANER_MAX_DIGIT_DROP`, `CLEANER_MAX_ATTEMPTS`.

### 4.1. Fallback и withRetry (единый паттерн)

Проблема: **fallback был слепым и одноразовым** — основная модель имела 3 ретрая, запасная одну попытку и без контекста ошибки. Смысл fallback (спасти прогон) реализован хуже, чем мог бы. Паттерн дублировался в трёх местах проекта.

Единый паттерн (как в `generationImproveRefactoringFeature.md`):

```
primary → withRetry(3) ──ok──▶ { model: primary, fallback: false }
                  └─err──▶ fallback(messages + контекст ошибки) через withRetry(3)
```

Правила:
- Входной `messages` не мутируем (делаем копию).
- Текст ошибки обрезаем до 300 символов и добавляем в fallback как user-message «Основная модель … не ответила после 3 попыток: … Выполни задачу.».
- Fallback получает тот же `backoff`, что и primary, и тоже 3 ретрая.
- Cleaner использует тот же `chatWithFallback` (Qwen4 primary → GLM fallback) — без отдельной модели.

---

## 5. Микропромпт чистильщика (обновить в БД — НЕ делать сейчас, только описать)

Файл `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md` переписать под diff-выход:
- Роль: чистильщик + структуратор, возвращает **только SEARCH/REPLACE блоки**.
- **Блок 01 (факты retrieve) — не менять вообще** (ни одного SEARCH-блока в него).
- Что чистить (секции 00, 02–09): дубли/воду, умеренная структуризация, факты/числа/имена сохраняются.
- **Формат выхода (подробно)**: только блоки
  ```
  <<<<<<< SEARCH
  точный кусок оригинала
  =======
  новый кусок (пусто = удалить)
  >>>>>>> REPLACE
  ```
  - SEARCH — дословно из промпта (символ-в-символ).
  - Блоки короткие, только меняемое + пара строк контекста для уникальности.
  - Перемещение = 2 блока (удалить + вставить).
  - Если чистить нечего — вернуть пустой вывод (или «NO_CHANGES»).
- Запреты: не возвращать весь промпт, не менять блок 01, не выдумывать.
- Выход: только блоки (без отчётов/обёрток).

Обновление в БД (`seed-prompt-files.ts` upsert) — отдельный шаг при реализации.

---

## 6. Порядок реализации

1. Config: убрать `LLM_CLEANER_MODEL`/`CLEANER`/`CLEANER_MAX_TOKENS`, добавить guard-константы.
2. `steps/cleaner/`: `types.ts` → `diff.ts` → `applicator.ts` → `guard.ts` → `prompt.ts` → `input.ts` → `index.ts`.
3. `Generation/types/generation-flow.types.ts`: `GenerationDeps.cleanPrompt` → `Promise<CleanerResult>` (было `Promise<string>`).
4. `Generation/index.ts`: `chatCleaner` → обычный `chat`; G2 пишет `prompt` **только при `ok:true`**, при `ok:false` (откат) `prompt` не пишем, `cleanPrompt` для G3 = `assembled`.
5. Обновить микропромпт (файл + upsert в БД).
6. Минимальные тесты в конце (diff-парсер, аппликатор, guard, ретрай с ошибкой), прогон CASE_0038, замер % и времени.

> Сверено с рефакторингом (main): fallback с контекстом+`withRetry(3)` в `llm.ts`, честные `model`/`fallback` в `Draft` (G7 пишет реальные), `persistPrompts` без `promptDraft` в patch — план согласован, конфликтов нет.

---

## 7. Анти-паттерны (НЕ делать)

1. ❌ Не возвращать весь промпт из cleaner (это и есть 10 минут).
2. ❌ Не ограничивать вывод `max_tokens` (diff и так маленький).
3. ❌ Не прятать секцию 01 от агента (передаём, но запрещаем менять + guard).
4. ❌ Не «угадывать» ненайденный SEARCH — блок отклоняется.
5. ❌ При провале guard не откатываться молча на оригинал сразу — сначала ретрай diff с ошибкой + прошлым diff.
6. ❌ Не хардкодить пороги/типы в логике — в `config/`/`types/`.
7. ❌ Не дублировать — переиспользуем `withRetry`/`chatWithFallback`.
8. ❌ Не трогать `retrieval/*` (кроме удаления файлов runs) и другие шаги Generation.
