# JudgeJustificationPlan — суммаризация обоснований победителя `DraftJudge` и подача в `Regeneration`

> **Дата:** 02.01.2027
> **Статус:** 📋 План не реализован (решения согласованы)
> **Теги:** `#judge` `#regeneration` `#prompts` `#pipeline`

---

## 1. Цель

Сейчас текстовые обоснования судьи (`DraftJudgeStep.justification`) сохраняются в БД и отображаются в UI / `/compare`, но **дальше шага `judge` в пайплайн не идут** (на тай-брейке шага 4 прошлые `justification` тоже намеренно не передаются).

Цель доработки — без нарушения независимости `Validation`:
1. собрать обоснования **выигравших шагов победителя** (2 шага при `2,1,0`, либо 1 выигранный попарный шаг + выигранный шаг 4 при тай-брейке `1,1,1`);
2. прогнать их через **лёгкую LLM** по отдельному промпту, чтобы получить чистую выжимку **только о победителе** без упоминаний соперников (сохранив **и** конкретные замечания, **и** осмысленные общие замечания/напутствия вроде «не хватает живости»);
3. сохранить результат в новую колонку **`DraftJudge.WinnerProblemsSummury`** (фактическая модель в `prisma/schema.prisma` — `DraftJudge`, отдельная таблица не нужна);
4. подтягивать `WinnerProblemsSummury` **только в `Regeneration`** с минимальным приоритетом и чётким разделением: **саммари ничего ценного не обрезает**, а **перегенератор** правит только конкретные указанные места, используя общие замечания (например, «не хватает живости») как ориентир при правках и оценке `low`-замечаний валидации.

> **Почему НЕ передаём в `Validation`:**
> `Validation` (аналитик → 5 ×2-чекеров → синтезатор) должна оставаться независимой. Подсказка от судьи внутри чекеров вызовет эффект якоря (confirmation bias), даст ложные `agreedByBoth: true` в ×2-ансамбле и сломает сопоставимость с `validation_after`, `human_final` и калибровкой (где `DraftJudge` нет).

---

## 2. Зафиксированные решения

### 2.1. Какие `justification` собираем

Отбираем строго шаги, где победил финальный победитель:

```ts
const winnerSteps = steps.filter((s) => s.winnerLabel === winner.label);
```

- **Штатный Round-Robin (`2,1,0`):** 2 шага (`justification` двух выигранных попарных сравнений).
- **Цикл `1,1,1` + тай-брейк (шаг 4):** 2 шага (1 выигранное попарное сравнение из `1..3` + `justification` шага 4).
- **Сам текст драфта в лёгкую модель не передаём** — только `winnerLabel` и тексты `justification`, чтобы суммаризатор не выдумывал проблемы от себя.

> **Примечание на будущее (не в v1):** при `2,1,0` у победителя есть 1 проигранный попарный шаг из `1..3`, где часто содержится самая острая критика его слабого места. После замеров на реальных прогонах можно отдельно проверить, стоит ли добавлять и его.

---

### 2.2. Схема БД (`DraftJudge`, без новой таблицы)

В модели `DraftJudge` (`prisma/schema.prisma`) добавляем одну колонку:

```prisma
WinnerProblemsSummury Json? // { specific: [...], general_notes: string[] } (без поля keep)
```

Ожидаемый JSON-формат (без `keep` — сильные стороны/«что не сломать» отдельно не собираем):

```json
{
  "specific": [
    {
      "where": "финальный абзац об одной странице",
      "quote": "",
      "category": "overload",
      "issue": "Финальный абзац об одной странице перегружен; длинный абзац местами мешает чтению."
    },
    {
      "where": "связка в тексте",
      "quote": "А когда подвели к тому...",
      "category": "phrasing",
      "issue": "Фраза звучит неуклюже."
    },
    {
      "where": "формулировки по тексту",
      "quote": "Не с нуля, с опытом",
      "category": "ai_pattern",
      "issue": "Заметный AI-приём."
    }
  ],
  "general_notes": [
    "Местами не хватает живости, ритм стоит сделать легче для чтения с телефона."
  ]
}
```

- **Миграция:** ручной протокол по `docs/DB_MIGRATIONS.md` (`ALTER TABLE "DraftJudge" ADD COLUMN "WinnerProblemsSummury" JSONB;`).
- **Обратная совместимость:** для старых прогонов и при сбое суммаризации `WinnerProblemsSummury = null` — `Regeneration` просто не добавляет блок судьи.

---

### 2.3. Новый промпт (БД + `.md`-бэкап + сид)

По действующей конвенции контура генерации (`PromptGenerationsFiles`, `src/features/prompts/config/prompt-files.config.ts`):

- **Имя в БД (`PromptGenerationsFiles`):** `Judge_Winner_Summary_Prompt`
- **Локальный `.md`-файл (дубль/источник для сида):** `docs/Info_ForGeneration/generation/judge/Judge_Winner_Summary_Prompt.md`
- **Регистрация:** добавить запись в `GENERATION_ENTRIES` в `src/features/prompts/config/prompt-files.config.ts` рядом с `Judge_Base_Prompt` и `Judge_Tiebreaker_Prompt`
- **Константа:** `JUDGE_WINNER_SUMMARY_PROMPT_FILE = "Judge_Winner_Summary_Prompt"` в `src/features/generation/Generation/config/generation.config.ts`
- **Сид в БД:**
  ```bash
  npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts --only=Judge_Winner_Summary_Prompt
  ```
- **Чтение в рантайме:** строго из БД через `getGenerationFile(JUDGE_WINNER_SUMMARY_PROMPT_FILE)` (`prompt-cache`).
- **Принцип работы промпта:**
  - убрать **всё** о проигравших драфтах и любые сравнительные формулировки;
  - объединить дубли из двух `justification` победителя;
  - **не обрезать полезные напутствия и общие замечания о победителе** (маложивость, сухость, тяжеловатый ритм, длина абзацев для телефона) — класть их в `general_notes`;
  - все конкретные фрагменты, цитаты, фразы, перегруженные абзацы и AI-приёмы класть в `specific` (с дословной цитатой в `quote`, если она есть);
  - ничего не выдумывать от себя; выкидывать только чистую воду («по совокупности правил победил...») и сравнения с соперниками.
  - поле `keep` **не** создаём.

---

### 2.4. Лёгкая модель и устойчивость к сбоям

- Добавить отдельный кейс `judge_summary` в `src/config/model-profiles.ts`:
  - **`base`:** `[DS_1017, MISTRAL_NANO, DS_1214]` (`deepseek/deepseek-v4.1-flash-1017` → `mistralai/mistral-5-nano` → `deepseek/deepseek-v4.1-flash-1214`), `temperature: 0`, `responseFormat: { type: "json_object" }`, небольшой `maxTokens` (`2000–4000`);
  - **`gemini`:** `GEMINI_CHAIN`;
  - **`claudehub`:** лёгкая цепочка (например, `[DS_FLASH_1017, QWEN_MAX, ASTRA]`).
- **Поведение при ошибке суммаризации:** `fatal: false` — шаг `judge` и пайплайн **не падают**. Пишем warning / `stepErrors`, `DraftJudge.WinnerProblemsSummury` остаётся `null`.
- **Учёт стоимости:** расход входит в стоимость шага `judge` (отдельным под-слотом в `PipelineRun.costs.judge.slots`, если нужно видеть цену суммаризатора отдельно).

---

### 2.5. Разделение ролей и разрешение конфликта с `Validation`

Ключевой принцип: **суммаризатор сохраняет всё полезное, а фильтрует и применяет именно перегенератор.**

#### Иерархия приоритетов (сверху вниз)
1. **`GUARDRAILS` + проверенные факты** (бандл / якорь / `Number-Lock`) — абсолютный приоритет.
2. **Замечания `Validation` (`F1..Fn`)** (`groundedness` → `compliance` → `structure` → `ai_tells` → `voice_tone`) — **обязательные задачи**. При любом расхождении с судьёй побеждает `Validation`.
3. **`WinnerProblemsSummury` (`J1..Jn` + `general_notes`)** — **минимальный приоритет**, но перегенератор обязан к нему прислушаться.

#### Как перегенератор обязан работать с двумя частями `WinnerProblemsSummury`
1. **Конкретные пункты (`specific`, `J1..Jn`):**
   - только **по этим конкретным местам** (и по `F1..Fn`) перегенератор **имеет право делать правки**;
   - если `J*` совпадает с `low`-замечанием валидации (`agreedByBoth: false`) — считать это подтверждением от второго независимого агента (скорее править, а не оставлять `kept_low`);
   - если `J*` указывает на конкретную проблему, которую валидация пропустила (перегруз абзаца, неуклюжая фраза, AI-приём, сухой фрагмент) — аккуратно поправить по принципу §2 `Regeneration_Prompt.md` (упростить, разбить, вырезать и сшить стык), не искажая факты/цифры и не внося новые AI-штампы.
2. **Общие замечания и напутствия (`general_notes`, например «не хватает живости», «суховато», «тяжеловат ритм»):**
   - **не** повод устраивать ревизию всего поста с нуля;
   - **но** должно **влиять на решения** перегенератора:
     - при выборе формулировок на правках по `F1..Fn` и `J1..Jn` (выбирать более живой, простой, короткий и естественный вариант для чтения с телефона, ориентируясь на `BEST`-эталоны без копирования фактов);
     - при оценке одиночных `low`-замечаний валидации (если `low` указывает в ту же сторону — на сухость, маложивость, казёнщину, перегруз — скорее править, чем оставлять `kept_low`);
     - при сшивке соседних фраз и абзацев после вырезок и правок.

#### Жёсткие запреты (чтобы не конфликтовать с `Validation` и фактами)
- **Не искать новые проблемы самому** по всему тексту вне `F1..Fn` и `J1..Jn`.
- **Не менять, не удалять и не придумывать факты, цифры, имена и даты** по `WinnerProblemsSummury` (судья работал без бандла).
- **Не ослаблять и не отменять** ни одну обязательную правку по `F1..Fn`.
- **Не менять** `selectRegenerationMode` (`surgical`/`deep`), `requiresEdit`, `Number-Lock` и `Quote-Survival Guard` из-за `WinnerProblemsSummury`.
- **Не запускать перегенерацию при 0 замечаний валидации:** если `Validation.issues.length === 0`, шаг по-прежнему завершается со `status: "skipped"` (текст и так чистый).

#### Контракт `<fixes>` в v1
- `J1..Jn` не включаются в `expectedIssues` в `parse.ts` — жёсткий retry остаётся только для `high`-замечаний валидации `F1..Fn`.
- В `buildRegenerationMessages` блок `WinnerProblemsSummury` вставляется **после** `## Замечания валидации` (только если `specific` или `general_notes` не пусты).

---

## 3. Поток данных и список файлов для реализации

```text
judgeDrafts (src/features/generation/Generation/steps/judge/index.ts)
  ├── steps: JudgeStepRecord[] (шаги 1..3 + условный шаг 4)
  ├── отбор: steps.filter(s => s.winnerLabel === winner.label)
  ├── summarizeWinnerProblems (новый steps/judge/winner-summary.ts)
  │     ├── промпт: Judge_Winner_Summary_Prompt (из PromptGenerationsFiles)
  │     ├── модель: case "judge_summary" (base: DS_1017 → MISTRAL_NANO → DS_1214)
  │     └── выход: { specific: [...], general_notes: [...] } | null (non-fatal)
  └── запись в БД: DraftJudge.WinnerProblemsSummury

runPipeline (src/features/pipeline/index.ts)
  ├── Validation — БЕЗ ИЗМЕНЕНИЙ (WinnerProblemsSummury сюда не передаётся)
  └── Regeneration (запускается только если Validation.issues.length > 0)
        ├── подтягивает DraftJudge.WinnerProblemsSummury (если null — блок опускается)
        └── buildRegenerationMessages добавляет секции specific (J1..Jn) + general_notes
```

### Файлы, которые понадобятся при реализации
1. `prisma/schema.prisma` + ручная миграция (`DraftJudge.WinnerProblemsSummury Json?`).
2. `docs/Info_ForGeneration/generation/judge/Judge_Winner_Summary_Prompt.md`.
3. `src/features/prompts/config/prompt-files.config.ts` — регистрация `Judge_Winner_Summary_Prompt`.
4. `src/config/model-profiles.ts` — кейс `judge_summary` (`base: [DS_1017, MISTRAL_NANO, DS_1214]`).
5. `src/features/generation/Generation/config/generation.config.ts` — `JUDGE_WINNER_SUMMARY_PROMPT_FILE` и лимит токенов/таймаут.
6. `src/features/generation/Generation/steps/judge/winner-summary.ts` — сбор выигрышных шагов, вызов лёгкой модели, валидация JSON.
7. `src/features/generation/Generation/steps/judge/draft-judge.ts` и `index.ts` — запись `WinnerProblemsSummury` (`fatal: false`).
8. `src/features/regeneration/types/regeneration.types.ts` — тип `WinnerProblemsSummary` и поле `winnerProblemsSummary?: WinnerProblemsSummary | null`.
9. `src/features/regeneration/lib/loaders.ts` + `src/features/pipeline/index.ts` — чтение из `DraftJudge` и проброс в `runRegeneration`.
10. `src/features/regeneration/steps/input.ts` и `prompt.ts` — нумерация `J1..Jn` и вывод секций `specific` + `general_notes`.
11. `docs/Info_ForGeneration/generation/regeneration/Regeneration_Prompt.md` — правила работы с `J1..Jn` и `general_notes` (+ пересид `Regeneration_Prompt`).
12. *(Опционально)* `src/features/pipeline-run/server/run-from-db.ts` и `JudgeBlock.tsx` — отображение `WinnerProblemsSummury` в UI / `/compare`.

---

## 4. Проверки после реализации

1. **Unit-тесты `judge/winner-summary`:**
   - при `2,1,0` в модель уходят ровно 2 выигранных шага;
   - при `1,1,1` + шаг 4 уходят 1 выигранный попарный шаг + шаг 4;
   - невалидный JSON или ошибка LLM → `null`, `judge` не падает;
   - пустой вывод (`specific: []`, `general_notes: []`) корректно обрабатывается.
2. **Unit-тесты `regeneration`:**
   - при `null` промпт совпадает с текущим (нет регрессий);
   - при наличии `specific` / `general_notes` блок вставляется после замечаний валидации;
   - `WinnerProblemsSummury` не меняет `mode`, `Number-Lock`, `requiresEdit`, `Quote-Survival Guard`;
   - при `Validation.issues.length === 0` перегенерация остаётся `skipped`.
3. **Живой контроль (3–5 прогонов в `/compare`):**
   - нет упоминаний проигравших драфтов;
   - перегенератор учитывает `general_notes` (маложивость, ритм) и `J1..Jn`, но не ломает `F1..Fn` и факты.
