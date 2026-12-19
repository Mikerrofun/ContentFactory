---

**Дата:** 19.12.2026
**Теги:** #features #generation #system-files #cleaner #judge #llm-transport

---

# Рефакторинг системных файлов и этапа генерации G1–G5

## 1. Зачем

Конвейер генерации поста (G1–G6) собирал системный промпт из 16 статических файлов, часть которых была создана для офлайн-чанкинга и планирования серий, а статические секции стояли *после* динамических `00 role` и `01 bundle`, из-за чего не работал KV/prefix-кэш провайдеров. Помимо этого в коде этапа генерации и общего LLM-транспорта накопились конкретные сбои:

- в `cleaner` 100% отклонённых непустых `SEARCH`-блоков проходили проверку как `ok: true`, а `numberTokens` склеивал независимые числа через переносы строк и конфликтовал с проверкой сырых цифр `digDrop` при удалении дублей;
- мультигенерация драфтов (`G3`) работала с дефолтным `DEFAULT_MAX_TOKENS = 7000` (обрыв длинного reasoning) и без проверки `finish_reason === "length"` в SSE-транспорте;
- фолбэк в `chatWithFallback` дописывал второе `user`-сообщение поверх первого (`[system, user, user]`), `title` ходил в кейс `"generation"` вместо `"title"`, а детерминированные шаги (`cleaner`, `judge`, `title`) зависели от `LLM_TEMPERATURE`;
- парсер судьи `resolveWinner` выхватывал первую попавшуюся цифру из произвольной строки (например, `"1 хуже 2"` давало победителя `"1"`);
- у `z-ai/glm-5.3-flash` в реестре и двух API-роутах был прибит снятый у OpenRouter провайдер `relace/fp4` (HTTP 404).

После реализации отцеплены служебные файлы, перестроен порядок секций под KV-кэш, вынесено правило приоритета `GUARDRAILS` в базовые промпты этапов, починены баги в `cleaner`, `judge`, `openrouter.ts`, `llm.ts` и провайдерах GLM, а 14 промпт-файлов точечно вычищены и пересижены в `PromptGenerationsFiles`.

## 2. Где/что уже было

Реализация встроена в существующий конвейер генерации без изменения схемы Prisma и без миграций БД:

- Оркестратор `runGeneration` (`src/features/generation/Generation/index.ts`) — точка запуска шагов `assemble` → `cleaner` → `drafts` → `judge` → `title` → `saveResult`.
- Общий SSE-транспорт `src/shared/lib/llm/` (`chatText`, `chatWithFallback`, `ReasoningLoopDetector`) — единый клиент OpenRouter для генерации, валидации и роутов фронта.
- Универсальные сплиттеры `extractSectionBody` / `spliceSectionBody` (`src/shared/lib/prompt-sections.ts`) — ищут `<section id="01"` по тегу, а не по позиции, поэтому новый порядок секций совместим с `cleaner` без переписывания парсера секций.
- Сбор использованных промпт-файлов `configuredPromptFileNames` (`src/features/generation/lib/prompt-file-usage.ts`) — читает состав файлов напрямую из `SECTION_SOURCES` и `TITLE_FILE_NAMES`, поэтому отцепленные файлы автоматически перестают фиксироваться в прогонах.
- Офлайн-чанкеры (`src/scripts/chunking/`) продолжают читать `PRODUCT_FACTS.md`, `TOPICS.md`, `fear_markers.md`, `biomarkers.md`, `emotional_markers.md` и `anti_markers.md` напрямую с диска; словари маркеров парсятся через `buildMarkerRules` (`src/scripts/chunking/lib/markers/regex-markers.ts`) с опорой на формат буллетов `- «...»` и строку-переключатель с подстрокой `исключ`.
- Чекер валидации `compliance` загружает `GUARDRAILS` из `PromptGenerationsFiles`, поэтому красные линии §1 в `GUARDRAILS.md` сохранены в неизменной сути.

## 3. Архитектура

### Структура модулей

```
Generation & LLM Transport
├── Prompt Assembly (G1 & G6)
│   ├── BodyGeneration/config/generation.config.ts  — порядок секций 02..07 → 00 → 01 → 09, 12 статических файлов
│   ├── BodyGeneration/prompt/{assemble,base/sections}.ts — сборка без пустой 08, приоритет GUARDRAILS в roleSection
│   └── title/{config/title.config,prompt/title-assemble}.ts — 5 статических файлов (без biomarkers), приоритет в 00
├── Cleaner (G2)
│   ├── cleaner/applicator.ts   — применяет SEARCH/REPLACE, возвращает applied[] и rejected
│   ├── cleaner/guard.ts        — валидирует 100% reject, длину, уникальные числа, пустые заголовки и якорь
│   └── cleaner/index.ts        — ретраи с guard и возврат только применённых блоков
├── Multi-Gen & Judge (G3 & G5)
│   ├── Generation/config/generation.config.ts — DRAFTS_MAX_TOKENS, DRAFT_SLOTS, DRAFT_ANGLES, JUDGE_BASE_PROMPT
│   ├── Generation/steps/judge/step.ts         — строгий одноцифровой resolveWinner и контракт buildMessages
│   └── Generation/index.ts                    — явные temperature: 0, maxTokens и case: "title"
└── Shared LLM Transport & Registry
    ├── shared/lib/llm/openrouter.ts — SSE-стриминг + отказ на finish_reason === "length"
    ├── shared/lib/llm/llm.ts        — клампинг maxTokens по PROVIDER_MAX_TOKENS_CAP, чистый fallback без 2-го user
    ├── shared/lib/llm/config.ts     — PROVIDER_MAX_TOKENS_CAP (131_072 для modelrun/fp4 и pareto-inference/nvfp4)
    └── config/model-registry.ts + api/{summarize,compare}/route.ts — маршруты GLM wafer/us → pareto-inference/nvfp4
```

### Ответственность и контракты модулей

- **`buildSections` / `assemblePrompt`** (`BodyGeneration/prompt/assemble.ts`): собирает 9 XML-секций (`02..07`, `00`, `01`, `09`) из `Map<string, string>` и `GenerationInput`, возвращает `PromptSection[]` / `AssembledPrompt`; пустая секция `08` (`few_shot`) удалена.
- **`roleSection`** (`BodyGeneration/prompt/base/sections.ts` и `title/prompt/title-assemble.ts`): формирует динамическую секцию `00` и централизованно задаёт высший приоритет красных линий `GUARDRAILS` над стилистическими файлами.
- **`applyDiffBlocks`** (`cleaner/applicator.ts`): принимает `original` и `DiffBlock[]`, возвращает `ApplyResult` (`{ text, rejected, applied }`), отделяя реально применённые блоки от ненайденных.
- **`checkGuard`** (`cleaner/guard.ts`): принимает `(original, cleaned, rejected, total)`, возвращает `GuardResult` (`{ ok, reason? }`), отбраковывая 100% несовпавших непустых блоков, обрезку >30% длины, потерю >12% уникальных числовых токенов, пустые заголовки с `[ID]` и любое изменение якоря.
- **`resolveWinner` / `runJudgeStep`** (`judge/step.ts`): строго сверяет `winner` с `left.label` или `right.label` (ровно одна цифра); любое отклонение запускает повторную попытку до `RETRY_DEFAULTS.validateAttempts`.
- **`chatText`** (`shared/lib/llm/openrouter.ts`): читает SSE-поток OpenRouter и выбрасывает не-retryable `Error` при пустом `content` либо при `lastFinishReason === "length"`.
- **`chatWithFallback`** (`shared/lib/llm/llm.ts`): обходит провайдеров модели с клампингом `maxTokens` по `PROVIDER_MAX_TOKENS_CAP` и при отказе основной модели передаёт в `fallback` и `fallback2` исходный массив `messages` без модификации.

## 4. Реализация

### 4.1. Сборка промпта Body (G1) и Title (G6)

Статические секции перенесены в начало промпта, чтобы префикс запроса оставался неизменным между тремя параллельными драфтами и между разными прогонами (попадание в KV-кэш провайдеров). Пустая секция `08` (`fewShotSection`) удалена из конфига, ассемблера и генератора секций.

```ts
// src/features/generation/BodyGeneration/config/generation.config.ts
export const SECTION_ORDER = ["02", "03", "04", "05", "06", "07", "00", "01", "09"] as const;

export const SECTION_SOURCES: Record<string, string[]> = {
  "00": [],
  "01": [],
  "02": ["GUARDRAILS", "LESSONS", "humanizer", "anti_markers"],
  "03": ["VOICE", "VOICE_FINGERPRINT"],
  "04": ["PILLARS", "STYLE_TRANSLATION"],
  "05": ["STANDARD"],
  "06": ["copy-writing"],
  "07": ["biomarkers", "emotional_markers"],
  "09": [],
};
```

Отцепленные от генерации файлы (остаются на диске для офлайн-чанкеров и в `seed-prompt-files.ts`, но больше не попадают в системные промпты):
- из Body Generation (`SECTION_SOURCES`): `PRODUCT_FACTS` (уже загружен в БД как 27 `fact`-чанков), `CONTENT_LEVELS` (таксономия серий L1–L4), `TOPICS` (справочник для чанкинга `knowledge`), `fear_markers` (словарь чанкинга; страхи уже отражены в `PILLARS` и `audience`-чанках бандла);
- из Title Generation (`TITLE_STATIC_SOURCES` в `src/features/generation/title/config/title.config.ts`): `biomarkers`.

Правило приоритета ограничений удалено из статических файлов (`VOICE.md`, `GUARDRAILS.md`, `STYLE_TRANSLATION.md`, `SKILL(Title_generation).md`) и зафиксировано в базовых промптах этапов — в `roleSection` (`src/features/generation/BodyGeneration/prompt/base/sections.ts` для секции `02`) и в `roleSection` (`src/features/generation/title/prompt/title-assemble.ts` для секции `04`).

### 4.2. Cleaner (G2): исправление багов в `applicator.ts`, `guard.ts` и `index.ts`

В `applyDiffBlocks` добавлен сбор реально применённых блоков `applied: DiffBlock[]`, и `cleanPrompt` возвращает в `CleanerResult.blocks` именно `applied` вместо сырого списка распарсенных блоков — в UI и событиях `cleaned` больше не отображаются отклонённые `SEARCH`-блоки.

В `checkGuard` исправлены два логических бага:

```ts
// src/features/generation/Generation/steps/cleaner/guard.ts
function numberTokens(s: string): Set<string> {
  const out = new Set<string>();
  const re = /\d{1,3}(?:[ \t\u00A0]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
  for (const m of stripNoisyDigitSources(s).matchAll(re)) {
    const tok = m[0].replace(/[ \t\u00A0]/g, "");
    if (tok) out.add(tok);
  }
  return out;
}

export function checkGuard(original: string, cleaned: string, rejected: number, total: number): GuardResult {
  /* проверка неизменности якоря */
  if (total > 0 && rejected === total) {
    return { ok: false, reason: "ни один SEARCH-блок не совпал с текстом бандла" };
  }
  /* проверка lenDrop > CLEANER_MAX_LEN_DROP (0.3) */
  /* проверка numDrop > CLEANER_MAX_DIGIT_DROP (0.12) по уникальным numberTokens */
  /* проверка пустых заголовков блоков с [ID] */
}
```

Что изменилось в поведении `checkGuard`:
- **100% отклонённых непустых блоков:** раньше ветка `total > 0 && rejected === total && cleaned.length === original.length` возвращала `{ ok: true }`, и сломанный ответ модели принимался как успешная чистка без ретрая. Теперь возвращается `{ ok: false }`, запускается повторная попытка с текстом причины; при реальном `NO_CHANGES` (`total === 0`) продолжает работать проверка `evalHasNoise` в `cleaner/index.ts`.
- **Корректная токенизация чисел:** прежняя регулярка `/\d[\d\s.,]*\d|\d/g` склеивала независимые числа через перенос строки (`"2020\n2021"`) и пробел (`"в 2020 300"`). Новая регулярка склеивает только разряды тысяч через горизонтальные пробелы `[ \t\u00A0]`.
- **Удаление конфликта `digDrop`:** убрана дублирующая проверка доли потерь по сырому количеству цифр-символов (`digits()`), которая валила законное удаление повторяющегося блока с числами. Оставлен единый инвариант уникальных числовых токенов (`origNums` → `cleanedNums`, порог `CLEANER_MAX_DIGIT_DROP = 0.12`).

### 4.3. Мультигенерация ×3 (G3), судья (G5) и оркестратор `runGeneration`

В `src/features/generation/Generation/config/generation.config.ts` обновлены параметры драфтов и контракт судьи:
- `DRAFTS_MAX_TOKENS = 164_000` — лимит вывода для шага `drafts` с запасом под длинный reasoning.
- `DRAFT_SLOTS` — температуры снижены с `0.8 / 0.95 / 1.1` до `0.7 / 0.85 / 0.95`.
- `DRAFT_ANGLES` — переформулированы 5 углов (`facts`, `scene`, `problem-solution`, `curiosity`, `anti-myth`): убраны формула «что это значит для вас», опора «на промпт» вместо «якоря и бандла», принудительное первое лицо/диалоги в `PROOF`, навязывание шагов/вывода без опоры в якоре, запрет первого лица в `HUMAN`, кликбейтный обрыв и штамп «не X, а Y».
- `JUDGE_BASE_PROMPT` — добавлен явный JSON-контракт: поле `"winner"` должно содержать строго одну цифру (`"1"`, `"2"` или `"3"`).

В `src/features/generation/Generation/index.ts` зафиксированы детерминированные параметры вызовов и корректный кейс заголовка:

```ts
// src/features/generation/Generation/index.ts
const makeChat = (sig: AbortSignal): ChatFn =>
  deps.chat ?? ((m) => chatWithFallback(m, { case: "title", temperature: 0, signal: sig }));
const makeChatTemp = (sig: AbortSignal): NonNullable<GenerationDeps["chatTemp"]> =>
  deps.chatTemp ??
  ((m, t) => chatWithFallback(m, { case: "drafts", temperature: t, maxTokens: DRAFTS_MAX_TOKENS, signal: sig }));
const makeChatCleaner = (sig: AbortSignal): ChatFn =>
  deps.chatCleaner ??
  ((m) => chatWithFallback(m, { case: "cleaner", temperature: 0, maxTokens: CLEANER_MAX_TOKENS, signal: sig }));
const makeChatJudge = (sig: AbortSignal): ChatFn =>
  deps.chat ??
  ((m) =>
    chatWithFallback(m, {
      temperature: 0,
      signal: sig,
      maxTokens: JUDGE_MAX_TOKENS,
      responseFormat: { type: "json_object" },
    }));
```

В `src/features/generation/Generation/steps/judge/step.ts` убран жадный поиск цифр (`v.match(/\d+/g)`) и алиасы `"left"`/`"right"`:

```ts
// src/features/generation/Generation/steps/judge/step.ts
export function resolveWinner(value: string, left: { label: string }, right: { label: string }): string | null {
  const v = value.trim();
  if (v === left.label) return left.label;
  if (v === right.label) return right.label;
  return null;
}
```

В `buildMessages` обеих веток (первичный запрос и повтор после невалидной попытки) явно подставляются допустимые метки `"${input.left.label}"` или `"${input.right.label}"`.

### 4.4. Общий LLM-транспорт и маршруты GLM

В `src/shared/lib/llm/openrouter.ts` после завершения чтения SSE-потока и проверки на пустой `content` добавлена проверка обрезки по лимиту токенов:

```ts
// src/shared/lib/llm/openrouter.ts
if (lastFinishReason === "length") {
  const details = `chars=${content.length} reasoningChunks=${reasoningChunks} completionTok=${completionTokens} reasoningTok=${reasoningTokens} maxTokens=${maxTokens}`;
  console.log(`${tag} ← обрезан по max_tokens ${secs()} (${details})`);
  throw new Error(`OpenRouter: ответ обрезан по лимиту токенов (finish_reason=length; ${details})`);
}
```

Ошибка намеренно не является `RetryableError`, чтобы `withRetry` не повторял запрос на том же провайдере, а `chatWithFallback` сразу переводил вызов на следующего провайдера или fallback-модель.

В `src/shared/lib/llm/config.ts` и `src/shared/lib/llm/llm.ts` реализованы два изменения:
- **Потолки провайдеров (`PROVIDER_MAX_TOKENS_CAP`):** перед отправкой запроса конкретному провайдеру вычисляется `effectiveMaxTokens = Math.min(maxTokens, providerCap)`. Для `modelrun/fp4` и `pareto-inference/nvfp4` задан потолок `131_072`, поэтому вызовы с `DRAFTS_MAX_TOKENS = 164_000` не получают HTTP 400 на запасных провайдерах, а на `anyscale`/`sail-research`/`wafer/us` уходят полные `164_000`.
- **Чистый фолбэк сообщений:** при отказе основной модели `runModel` для `fallback` и `fallback2` получает исходный массив `messages` без дописки служебного `{ role: "user", content: "Основная модель ... не ответила..." }`. Это устраняет нарушение чередования ролей `[system, user, user]` и риск утечки текста ошибки в ответ модели.

В `src/config/model-registry.ts` (константа `GLM`), `src/app/api/summarize/route.ts` и `src/app/api/compare/route.ts` снятый провайдер `relace/fp4` заменён на `pareto-inference/nvfp4` (`order: ["wafer/us", "pareto-inference/nvfp4"]`); актуальные маршруты и цены зафиксированы в `docs/models.md`.

### 4.5. Сокращение и пересид статических промпт-файлов

Все 14 изменённых промпт-файлов точечно вычищены по принципу SRP (без агрессивного сжатия голоса) и пересижены в БД `PromptGenerationsFiles` (20 строк в БД; 6 неизменённых файлов пропущены скриптом `seed-prompt-files.ts`).

Совокупное сокращение статики в запросах:
- **Body Generation** (16 файлов → 12 активных файлов в секциях `02–07`): `242 397 → 173 872` байт (**−28.3%**, из них 19 366 байт — 4 отцепленных файла);
- **Title Generation** (6 файлов → 5 активных файлов в секции `04`): `102 039 → 76 575` байт (**−25.0%**, в том числе отцеплен `biomarkers`);
- **Все 14 правленых файлов суммарно:** `248 407 → 200 888` байт (**−19.1%**).

Изменения по отдельным файлам (исходный объём → итоговый, дельта и новая версия в `PromptGenerationsFiles`):
- `docs/Info_ForGeneration/LESSONS.md` (`v3`): **−54.4%** (`19 619 → 8 941` байт) — убраны подмена цифр кейсов до 300к, устаревшие S-схемы/форматы A–C/cooldown и планирование серий L1–L4; сохранены 7 канонических правил L1–L7.
- `docs/Info_ForGeneration/Markers/anti_markers.md` (`v3`): **−28.5%** (`6 880 → 4 922` байт) — убраны скоринг `adaptability`, Python-псевдокод, заметки `Phase 3` и чужие мини-кейсы; сохранён bullet-формат для `regex-markers.ts`.
- `docs/Info_ForGeneration/VOICE_FINGERPRINT.md` (`v3`): **−25.4%** (`31 562 → 23 550` байт) — убраны дневник правок, правила заголовков (перенесены в `SKILL(Title_generation)`), шаблонный финал METHOD/PROOF-A и `**bold**` в примерах; сохранены все 18 правил и триггеры проверки.
- `docs/Facts:Case:Best/VOICE.md` (`v5`): **−23.7%** (`42 873 → 32 725` байт) — 4 дублирующих чек-листа объединены в 1 без потерь, убраны линейные каркасы, инфобиз-штампы, квота фирменных фраз, блок приоритета и `---`/`\>`; сохранён полный словарь интонаций.
- `docs/Info_ForGeneration/Skills/SKILL.md` (`humanizer`, `v3`): **−23.0%** (`62 729 → 48 294` байт) — убраны строка-отравитель L34, YAML, интерактивный диалог, §10/§20/§21 и англицизмы; смягчено правило тире, исправлено противоречие `является`, §15 адаптирован под русские деепричастные хвосты (синхронно с `ai_tells` М12).
- `docs/Info_ForGeneration/Skills/copy-writing-principles.md` (`v2`): **−21.7%** (`4 141 → 3 244` байт) — убраны A/B/C-режим редактора, `[NEED: ...]`, английские стоп-слова и глухие запреты тире/`«не X, а Y»`.
- `docs/Info_ForGeneration/STYLE_TRANSLATION.md` (`v3`): **−15.7%** (`22 141 → 18 664` байт) — убраны дневник правок, обращения на «ты», `**bold**` в примерах и блок приоритета; табличные пары сохранены полностью ради качества голоса.
- `docs/Info_ForGeneration/Markers/emotional_markers.md` (`v2`): **−6.0%** (`3 407 → 3 204` байт) — заменена скоринг-шапка, убраны 6 мелодраматичных штампов.
- `docs/Facts:Case:Best/GUARDRAILS.md` (`v5`): **−2.5%** (`13 429 → 13 089` байт) — красные линии §1 сохранены, убран блок `## 0)` (перенесён в `roleSection`), смягчены водяные оговорки и `стопорит`.
- `docs/Facts:Case:Best/STANDARD.md` (`v4`): **+4.2%** (`2 196 → 2 289` байт) — уточнено ограничение 4 096 как тех. максимум Telegram, снят конфликт «5–7 пунктов».
- `docs/Info_ForGeneration/Markers/biomarkers.md` (`v2`): **+4.8%** (`5 099 → 5 346` байт) — скоринг-шапка заменена инструкцией для генератора без потери совместимости `regex-markers.ts`.
- `docs/Info_ForGeneration/Generation_Judge_Rules.md` (`v3`): **+5.1%** (`16 966 → 17 827` байт) — синхронизированы возраст `40–65`, бренд-термины, самодостаточное Правило 2, необязательность переходников, «вы»/запрет системного жаргона и смягчение Правила 9 для `HUMAN`.
- `docs/Facts:Case:Best/PILLARS.md` (`v4`): **+7.2%** (`8 955 → 9 604` байт) — закрытие возражения стало опциональным для `HUMAN`, убраны устаревшая шапка и «ученики».
- `docs/Info_ForGeneration/Skills/SKILL(Title_generation).md` (`v3`): **+9.3%** (`8 410 → 9 189` байт) — перенесены тезисы о заголовке как смысловом оглавлении с собственной завершённостью без оборванных глаголов.

## 5. Потоки данных

```
runGeneration(input, deps)
    ↓
G1: assembleStep(genInput)
    ├── loadFiles(PromptGenerationsFiles) → 12 активных файлов
    ├── buildSections(files, genInput)
    │     ├── статика 02..07 (в начале промпта для KV-кэша)
    │     ├── 00 roleSection (включая приоритет GUARDRAILS из 02)
    │     ├── 01 bundleSection (якорь + доноры)
    │     └── 09 outputSection (секции 08 нет)
    └── createGeneratedPost(promptDraft) → generatedPostId
    ↓
G2: cleanPrompt(generatedPostId, chatCleaner[temperature=0], evalContext, anchorContext)
    ├── extractBundleSectionBody(assembled) → splitBundleBody → (anchorPrefix, editableBundle)
    ├── parseDiffBlocks(raw) → applyDiffBlocks → { text, rejected, applied }
    ├── checkGuard(editableBundle, cleanedBundle, rejected, blocks.length)
    │     ├── rejected === total && total > 0 → ok: false → retry
    │     └── ok: true → spliceBundleSectionBody → возврат blocks: applied
    └── persistPrompts(prompt = cleaned.text) либо откат на assembled при ok: false
    ↓
G3: generateDrafts(cleanPrompt, chatTemp[case="drafts", maxTokens=164_000], pillar, seed)
    ├── 3 параллельных вызова (t = 0.7 / 0.85 / 0.95 + 3 угла из DRAFT_ANGLES)
    └── chatWithFallback
          ├── per-provider effectiveMaxTokens = min(164_000, PROVIDER_MAX_TOKENS_CAP[provider])
          ├── chatText (SSE) → finish_reason === "length" → throw → следующий провайдер / модель
          └── fallback / fallback2 получают исходные messages без второго user-сообщения
    ↓
G5: judgeDrafts(generatedPostId, drafts, chatJudge[temperature=0, json_object])
    └── runJudgeStep → resolveWinner(winner, left, right)
          ├── строгое совпадение с left.label / right.label → JudgeStepRecord
          └── любая лишняя строка → retry (до validateAttempts) → throw при исчерпании
    ↓
G6: generateTitle(titleInput, chatTitle[case="title", temperature=0])
    ├── buildTitleSections (00 с приоритетом GUARDRAILS, 04 без biomarkers)
    └── saveResult(title, body, model, fallback, status="done")
```

## 6. Граничные случаи и обработка ошибок

- **100% несовпавших `SEARCH`-блоков в `cleaner` (`total > 0 && rejected === total`):** `checkGuard` возвращает `{ ok: false, reason: "ни один SEARCH-блок не совпал с текстом бандла" }`; цикл повторяет запрос до `RETRY_DEFAULTS.validateAttempts`, при исчерпании откатывается на исходный `assembled` с `ok: false` и пустым `blocks: []`.
- **Частичное совпадение `SEARCH`-блоков в `cleaner`:** если часть блоков применилась и `checkGuard` прошёл, в `CleanerResult.blocks` и SSE-событие `cleaned` попадают только реально применённые блоки (`applied`), а не отклонённые.
- **Удаление повторяющегося блока с числами в `cleaner`:** сырое количество цифр в тексте может снизиться >12%, но если все уникальные числовые токены остались в других блоках (`origNums → cleanedNums` потеря 0%), `checkGuard` пропускает правку. При сквозном переносе строки `"2020\n2021"` токены считаются раздельно и не вызывают ложных потерь.
- **Обрезка ответа модели по лимиту токенов (`finish_reason === "length"`):** `chatText` бросает не-retryable `Error` даже при непустом `content`. `chatWithFallback` не повторяет того же провайдера через `withRetry`, а сразу переключает на следующего провайдера или fallback-модель (напр. `deepseek-1214` → `deepseek-1017` → `glm-5.3-flash`).
- **Превышение потолка `max_completion_tokens` запасного провайдера:** при `DRAFTS_MAX_TOKENS = 164_000` для `modelrun/fp4` и `pareto-inference/nvfp4` транспорт автоматически клампит `max_tokens` до `131_072`, предотвращая HTTP 400.
- **Фолбэк модели на строгих OpenAI-compatible провайдерах:** `fallback` и `fallback2` получают исходный массив `messages` (`[system, user]`), поэтому чередование ролей не нарушается.
- **Нарушение JSON-контракта судьёй:** ответы вида `"Драфт 1"`, `"1 хуже 2"`, `"left"`, `"right"` или чужая метка `"3"` при сравнении `1` и `2` отклоняются `resolveWinner` (`null`) и отправляют шаг на повторную попытку с уточнением допустимых цифр; после 3 неудачных попыток `runJudgeStep` выбрасывает ошибку.
- **Совместимость офлайн-чанкеров со словарями маркеров:** в `biomarkers.md`, `emotional_markers.md` и `anti_markers.md` сохранены bullet-формат и строка-переключатель `ИСКЛЮЧЕНЫ` в `biomarkers.md`, поэтому `buildMarkerRules` корректно компилирует правила и не включает исключённые IT-профессии.
