---

**Дата:** 30.11.2026
**Теги:** #features #chunking #rag #llm

---

## 1. Зачем

У чанков `case` (68 историй) не было атомарных фактов — только цельный `text`. Для системы износа (depletion) и точечного матчинга нужны факты внутри ядра, как у `knowledge`. Один `text` на кейс не даёт дробного «изнашивания» по фактам. Поэтому копируем паттерн `knowledge`: LLM извлекает ровно 5 атомарных фактов из кейса и в том же проходе считает их векторы (`factEmbeddings`). Depletion/`factsUsed` — заготовка под Этап 5.

## 2. Где/что уже было

- Эталон — `knowledge/llm-validating/{run,config,store,validate,types}.ts` (facts/topic/factEmbeddings).
- Текущий `case/llm-validating/*` заполнял только `fearClosed` — расширяем его, а не пишем новый.
- Общий слой: `lib/embed/*` (`embedBatch`, `EmbedRequest`), `lib/llm/*` (`chatJSONWithFallback`, `mapLimit`, `writeLlmReport`), `lib/fs` (`CHUNKS_DIR`), `shared/lib/net/with-retry`.
- Схема `prisma/schema.prisma`: колонки `facts/factEmbeddings/factsUsed` уже есть — миграция не нужна.

Задача — не плодить инфраструктуру, а добавить facts в существующий case-проход по образцу `knowledge`, переиспользуя общие клиенты.

## 3. Реализация

### Типы — `lib/types.ts`

В `CaseChunk` добавлены поля (типизация только в файле типов):

```ts
facts: string[] | null;          // 5 атомарных фактов; заполняет LLM
factEmbeddings: number[][] | null; // векторы фактов; считаются в LLM-проходе
factsUsed: number[] | null;      // заготовка (Этап 5)
```

### Чанкер — `case/chunk.ts`

В `toChunk` поля `facts/factEmbeddings/factsUsed` ставятся `null` (заполнит LLM). Остальное без изменений.

### Конфиг — `case/llm-validating/config.ts` (FSD)

- `FACTS_MIN = 5`, `FACTS_MAX = 5`.
- Системный промпт расширен: извлекать `{facts, fearClosed}`.
- `buildCaseMessages(text, reference)` формирует запрос на 5 фактов + страхи.

### Валидация — `case/llm-validating/validate.ts`

`validateCaseAnswer` теперь проверяет:
- `facts` — массив ровно 5 непустых строк (диапазон `FACTS_MIN..FACTS_MAX`);
- `fearClosed` — массив целых 1..7 без дублей (как было).

### Store — `case/llm-validating/store.ts`

- `getChunksMissing(force)` фильтрует очередь по `facts === null` (пусто = ещё не прогонялось).
- `updateCaseFields(id, fill & {factEmbeddings}, meta)` пишет `facts + factEmbeddings + fearClosed + llm*` одним `update`.
- `patchCaseJson(id, fill)` дублирует `facts/fearClosed` в `data/chunks/case/<id>.json` (векторы — только в БД).

### Run — `case/llm-validating/run.ts`

- `EMBED_REQ` берётся из `config/env` (`EMBEDDING_MODEL/INPUT_TYPE/DIM`) — как в `knowledge`.
- После валидного ответа LLM: `factEmbeddings = withRetry(() => embedBatch(facts, EMBED_REQ), {attempts:3})`, затем `updateCaseFields` + `patchCaseJson`.
- `fillOne/mapLimit/writeLlmReport` — существующие, расширены минимально.

### Загрузка — `case/load.ts`

Без изменений по данным: `facts/factEmbeddings/fearClosed` при `create` не задаются (заполняет LLM-проход). Добавлен комментарий-пометка.

### Диспетчер — `llm-validate.ts`

Без изменений: `case` уже маршрутизируется в `runCaseLLM`.

## 4. UI

Не применимо — пайплайн обработки данных.

## 5. Поток данных

```
CASE.md → case/chunk.ts → data/chunks/case/*.json (facts=null)
        → case/load.ts --apply → Postgres Chunk (facts null)
        → llm-validate.ts case --apply
              → LLM: {facts[5], fearClosed}
              → embedBatch(facts) → factEmbeddings
              → updateCaseFields → БД
              → patchCaseJson → JSON (facts+fearClosed, без векторов)
```

Основные функции:
- `fillOne(row, reference)` — LLM-запрос с валидацией до `VALIDATE_ATTEMPTS`.
- `validateCaseAnswer(answer)` — facts(5) + fearClosed.
- `updateCaseFields(...)` — запись в БД.
- `patchCaseJson(...)` — дублирование в JSON без векторов.

## 6. Почему так, а не иначе

1. **Тот же паттерн, что `knowledge`** — facts/factEmbeddings/очередь по `null`; общие `lib/embed`/`lib/llm`, без дублирования логики.
2. **Векторы фактов — в том же LLM-проходе** (та же модель/ключ `OPENROUTER_API_KEY_EMBEDING`), не отдельным скриптом.
3. **В JSON — без векторов** (только `facts/fearClosed`): JSON — читаемый слепок, векторы остаются в БД.
4. **Очередь по `facts === null`** — повторный прогон не трогает уже заполненные кейсы (как у `knowledge`).
5. **`factsUsed`/depletion — заготовка** (Этап 5), не считаем сейчас.

## 7. Ограничения

- Ровно 5 фактов на кейс, `text` не дробим.
- `factsUsed`/depletion — не считаются (Этап 5).
- Векторы фактов — только в БД (`factEmbeddings`), в JSON их нет.
- Часть кейсов может уходить на фоллбэк-модель при пустом ответе основной — это штатно.

## 8. Проверка (смоук)

- `npx tsx src/scripts/chunking/llm-validate.ts case` → dry-run, 68 в очереди.
- `npx tsx src/scripts/chunking/llm-validate.ts case --probe 1 --apply` → 1 кейс с `facts=5` и `factEmbeddings` (len 5).
- `npx tsx src/scripts/chunking/llm-validate.ts case --apply` → все 68: `facts` 68/68 (по 5), `factEmbeddings` 68/68, `fearClosed` 68/68; JSON 68/68 с 5 фактами.
- `typecheck` + `eslint` чисто.