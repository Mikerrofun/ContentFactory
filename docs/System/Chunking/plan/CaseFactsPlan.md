# Case Facts — план реализации (facts + factEmbeddings для `case`)

Статус: черновик v1, на согласование.
Цель: добавить чанкам `case` поле `facts` (ровно 5 атомарных фактов) и `factEmbeddings` (векторы фактов), по образцу `knowledge`. Depletion/`factsUsed` — заготовка (Этап 5), не считаем.

---

## 0. Основные файлы для изучения (перед работой)

- `docs/Features(steps)/Chunking/knowledge/knowledgePlan.md` — эталон (facts/topic/factEmbeddings).
- `src/scripts/chunking/knowledge/llm-validating/{run,config,store,validate,types}.ts` — паттерн, который копируем.
- `src/scripts/chunking/case/llm-validating/{run,config,store,validate,types}.ts` — текущий case-проход (сейчас только `fearClosed`), сюда встраиваем facts.
- `src/scripts/chunking/case/{chunk,load,config}.ts`, `case/types.ts` — типизация/загрузка case.
- `src/scripts/chunking/lib/types.ts` — `CaseChunk`, `KnowledgeChunk` (сравнить поля).
- `src/scripts/chunking/lib/embed/{index,openrouter,store,hash,types}.ts` — embed-клиент (`embedBatch`, `EmbedRequest`).
- `src/scripts/chunking/lib/llm/{index,openrouter,with-fallback,config,concurrency,report}.ts` — LLM-клиент + фоллбэк.
- `src/scripts/chunking/llm-validate.ts` — диспетчер LLM-прохода (case уже подключён).
- `prisma/schema.prisma` — поля `facts/factEmbeddings/factsUsed` уже есть, миграция не нужна.

---

## 1. Решения (согласованы)

| Вопрос | Решение |
|---|---|
| Кол-во фактов | ровно 5 (как `knowledge`: `FACTS_MIN=FACTS_MAX=5`) |
| Кто заполняет | LLM-проход `case/llm-validating` (тот же, что filled `fearClosed`) |
| Векторы фактов | считаем в том же проходе через `embedBatch` (модель `EMBEDDING_MODEL`, ключ `OPENROUTER_API_KEY_EMBEDING`), `withRetry 3` |
| `factsUsed`/износ | заготовка `null` (Этап 5), не трогаем |
| Схема БД | без миграции — колонки уже есть |
| Дубли | общую логику (валидация 5 фактов, embed-запрос) переиспользуем из `knowledge`/`lib`, не копируем дословно |

---

## 2. Задачи (флоу, без кода)

1. **Типизация — `lib/types.ts`.** В `CaseChunk` добавить `facts: string[]|null`, `factEmbeddings: number[][]|null`, `factsUsed: number[]|null` (по образцу `KnowledgeChunk`). Тип живёт только в файле типов.

2. **Чанкер — `case/chunk.ts`.** В `toChunk` проставить `facts/factEmbeddings/factsUsed = null` (заполнит LLM). Больше ничего не меняем — `text` уже собирается.

3. **Конфиг LLM — `case/llm-validating/config.ts`.** Добавить `FACTS_MIN=5/FACTS_MAX=5`; расширить системный промпт: помимо `fearClosed` извлекать 5 атомарных фактов; `buildCaseMessages` формирует `{facts, fearClosed}`. Константы/промпт — только в config (FSD).

4. **Валидация — `case/llm-validating/validate.ts`.** К существующей проверке `fearClosed` добавить проверку `facts`: массив ровно 5 непустых строк. Логику сверки длины брать из `knowledge/llm-validating/validate.ts`, не дублировать смысл.

5. **Store — `case/llm-validating/store.ts`.** `getChunksMissing` фильтровать по `facts === null` (сейчас все 68 → обработаются все); `updateCaseFields` (переименовать из `updateFearClosed`) пишет `facts + factEmbeddings + fearClosed + llm*` за один `update`.

6. **Run — `case/llm-validating/run.ts`.** После валидного ответа LLM: `factEmbeddings = withRetry(() => embedBatch(facts, EMBED_REQ), {attempts:3})`; `EMBED_REQ` брать из `config/env` так же, как в `knowledge/.../run.ts` (не хардкодить). Затем `updateCaseFields`. Логика `fillOne`/mapLimit/report — уже есть, расширяем минимально.

7. **Загрузка — `case/load.ts`.** Не трогаем: `facts/factEmbeddings` при create остаются `null` (как в `knowledge/load.ts`).

8. **Диспетчер — `llm-validate.ts`.** Без изменений: `case` уже маршрутизируется в `runCaseLLM`.

9. **Комментарии.** Только на неочевидном: «facts/factEmbeddings считаем в одном LLM-проходе», «пустой facts = ещё не прогонялось». Не в каждом углу.

---

## 3. Поток данных

```
CASE.md → case/chunk.ts → data/chunks/case/*.json (facts=null)
        → case/load.ts --apply → Postgres Chunk (facts null)
        → llm-validate.ts case --apply
              → LLM: {facts[5], fearClosed}
              → embedBatch(facts) → factEmbeddings
              → updateCaseFields → БД
```

## 4. Ограничения

- `factsUsed`/depletion — не считаем (Этап 5).
- 5 фактов, без дробления `text`.
- Векторы фактов — та же модель/ключ, что у `knowledge`.

## 5. Тесты (минимальные)

- Смоук: `llm-validate.ts case` (dry-run) → 68 чанков в очереди, 0 ошибок.
- Юнит: `validateCaseAnswer` на 5 фактах → `ok:true`; на 4 фактах → `ok:false`.
- Probe: `llm-validate.ts case --probe 1 --apply` → 1 чанк с непустыми `facts`/`factEmbeddings`.