---

**Дата:** 06.12.2026
**Теги:** #features #generation #fsd #refactoring

---

## 1. Зачем

После внедрения `GenerationImprove` (G1→G7: assemble → cleaner → multi ×3 → judge → title → persist) вскрылись три класса проблем, которые не ломали пайплайн, но портили данные и надёжность:

1. **Атрибуция модели врала.** `chatWithFallback` знает, кто ответил (основная или fallback), но по цепочке `Draft` → G7 эта информация терялась: в `GeneratedPost.model` всегда писалась основная модель и `fallback: false`. Аналитика «какая модель даёт лучший текст» и будущее самообучение (выбор слота по статистике побед) строились бы на лжи.
2. **Fallback был слепым и одноразовым.** Основная модель имела 3 ретрая, запасная — одну попытку и без контекста ошибки. Смысл fallback (спасти прогон) реализован хуже, чем мог бы. Паттерн дублировался в трёх местах проекта.
3. **Тихая деградация в мусор.** Title при 3 неудачах возвращал первую строку тела как «заголовок» (без проверки ≤60), а судья молча получал то секцию 2 файла правил, то весь файл (если регэксп не находил секцию) — поведение незаметно плыло.

Рефакторинг делает данные честными, fallback — устойчивым и осмысленным, а поведение — детерминированным. Ничего не убираем из фичи, только чиним.

## 2. Где/что уже было

- `Generation/` — оркестратор G1→G7 и шаги (`assemble`, `cleaner`, `multi`, `judge`, `title`).
- `BodyGeneration/lib/llm.ts` — `chatWithFallback` (primary→fallback), переиспользуется всеми шагами.
- Три копии fallback-обёртки: `BodyGeneration/lib/llm.ts`, `retrieval/eval/llm.ts`, `scripts/chunking/lib/llm/with-fallback.ts`.
- `title/lib/title.ts` — `generateTitle` с аварийным `fallbackFromBody`.
- `judge/index.ts` — `loadRules` с парсингом секции «## 2.».
- `withRetry` (`src/shared/lib/net/with-retry.ts`), `prisma` singleton, `PromptGenerationsFiles`.

Рефакторинг **не пишет новую подсистему**, а правит существующие модули по месту.

## 3. Архитектура

### 3.1. Границы правок (по блокам)

| Блок | Файлы | Суть |
|---|---|---|
| 1. Честные модели | `Generation/types/generation-flow.types.ts`, `steps/multi/index.ts`, `Generation/index.ts` | `Draft` + `model`/`fallback`; G7 пишет реальные значения |
| 2. Fallback | `BodyGeneration/lib/llm.ts`, `retrieval/eval/llm.ts`, `chunking/lib/llm/with-fallback.ts` | Контекст ошибок + `withRetry` на fallback (3 копии) |
| 3. Title | `title/lib/title.ts`, `title/__tests__/title.test.ts` | Убрать `fallbackFromBody` → честный `throw` |
| 4. loadRules | `judge/index.ts`, `config/generation.config.ts` | Файл правил целиком, без парсинга |
| 5. Мелочи | `judge/step.ts`, `lib/persist-prompts.ts`, `Generation/index.ts` | Комментарии, мёртвое поле, лог в `catch` |

### 3.2. Контракт `Draft` (единый источник правды)

`Draft` живёт в `Generation/types/generation-flow.types.ts`, `multi/types.ts` его реэкспортирует. Добавлены два поля:

```ts
export interface Draft {
  label: "1" | "2" | "3";
  text: string;
  temperature: number;
  instruction: string;
  angleId: string;      // id угла из пула DRAFT_ANGLES (добавлено позже)
  pillars: string[];    // 2 пиллара угла (добавлено позже)
  model: string;        // модель, которая реально сгенерировала драфт
  fallback: boolean;    // был ли это fallback
}
```

### 3.3. Надёжность fallback (единый паттерн для трёх реализаций)

```
primary → withRetry(3) ──ok──▶ { model: primary, fallback: false }
                 └─err──▶ fallback(messages + контекст ошибки) через withRetry(3)
```

Ключевые правила: входной `messages` не мутируем (делаем копию), текст ошибки обрезаем до 300 символов, fallback получает тот же `backoff`, что и primary.

## 4. Реализация

### 4.1. Блок 1 — честные model/fallback

`multi/index.ts` пишет модель из ответа `chatTemp`, G7 — из победителя:

```ts
// steps/multi/index.ts (фрагмент)
drafts.push({ label: slot.label, text: llm.text.trim(), temperature: slot.temperature,
              instruction: slot.instruction, model: llm.model, fallback: llm.fallback });
```

```ts
// Generation/index.ts (G7, фрагмент)
await saveResult(flow.generatedPostId, {
  title, body: flow.winner.text,
  model: flow.winner.model, fallback: flow.winner.fallback, status: "done",
});
```

Миграция БД не нужна — колонки `model`/`fallback` уже есть.

### 4.2. Блок 2 — fallback с контекстом и ретраями

```ts
// BodyGeneration/lib/llm.ts (фрагмент)
} catch (err) {
  const reason = (err as Error).message.slice(0, 300);
  console.error(`[generation] основная модель ${model} недоступна: ${reason}`);
  const fallbackMessages: ChatMessage[] = [
    ...messages,
    { role: "user", content: `Основная модель ${model} не ответила после 3 попыток: ${reason}. Выполни задачу.` },
  ];
  const r = await withRetry(() => f(fallbackMessages), { attempts: 3, backoffMs: 1500 });
  return { text: r.text, model: fallbackModel, fallback: true };
}
```

Те же правки в `evalChatJSONWithFallback` (JSON-режим — обычный user-message контракт не ломает) и `chatJSONWithFallback`. Сигнатуры функций не меняются — вызывающий код не трогаем.

### 4.3. Блок 3 — title без аварийного фоллбэка

```ts
// title/lib/title.ts (фрагмент)
for (let attempt = 1; attempt <= TITLE_MAX_ATTEMPTS; attempt += 1) {
  const llm = await chat(buildMessages(input, lastError));
  lastError = validateTitle(llm.text);
  if (!lastError) return { title: llm.text.trim() };
}
throw new Error(`title: не удалось получить валидный заголовок за ${TITLE_MAX_ATTEMPTS} попыток`);
```

Тест «3 неудачи → fallback-строка» стал «3 неудачи → throw».

### 4.4. Блок 4 — судья получает файл правил целиком

```ts
// judge/index.ts (loadRules, фрагмент)
const row = await prisma.promptGenerationsFiles.findUnique({
  where: { name: JUDGE_RULES_FILE }, select: { text: true, fileVersion: true },
});
if (!row) throw new Error(`Промпт-файл ${JUDGE_RULES_FILE} не найден в БД`);
return { rules: row.text, version: row.fileVersion };
```

Базовый промпт судьи (`JUDGE_BASE_PROMPT` в `config/`) — это описание задачи и формат ответа (winner+justification). Контекст компании/автора/аудитории приходит из секции 1 файла правил (теперь передаётся).

### 4.5. Блок 5 — мелочи

- `judge/step.ts`: комментарий про «детерминированный порядок» заменён на «порядок случайный (шафл в index.ts)».
- `persist-prompts.ts`: убрано неиспользуемое поле `promptDraft` из сигнатуры patch (+ синхронизирован `GenerationDeps`).
- `Generation/index.ts`: в `catch` добавлен `console.error` при сбое записи `status=failed`.

### 4.6. Бонус — параллельная мультигенерация

`generateDrafts` переведён с последовательного `for...of` на `Promise.all` — три запроса уходят одновременно, латентность G3 падает примерно втрое. Порядок драфтов (label 1/2/3) сохраняется.

```ts
// steps/multi/index.ts (фрагмент)
const angles = pickAngles(pillar, seed, DRAFT_SLOTS.length); // 3 угла по пиллару + seed
return Promise.all(DRAFT_SLOTS.map(async (slot, i) => {
  const angle = angles[i];
  const llm = await withRetry(() => chatTemp(messages(cleanPrompt, angle.instruction), slot.temperature),
                                { attempts: 3, backoffMs: 1500 });
  return { label: slot.label, text: llm.text.trim(), temperature: slot.temperature,
           instruction: angle.instruction, angleId: angle.id, pillars: [...angle.pillars],
           model: llm.model, fallback: llm.fallback } satisfies Draft;
}));
```

## 5. UI

Не применимо — фича серверная (конвейер генерации), UI нет.

## 6. Поток данных

```
G1 assemble → promptDraft (assembled) → createGeneratedPost(status=assembled)
G2 cleaner  читает promptDraft из БД → prompt (cleaned)
G3 multi ×3 (ПАРАЛЛЕЛЬНО) → 3 Draft {label,text,t,instruction,model,fallback} (drafted)
G4/G5 judge → DraftJudge(3 draft) → step1(случайная пара) → step2(winner vs оставшийся) → winnerLabel (judged)
G6 title(body=winner.text) → ≤60 или throw (titled)
G7 save(model=winner.model, fallback=winner.fallback, status=done)
```

## 7. Почему так, а не иначе

1. **Честная атрибуция модели не ломает контракты** — `RunGenerationOutput` уже содержал `model`/`fallback`, поменялся только источник значений (победитель вместо константы).
2. **Fallback с контекстом и ретраями** — запасная модель должна быть не слабее основной; слепой одноразовый fallback спасает хуже.
3. **Title падает честно** — тихая деградация в мусорные заголовки хуже видимого `failed`-прогона, который можно разобрать.
4. **Судья видит файл как есть** — промпт детерминирован содержимым БД; смена формата файла больше не меняет поведение незаметно.
5. **DI сохранён** — все шаги по-прежнему подменяемы в тестах; правки не трогают `deps`-контракты.
