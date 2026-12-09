---

**Дата:** 06.12.2026
**Теги:** #features #generation #fsd

---

> **Архив.** Дельта влита в канон `docs/System/Generation/feature/GenerationFeature.md`; отдельные цифры там исправлены по коду (cleaner maxTokens 45000, не 15000; §8.2 историчен). Читать канон.


## 1. Зачем

После прогона 11 якорей (аудит `System/Generation/runs/audit/audit.md`) обнаружились две системные проблемы, не связанные с retrieval:

1. **Судья всегда выбирал драфт 3 (t=1.1).** Причина не в температуре, а в дизайне: слот 3 имел мандат «начни с живого эпизода» — прямую оптимизацию под Правила 1/8 судьи. Слоты 1/2 такого мандата не имели → это самосбывающийся рубрикатор. Плюс судья **видел** `temperature` и `instruction` каждого драфта (утечка метаданных) — ещё сильнее тянуло к «сценовому» слоту.
2. **Cleaner резал ~0.25% вместо допустимых 30%.** Корень — конфликт формата: системный промпт требовал вернуть «весь очищенный промпт», а код (`parseDiffBlocks`) умеет парсить **только** SEARCH/REPLACE блоки (Aider). Когда модель слушала системный промпт, правки молча терялись (`[]` блоков → `ok:true` без изменений).

Цель — снять «запертость» системы: дать генерации **разные равнозначные углы** (а не «лучше/хуже»), ротировать их по seed, сделать судью **слепым**, а cleaner — согласовать формат и сделать проактивнее. Это материал для дальнейшего обучения отбора.

## 2. Что уже было

- `BodyGeneration` — сборка промпта (`buildSections`/`assemblePrompt`), `chatWithFallback`, `withRetry`.
- `Generation` (G1–G7) — оркестратор, cleaner (diff-агент), multi ×3, judge (2 парных шага).
- `PromptGenerationsFiles` (БД) — тексты правил/микропромптов; seed-скрипт `BodyGeneration/scripts/seed-prompt-files.ts` (upsert по `name`).
- Пиллар/формат уже в assembled-промпте (`BodyGeneration/prompt/base/sections.ts`: `Пиллар: ...`, `Формат: ...`); `retrieveBundle` собирается по пиллару (`pick-anchor.ts`). Тип поста в слотах дублировать не нужно.

## 3. Архитектура (что изменилось)

### 3.1 G3 multi — пул углов (по пиллару) + ротация по seed

`config/generation.config.ts`:

```ts
// Слоты = только температура + метка (инструкция приходит из пула углов).
export const DRAFT_SLOTS = [
  { label: "1", temperature: 0.8 },
  { label: "2", temperature: 0.95 },
  { label: "3", temperature: 1.1 },
] as const;

// Пул равнозначных углов. Каждый угол помечен 2 пилларами (сбалансировано: ровно 3 угла на пиллар).
export const DRAFT_ANGLES = [
  { id: "facts",            pillars: ["PROOF", "METHOD"], instruction: "Опирайся только на факты и детали из промпта… «что это значит для вас»." },
  { id: "conversational",   pillars: ["TRUST", "HUMAN"],  instruction: "Разговорно и по делу, как будто рассказываешь другу… без пафоса." },
  { id: "scene",            pillars: ["HUMAN", "PROOF"],  instruction: "Нестандартный заход от первого лица: начни с живого эпизода… без шаблонных вступлений." },
  { id: "problem-solution", pillars: ["METHOD", "TRUST"], instruction: "От проблемы к решению: боль читателя → простые шаги → вывод." },
  { id: "curiosity",        pillars: ["PROOF", "HUMAN"],  instruction: "Зацепи любопытство неожиданным фактом (не от первого лица) → ясный вывод." },
  { id: "anti-myth",        pillars: ["TRUST", "METHOD"], instruction: "Сломай привычное заблуждение + обязательно дай нюанс/ограничение." },
] as const;
```

`steps/multi/index.ts`:

- `seededRandom(seed)` — детерминированный mulberry32 из строки (стабильно для одного run, различается между run).
- `pickAngles(pillar, seed, 3)` — сначала фильтр пула по пиллару run (восприимчивость к типу поста), затем шафл по seed; берёт 3 **разных** угла (без повторов).
- `generateDrafts(cleanPrompt, chatTemp, pillar, seed)` — раскладывает 3 угла по слотам 1/2/3 (t=0.8/0.95/1.1), 3 параллельных вызова (`Promise.all`), `withRetry` внутри.
- `buildDraftLegend()` — легенда «пиллар → 3 угла» для шапки Drafts/Judge.
- Пиллар и seed прокидываются из оркестратора: `doDrafts(flow.cleanPrompt, chatTempTracked, input.pillar, flow.generatedPostId)`.

Эффект: углы «потакают» пиллару (retrieve → prompt → angles — одна ось), но внутри дают разные заходы; ни один слот не «заточен» под судью, отбор прозрачен (видно, какой угол выиграл) — база для обучения.

### 3.2 G5 judge — слепое сравнение

`steps/judge/step.ts`: `draftBlock` теперь `<draft label="N">\ntext\n</draft>` — **без** `temperature`/`instruction`. Судья сравнивает только тексты по 10 правилам. Метаданные (t/угол) остаются в БД (`DraftJudge.drafts` как JSON) для аудита.

### 3.3 G2 cleaner — согласованный формат + проактивнее + больше вывод

- `Generation_Cleaner_Prompt.md` переписан: вывод **только SEARCH/REPLACE блоки** (Aider) или `NO_CHANGES` (совпадает с `parseDiffBlocks`); «чисти смело» — дубли, вода, AI-мусор, обёртки; защита фактов/цифр/секции 01 сохранена.
- `Generation/index.ts`: `chatCleaner` с `maxTokens: 15000` (было 7000) — под большие диффы.
- Guard (`CLEANER_MAX_LEN_DROP=0.3`, `CLEANER_MAX_DIGIT_DROP=0.12`) **не менялся** — cleaner теперь режет больше за счёт согласованного формата, guard остаётся страховкой.

### 3.4 Правила судьи — эмодзи (Правило 7)

`Generation_Judge_Rules.md`, Правило 7: эмодзи разведены по роли — «маркер смысла/шага = плюс»; «эмодзи как второй CTA/давление в финале = считать вторым CTA (Правило 6)». Судья не штрафует эмодзи сам по себе.

## 4. БД (версии промпт-файлов)

Обновлённые файлы подняты до `fileVersion = "2"` (upsert seed + точечный апдейт версии):

- `Generation_Cleaner_Prompt` v1 → **v2** (SEARCH/REPLACE + «чисти смело»).
- `Generation_Judge_Rules` v1 → **v2** (Правило 7, эмодзи).

## 5. Затронутые файлы

| Файл | Изменение |
|---|---|
| `src/features/generation/Generation/config/generation.config.ts` | `DRAFT_SLOTS` (только t), `DRAFT_ANGLES` (6 углов с пилларами) |
| `src/features/generation/Generation/steps/multi/index.ts` | `seededRandom` + `pickAngles(pillar, seed)` + `buildDraftLegend` + seed-ротация |
| `src/features/generation/Generation/steps/multi/types.ts` | `GenerateDraftsFn` + `pillar`/`seed` |
| `src/features/generation/Generation/types/generation-flow.types.ts` | `generateDrafts?` + `pillar`/`seed` |
| `src/features/generation/Generation/index.ts` | `chatCleaner` maxTokens 15000; `doDrafts(cleanPrompt, chatTemp, pillar, generatedPostId)` в G3 |
| `src/features/generation/Generation/steps/judge/step.ts` | `draftBlock` без t/instruction (слепой) |
| `docs/Info_ForGeneration/Generation_Cleaner_Prompt.md` | формат SEARCH/REPLACE + проактивнее → БД v2 |
| `docs/Info_ForGeneration/Generation_Judge_Rules.md` | Правило 7 (эмодзи) → БД v2 |

## 6. Проверка

- `npm run typecheck` — чисто.
- `npm run lint` (eslint Generation) — чисто.
- `npm run test:generation` — 30/30 pass (cleaner diff/guard/retry, assemble, title и т.д.).

## 7. Почему так, а не иначе

1. **Ротация углов по seed, а не фикс. инструкции** — снимает самосбывание «слот 3 = сцена = победитель»; разные инструкции попадаются чаще (research: persona/angle-diversification даёт диверсити и качество, снимает persona collapse).
2. **Слепой судья** — убирает утечку метаданных (t/угол) и position/verbosity-предвзятость в зачатке; сравнение по тексту и правилам.
3. **Cleaner: сначала формат, потом агрессивность** — поднимать guard/maxTokens без согласования формата бесполезно (правки терялись). Согласовали формат → cleaner режет больше; guard — страховка.
4. **Температуры 0.8/0.95/1.1 (шаг 0.15)** — меньше дисперсия, меньше «протокольный» низ и логических сбоев на 1.1.
5. **Ничего не «заперто»** — пул углов расширяемый; отбор прозрачен (всё в БД) → материал для обучения на следующих этапах.

---

## 8. Ротация углов по seed (полная механика)

Три независимых драфта (G3) получают **3 разных угла** из пула `DRAFT_ANGLES`, разложенных по слотам-температурам (0.8 / 0.95 / 1.1). Выбор углов — **детерминированный псевдослучай** из строки seed (`generatedPostId`), а не «рандом».

По шагам (`steps/multi/index.ts`):

1. **`seededRandom(seed)`** — хеширует строку seed (mulberry32) и возвращает функцию `rand()`, дающую числа 0..1. Одна и та же строка → всегда одна и та же последовательность (воспроизводимость для аудита).
2. **`pickAngles(seed, 3)`** — копирует пул углов и делает **шафл Фишера–Йетса** на `rand()`: с конца, `j = floor(rand()*(i+1))`, обмен местами. Берёт первые 3 — это 3 **разных** угла (без повторов).
3. **Раскладка** — `angles[0]`→слот1(t=0.8), `angles[1]`→слот2(t=0.95), `angles[2]`→слот3(t=1.1).

Свойства:
- Один `generatedPostId` → всегда тот же набор и порядок углов (воспроизводимо).
- Другой id → другой набор. За N прогонов (N разных id) углы **комбинируются по-разному** — это «свобода + материал для обучения».
- **Угол × температура = разные результаты**: один и тот же `scene` при t=0.8 сдержаннее, при t=1.1 живее. Система даёт не «3 варианта одного», а 3 **разные пары (угол, температура)** — богаче для отбора.

### 8.1. Выбор угла по типу поста (пиллару) — КРИТИЧНО

> **Это ключевая часть системы.** Retrieval собирается по пиллару, промпт (секция 00) уже содержит пиллар и формат — и углы G3 **обязаны** быть восприимчивы к тому же пиллару. Иначе генерация «не знает», под какой тип поста пишет, и углы бьют вслепую. Выбор угла по пиллару — не украшение, а согласование генерации с типом поста (одна ось: retrieve → prompt → angles).

Каждый угол помечен **2 пилларами** (6 углов × 2 = 12 покрытий → ровно по 3 угла на каждый из 4 пилларов):

| Угол | Пиллары | Ось |
|---|---|---|
| facts | PROOF / METHOD | источник (только факты) |
| scene | HUMAN / PROOF | заход (личный эпизод) |
| conversational | TRUST / HUMAN | тон (разговорный) |
| problem-solution | METHOD / TRUST | структура (боль→шаги→вывод) |
| curiosity | PROOF / HUMAN | заход (удивительный факт) |
| anti-myth | TRUST / METHOD | сломать заблуждение + нюанс |

Алгоритм (`pickAngles`): для пиллара run берём **3 угла, которые его содержат** (пересечения с другими пилларами дают охват), затем раскладываем по температурам. Точные наборы (по 3 угла на пиллар):

| Пиллар run | Углы (3) |
|---|---|
| **PROOF** | facts, scene, curiosity |
| **METHOD** | facts, problem-solution, anti-myth |
| **TRUST** | conversational, problem-solution, anti-myth |
| **HUMAN** | scene, conversational, curiosity |

Эффект: система **восприимчива к типу поста** — углы «потакают» пиллару, но внутри дают разные заходы. Математика сбалансирована (по 3 угла на пиллар), пул 6 (расширяемый). Seed-ротация сохраняется внутри набора (порядок/分配 по температурам).

_Статус: **реализовано** (6 углов, выбор по пиллару + seed-ротация; `multi/index.ts`, `config`, типы, оркестратор). Пиллар прокинут в `generateDrafts(cleanPrompt, chatTemp, pillar, seed)`._

### 8.2. Результат прогона-замера (generation-path-3, 3 якоря)

Слепой судья + ротация сломали «слот 3 всегда выигрывает»: победители **2, 1, 3** (по разу каждый слот), температуры 0.8/0.95/1.1 — по разу.

| Якорь | Пиллар | Углы 1/2/3 | Победитель | t | Угол-победитель |
|---|---|---|---|---|---|
| CASE_0042 | PROOF | problem-solution / curiosity / facts | 2 | 0.95 | curiosity |
| CASE_0053 | PROOF | scene / problem-solution / curiosity | 1 | 0.8 | scene |
| KNOW-0006 | HUMAN/TRUST/METHOD | curiosity / problem-solution / conversational | 3 | 1.1 | conversational |

Выводы: `problem-solution` 0/3 (судья штрафует за постановочные зачины и «не X, а Y»); `scene`/`conversational`/`curiosity` — по победе. Eval composite 2.25–2.5 (retrieval не менялся). Углы раскрывают с разных сторон — цель достигнута.

### 8.3. Точечные правки углов по результатам прогона (мягко, выборка мала)

- **`problem-solution`** — добавлен мягкий запрет на постановочный зачин/риторические обрывы («начни спокойно, сразу по делу»). Причина: 0/3, судья ловил AI-паттерны (Правило 2). Угол не выкинут (даёт пользу/структуру), только снят триггер шаблона.
- **`facts`** — усилен живостью: «подкрепляй одной конкретной деталью или сценой, а не перечнем» (был суховат).
- **`scene` ↔ `curiosity`** — разведены: scene = от первого лица; curiosity = неожиданный факт, не от первого лица.
- **Выбор по пиллару** — `problem-solution` (METHOD/TRUST) больше не выпадает на PROOF-поток, где проигрывал.

_Оговорка: 3 якоря — малая выборка; правки сделаны мягко, без перегиба. Дальше — по win-rate «пиллар × угол» из БД (`DraftJudge.drafts` + `winnerLabel`) после 2–3 прогонов._

---

## 9. Надёжный парсинг вердикта судьи (JSON-режим)

Судья (G5) иногда падал с «не удалось получить валидный вердикт»: модель добавляла markdown-фенсы, прозу со скобками или пример формата, а жадная регулярка `/{[\s\S]*}/` захватывала лишнее → `JSON.parse` падал. Плюс вывод мог обрезаться по `max_tokens`.

Что сделано (`steps/judge/step.ts`, `Generation/index.ts`, `BodyGeneration/lib/*`):

- **JSON-режим OpenRouter**: `response_format: { type: "json_object" }` для судьи, проброшен через `chatText`/`chatWithFallback` (`ChatTextOptions.responseFormat` / `ChatDeps.responseFormat`).
- **Сбалансированный парсер** `extractJsonObject(raw)` вместо жадной регулярки: снимает фенсы, ищет первый `{` и считает скобки с учётом строк/экранирования — берёт ровно один объект (не «съедает» второй объект или прозу).
- **Нормализация winner** `resolveWinner(value, left, right)`: точная метка, `left`/`right`, либо цифра внутри строки («Драфт 1», «draft 2», «вариант 3»).
- **`JUDGE_MAX_TOKENS = 12000`** (`config/generation.config.ts`) — с запасом, чтобы JSON не обрезался на середине строки.
- **Лог сырого ответа** при невалидном вердикте (`console.warn` с `llm.text.slice(0, 500)`) — для диагностики.

Файлы: `BodyGeneration/lib/{chat-types,llm,openrouter}.ts`, `Generation/config/generation.config.ts`, `Generation/index.ts`, `Generation/steps/judge/step.ts`.
