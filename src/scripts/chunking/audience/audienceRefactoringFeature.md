---

**Дата:** 02.12.2026
**Теги:** #features #audience #chunking

---

## 1. Зачем

Audience нарезался по схеме «1 фраза = 1 чанк» (338 шт) — слишком мелко: retrieval v6 получал осколки вместо цельных мыслей, а `fearType` был заполнен лишь у части (30/338). Нужно было пере-нарезать по-новому (**1 чанк ≈ 3 фразы одной секции**), полностью удалив старые чанки (файлы + строки БД), и заново прогнать `llm:validate` уже на `emotion` + `fearType`. После этого v6 читает audience в новом виде, а spices `selectAudience` матчит по полному `fearType`.

## 2. Где/что уже было

Инфраструктура была готова — задача была не писать новое, а переиспользовать существующее:

- `parsePhrases` (1 фраза = 1 `RawPhrase`, emotion из секции) — **без изменений**.
- `writeChunkTree` (`lib/fs/fs.ts`) перед записью делает `rmSync(dir, recursive)` — старые файлы (`AUD-0339+`) зачищаются сами, отдельный шаг удаления файлов не нужен.
- `load.ts` — upsert по id; `llm-validating/{run,validate,store}` — прогон и валидация ответа.
- Схема БД: поля `emotion`/`fearType` уже есть — миграция не нужна.

```ts
// src/scripts/chunking/lib/fs/fs.ts
export function writeChunkTree<T>(type: string, chunks: T[]): void {
  const dir = join(CHUNKS_DIR, type);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true }); // ← чистит хвосты
  mkdirSync(dir, { recursive: true });
  for (const chunk of chunks) { /* ... */ }
}
```

## 3. Реализация

**Константы группировки** — `audience/config.ts`:

```ts
// src/scripts/chunking/audience/config.ts
export const PHRASES_PER_CHUNK = 3;
export const PHRASE_JOIN = "\n";
```

**Тип группы** — `audience/types.ts`:

```ts
// src/scripts/chunking/audience/types.ts
export interface PhraseGroup {
  phrases: string[];
  emotion: AudienceEmotion;
}
```

**Смена паттерна** — `audience/chunk.ts`. `parsePhrases` не трогали; добавили `groupPhrases` и переключили `runAudienceChunker` на группы. `report.total` теперь = число чанков (групп), не фраз.

```ts
// src/scripts/chunking/audience/chunk.ts
// Группируем подряд идущие фразы одной секции по PHRASES_PER_CHUNK.
// Границы секций не склеиваем: emotion меняется только на H2.
export function groupPhrases(phrases: RawPhrase[]): PhraseGroup[] {
  const groups: PhraseGroup[] = [];
  let cur: PhraseGroup | null = null;
  for (const p of phrases) {
    if (cur === null || cur.emotion !== p.emotion || cur.phrases.length >= PHRASES_PER_CHUNK) {
      cur = { phrases: [], emotion: p.emotion };
      groups.push(cur);
    }
    cur.phrases.push(p.text);
  }
  return groups;
}

function toChunk(group: PhraseGroup, id: string): AudienceChunk {
  return {
    id, type: "audience",
    text: group.phrases.join(PHRASE_JOIN), // 3 фразы через \n
    emotion: group.emotion, fearType: null,
    sourcePath: SOURCE_AUDIENCE, embedding: null,
    phrases: group.phrases, // трассировка (только в JSON-файле)
  };
}
```

**LLM-проход на emotion+fearType** — `llm-validating/*`:

```ts
// src/scripts/chunking/audience/llm-validating/validate.ts
export function validateAudienceAnswer(answer: unknown): AudienceValidation {
  if (typeof answer !== "object" || answer === null) return { ok: false, error: "ответ не объект" };
  const a = answer as Partial<AudienceLLMAnswer>;
  const emotion = a.emotion;
  if (typeof emotion !== "string" || !EMOTION_ALLOWED.has(emotion))
    return { ok: false, error: `emotion вне списка (${String(emotion)})` };
  const raw = a.fearType;
  if (raw === null || raw === undefined)
    return { ok: true, value: { emotion: emotion as AudienceEmotion, fearType: null } };
  if (typeof raw !== "number" || !Number.isInteger(raw)) return { ok: false, error: `fearType не целое (${String(raw)})` };
  if (!FEAR_ALLOWED.has(raw)) return { ok: false, error: `fearType вне 1..7 (${raw})` };
  return { ok: true, value: { emotion: emotion as AudienceEmotion, fearType: raw } };
}
```

- `store.ts`: `updateFearType` → `updateAudienceMeta(chunkId, {emotion, fearType}, {model, version})` (пишет оба поля + `llm*`); `getChunksMissing` берёт **все** audience (фильтр `force || fearType===null`), а не только страхи.
- `config.ts` (llm): системный промпт требует строгий JSON `{emotion, fearType}`; `emotion ∈ EMOTION_VALUES`, `fearType ∈ 1..7|null`.
- `run.ts`: `--apply` пишет `emotion`+`fearType`, лог `AUD-#### → emotion/fearType (model)`.
- `lib/types.ts`: в `AudienceChunk` добавлено опц. `phrases?: string[]`.

**Не тронуто:** `parsePhrases`, схема БД, другие типы чанков (fact/case/best/swipe/knowledge), retrieval-воронка.

## 4. UI (если применимо)

Нет — это скриптовый пайплайн (`npm run chunk|chunk:load|llm:validate`), UI не добавлялся.

## 5. Поток данных

```
parsePhrases(AUDIENCE.md) → [RawPhrase...] (1 фраза, emotion из секции)
  ↓ groupPhrases(phrases, PHRASES_PER_CHUNK=3)   // внутри одной H2-секции
  ↓ PhraseGroup[] → toChunk: text=phrases.join("\n"), fearType=null, id=AUD-0001..N
  ↓ writeChunkTree("audience") (rmSync чистит старые файлы) + writeReport
  ↓ deleteMany({type:"audience"}) (одноразовая чистка БД перед load)
  ↓ chunk:load --apply → prisma.chunk.upsert (по id)
  ↓ llm:validate audience --apply → buildAudienceMessages(text, fearRef)
  ↓ chatJSONWithFallback → validateAudienceAnswer({emotion,fearType})
  ↓ updateAudienceMeta(id, {emotion,fearType}, {model,version})
```

Основные функции:
- `groupPhrases(phrases)` — принимает `[RawPhrase]`, отдаёт `[PhraseGroup]`; склеивает по 3 фразы, не пересекая границы секций (по смене `emotion`).
- `runAudienceChunker()` — читает `AUDIENCE.md`, собирает чанки, пишет дерево + отчёт; отдаёт `{chunks, report}`.
- `validateAudienceAnswer(answer)` — принимает `unknown` (JSON модели), отдаёт `{ok,value}|{ok:false,error}`.
- `getChunksMissing(force)` / `updateAudienceMeta(...)` — читают audience без `fearType` и пишут `emotion+fearType+llm*`.

## 6. Почему так, а не иначе

1. **Группировка только внутри секции** — `emotion` берётся из H2; склейка фраз из разных секций дала бы невалидный `emotion`.
2. **Очистка БД `deleteMany` до load** — load это upsert по id; старые id без нового совпадения (хвосты `AUD-0339+`) остались бы, если не удалить заранее.
3. **`parsePhrases` не переписывали** — он уже корректно даёт фразы с emotion; менялась только сборка чанков (DRY).
4. **`phrases[]` опционально и только в файле** — БД-колонки нет, трассировка не ломает схему.

## Преимущества

- ✅ 338 → 118 чанков: 1 чанк = 3 цельные фразы, v6 получает смысл, а не осколки.
- ✅ `fearType` 30/338 → 118/118 (LLM + ручная до-классификация остатка).
- ✅ Старые файлы/строки зачищаются без ручных хвостов.
- ✅ Новый код минимален: переиспользованы `parsePhrases`/`writeChunkTree`/`load`/валидатор.