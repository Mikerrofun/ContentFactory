# Pipeline — как работает и что пишет в БД

> Связка: retrieve (готов) → **pipeline (этот этап)** → generation → validation (будущее).
> CLI: `npm run pipeline -- PROOF|METHOD|TRUST|HUMAN`.

---

## 1. Что делает

Один прогон = полный цикл от выбора якоря до записи сырого поста:

1. **Якорь по пиллару** — `pickAnchorByPillar(pillar)`: из ядра (`case`/`knowledge`), у которых `pillar` (jsonb-массив) содержит заданный пиллар, взвешенно-случайно по `(1−depletion)^α`.
2. **Бандл** — `retrieveBundle({anchorId, trace:true})` → `BundleResult`. Ошибка retrieval → падаем (retrieval — основа).
3. **EvalRun** — `evalRetrieve(bundle, trace, {}, {force:true})` → пишет `EvalRun` **всегда** (снимок + judge).
4. **Генерация** — `runGeneration({pipelineRunId, pillar, anchorId, topic, format, description, bundle, trace})` → G1..G7 (assemble→cleaner→multi ×3→judge→title→persist) → `{ generatedPostId, title, body, model, fallback }`.
5. **Запись поста** — внутри `runGeneration` (G7): `GeneratedPost` + `DraftJudge`/`DraftJudgeStep` + `PromptFileUsage`.

Печать: `id`, `pillar`, `anchorId`, `topic`, `format`, заголовок, тело, meta.

---

## 2. Что пишется в БД

### 2.1. `EvalRun` — на каждый прогон (всегда)

Пишется через `evalRetrieve(..., {force:true})`. Сбой judge не роняет pipeline.

| Поле | Источник |
|---|---|
| `anchorId` | якорь прогона |
| `composition`, `counters`, `truncated`, `trace`, `proxy` | снимок `BundleResult` |
| `coherence`, `coverage`, `legibility`, `noise`, `composite`, `reasoning`, `judgeModel`, `promptVersion`, `cost` | оценки judge (null при сбое) |
| `error`, `errorMsg` | флаг/текст сбоя judge |

### 2.2. `GeneratedPost` — сырой пост (всегда)

| Поле | Источник |
|---|---|
| `pillar` | `pillarToPostType(pillar)` (lowercase: `proof`/`method`/`trust`/`human`) |
| `anchorId` | якорь прогона |
| `topic` | `bundle.anchor.profile.topic` |
| `format` | `bundle.anchor.profile.format` |
| `title` | заголовок из ответа модели |
| `body` | сырой текст поста |
| `model` | фактически использованная модель |
| `fallback` | был ли фоллбэк |

Без `promptVersion` (промпт динамический) и без снимка бандла. Связь с `Post` не делается — это промежуточный слой.

---

## 3. Поток данных

```
npm run pipeline -- PROOF
↓
runPipeline("PROOF")
↓ pickAnchorByPillar("PROOF") → anchorId
↓ retrieveBundle({anchorId, trace:true}) → BundleResult
↓ evalRetrieve(bundle, trace, {}, {force:true}) → INSERT "EvalRun"
↓ runGeneration({pipelineRunId:runId, pillar, anchorId, topic, format, description:topic, bundle}) → G1..G7
↓   [GeneratedPost + DraftJudge/DraftJudgeStep + PromptFileUsage]
↓ print
```

---

## 4. DI и тесты

`PipelineDeps`: `mode` / `onEvent` / `pickAnchor` / `retrieve` / `eval` / `createRun` / `updateRun` / `saveBundle` / `chat` / `runGeneration` / `save` — подменяемы. Тесты (`pipeline.test.ts`) проверяют порядок вызовов и запись без реальной БД/LLM.
