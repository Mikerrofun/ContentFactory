# Audience — рефакторинг нарезки (audienceRefactroring)

> Статус: план (без кода). Цель — полностью пере-нарезать `audience` по новому паттерну
> (**1 чанк ≈ 3 фразы**), удалить старые чанки (файлы + строки БД) и заново прогнать
> `llm:validate` для `emotion` + `fearType`. После этого retrieval v6 читает audience уже
> в новом виде (1 чанк = 3 фразы, есть `emotion`/`fearType`).

## 1. Основные файлы для изучения (контекст и зона работ)

Изучи по порядку — это весь текущий audience-пайплайн и место правок.

**Чанкер (нарезка)**
- `src/scripts/chunking/audience/chunk.ts` — `parsePhrases` (1 фраза = 1 `RawPhrase`) + `runAudienceChunker` (1 фраза = 1 чанк, id `AUD-####`). Главная точка смены паттерна.
- `src/scripts/chunking/audience/config.ts` — пути, `SECTION_EMOTION` (H2→emotion), `EMOTION_VALUES`, `FEAR_EMOTIONS`. Сюда добавим константы группировки.
- `src/scripts/chunking/audience/types.ts` — `RawPhrase` (тип парсинга, в файле типов).
- `src/scripts/chunking/chunk.ts` — оркестратор `npm run chunk audience`.

**Загрузка в БД**
- `src/scripts/chunking/audience/load.ts` — upsert `type,text,emotion,sourcePath` по id (dry-run/`--apply`).
- `src/scripts/chunking/load.ts` — общий оркестратор `npm run chunk:load`.

**LLM-проход (fearType, станет emotion+fearType)**
- `src/scripts/chunking/audience/llm-validating/run.ts` — прогон, `--apply/--force/--probe/--limit`.
- `src/scripts/chunking/audience/llm-validating/config.ts` — системный промпт + `buildAudienceMessages`, `FEAR_VALUES`.
- `src/scripts/chunking/audience/llm-validating/validate.ts` — чистая zod-подобная валидация ответа.
- `src/scripts/chunking/audience/llm-validating/store.ts` — `getChunksMissing`, `updateFearType`.
- `src/scripts/chunking/audience/llm-validating/types.ts` — типы ответа/прогона (в файле типов).
- `src/scripts/chunking/llm-validate.ts` — оркестратор `npm run llm:validate audience`.

**Общие типы/данные/инфра**
- `src/scripts/chunking/lib/types.ts` — `AudienceChunk`, `AudienceEmotion`, `Report`.
- `src/scripts/chunking/lib/{fs,clean,llm}.ts` — `writeChunkTree/readChunkTree`, `clean`, `chatJSONWithFallback/mapLimit`.
- `data/chunks/audience/*.json` — текущие 338 чанков (1 фраза) — **подлежат удалению**.
- `docs/Facts:Case:Best/AUDIENCE.md` — источник (секции H2 = emotion-категории).
- `prisma/schema.prisma` — `Chunk` (поля `emotion`, `fearType`, `type=audience`).
- `docs/System/Chunking/database.md` — раздел «audience (338)».

## 2. Что меняем (суть)

1. **Старые чанки удаляем полностью** — и файлы `data/chunks/audience/*.json`, и строки БД `type=audience`. Не «дозаполняем», а нарезаем заново с нуля.
2. **Новый паттерн**: `parsePhrases` по-прежнему даёт список фраз, но `runAudienceChunker` **группирует подряд идущие фразы одной секции по ~3** → 1 чанк. `text` = 3 фразы, склеенные переводом строки.
3. **emotion** — детерминированно из секции (как сейчас), но `llm:validate` теперь **подтверждает/проставляет и `emotion`, и `fearType`** (раньше только fearType).
4. **Полный прогон**: `chunk audience` → (очистка БД) → `chunk:load --apply` → `llm:validate audience --apply`. Эмбеддинг audience в v6 не нужен (вне MMR/дедупа).

## 3. Новый паттерн чанкования (flow)

```
parsePhrases(AUDIENCE.md) → [RawPhrase...]   // 1 фраза, emotion из секции (как сейчас)
  → groupBySection(phrases)                  // фразы одной H2-секции идут подряд
  → chunkIntoGroups(phrases, PHRASES_PER_CHUNK=3)
       // каждая группа = 1 AudienceChunk; последняя группа секции может быть 1–2 фразы
  → text = group.phrases.join(PHRASE_JOIN="\n")
  → id = AUD-0001..AUD-000N (сквозная нумерация)
  → emotion = group.emotion (из секции; LLM подтвердит)
  → fearType = null (заполнит llm:validate)
  → writeChunkTree("audience", chunks) + writeReport
```

- Группируем **только внутри одной секции** (не склеиваем фразы из разных emotion-секций).
- Ожидаемо: 338 фраз → ~110–120 чанков (зависит от длины секций).

## 4. Шаги реализации (по файлам — флоу, без кода)

> Везде: типы — в `types.ts`, константы/пути/промпт — в `config.ts`, FSD-изоляция.

### 4.1 `audience/config.ts` — константы группировки
- Добавить `PHRASES_PER_CHUNK = 3`, `PHRASE_JOIN = "\n"`.
- `SECTION_EMOTION`/`EMOTION_VALUES`/`FEAR_EMOTIONS` — оставить.

### 4.2 `audience/types.ts` — тип группы
- Добавить тип группы фраз (напр. `PhraseGroup { phrases: string[]; emotion: AudienceEmotion }`) — в файле типов.

### 4.3 `audience/chunk.ts` — смена паттерна
- `parsePhrases` — **без изменений** (всё ещё 1 фраза = 1 `RawPhrase`).
- Добавить `groupPhrases(phrases)` → `PhraseGroup[]` (склейка по `PHRASES_PER_CHUNK` внутри секции).
- `runAudienceChunker` — маппит **группы** (не фразы) в `AudienceChunk`: `text = phrases.join(PHRASE_JOIN)`, `emotion = group.emotion`, `fearType=null`, id `AUD-####`.
- `report.total` = число чанков (групп), не фраз.

### 4.4 Очистка старых чанков (файлы + БД)
- **Файлы**: удалить `data/chunks/audience/*.json` и отчёт перед/после нарезки (иначе останутся «хвосты» AUD-0339+, если новых меньше).
- **БД**: удалить все строки `type=audience` **до** `chunk:load --apply` (load — upsert по id, старые id без нового совпадения останутся). Опиши как шаг: `prisma.chunk.deleteMany({ where: { type: "audience" } })` (одноразовый очистной прогон).
- Ссылка: `audience/load.ts` (upsert по id), `lib/fs.ts` (`writeChunkTree`).

### 4.5 `audience/llm-validating/*` — emotion + fearType
- `config.ts` — `buildAudienceMessages`: добавить в ответ поле `emotion` (из `EMOTION_VALUES`) + `fearType` (1..7|null); обновить системный промпт (строгий JSON `{emotion, fearType}`).
- `types.ts` — `AudienceLLMAnswer`/`AudienceFill` расширить `emotion`.
- `validate.ts` — валидировать оба поля: `emotion ∈ EMOTION_VALUES`, `fearType ∈ 1..7|null`.
- `store.ts` — `updateFearType` → `updateAudienceMeta` (пишет `emotion` + `fearType` + `llm*`); `getChunksMissing` — брать все audience (или при `--force` все), не только страхи.
- `run.ts` — `--apply` пишет `emotion`+`fearType`; dry-run/`--probe` как есть.

### 4.6 `lib/types.ts` — `AudienceChunk`
- Оставить поля (text/emotion/fearType/sourcePath). При желании добавить `phrases?: string[]` для трассировки (опц.).

## 5. Полный прогон (команды, по порядку)

1. `npm run chunk audience` — нарезать по-новому (3 фразы/чанк) в `data/chunks/audience`.
2. Очистка БД: удалить `type=audience` (одноразовый `deleteMany`).
3. `npm run chunk:load -- --apply` — upsert новых чанков в БД.
4. `npm run llm:validate audience -- --apply` — проставить `emotion` + `fearType`.
5. (опц.) `npm run embed audience -- --apply` — в v6 не требуется (audience вне MMR/дедупа).

## 6. Конфиг/переменные (сводка)
- `PHRASES_PER_CHUNK=3`, `PHRASE_JOIN="\n"` — в `audience/config.ts`.
- `FEAR_VALUES=[1..7]`, `EMOTION_VALUES` — без изменений.
- Промпт judge LLM — обновить под `{emotion, fearType}`.

## 7. Принципы
- Типы — в `types.ts`, константы/пути/промпт — в `config.ts`, FSD-изоляция.
- Комментарии — только на неочевидном (группировка внутри секции, очистка БД перед load).
- Ничего не дублируем: `parsePhrases` переиспользуется, меняется только сборка чанков.

## 8. Тесты (минимальные, в конце)
- `audience/chunk.test.ts` — `groupPhrases`: 3 фразы/чанк, границы секций, последняя группа 1–2.
- `audience/llm-validating/validate.test.ts` — валидация `{emotion, fearType}` (валид/невалид).
- Без интеграционных на реальную БД/LLM.

## 9. Что НЕ трогаем
- Схему БД (`emotion`/`fearType` уже есть).
- Другие типы чанков (fact/case/best/swipe/knowledge).
- Retrieval-воронку (v6 читает audience как 1 чанк = 3 фразы).
- Документацию — обновим после рефакторинга.