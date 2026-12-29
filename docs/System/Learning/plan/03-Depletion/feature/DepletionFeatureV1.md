---

**Дата:** 29.12.2026
**Теги:** #features #depletion #retrieval #pipeline

---

## 1. Зачем

До реализации этого этапа система генерировала посты на базе чанков (`Chunk`), но не измеряла, какие конкретные факты исходных материалов реально вошли в готовый текст и насколько «выработан» каждый чанк бандла. При этом в `retrieval` и `pickAnchorByPillar` не отсекались чанки на временной заморозке (`cooldownUntil`), а в `recallCore` фильтрация по `depletion` происходила только после `LIMIT RECALL_K` и якорь мог занимать один из слотов доноров.

Контур `Depletion` решает две задачи:
- после каждой успешной генерации поста автономно оценивает износ использованных чанков бандла (ядра `case`/`knowledge` и специй `fact`/`swipe`) и сохраняет предварительный расчёт в журнал-кэш (`DepletionRun` + `ChunkDepletionLedger` со статусом `pending`), **не изменяя таблицу `Chunk`** и не влияя на исход родительского `PipelineRun`;
- выносит жёсткие SQL-ограничения по `depletion <= DEPLETION_TAU` и `cooldownUntil` непосредственно в запросы отбора якоря, доноров и специй `fact`/`swipe`.

## 2. Где/что уже было

Контур строится поверх существующей инфраструктуры без дублирования транспорта, учёта стоимости и обработки ошибок:

- **Схема `Chunk` (`prisma/schema.prisma`)**: поля износа и векторных данных (`depletion`, `bundleHits`, `useCount`, `lastUsedAt`, `facts`, `factEmbeddings`, `factsUsed`, `cooldownUntil`, `chunkEmbedding`) уже существовали в БД.
- **LLM-оркестратор (`src/shared/lib/llm/llm.ts`)**: `chatWithFallback` с маршрутизацией по профилям (`base`, `gemini`, `claudehub`), round-robin перебором провайдеров, SSE-таймаутами, детектором зацикливания (`ReasoningLoopDetector` / `ReasoningLoopError`), проверкой JSON-ответа и колбэком `onCost` на каждую попытку.
- **Транспорт эмбеддингов (`src/shared/lib/embed/openrouter.ts`)**: `embedBatch(texts, req, opts)` с фиксированной моделью (`config.EMBEDDING_MODEL`, `config.EMBEDDING_INPUT_TYPE = "search_document"`, `config.EMBEDDING_DIM = 4096`), провайдерским маршрутом, таймаутом и `onCost` до проверки тела ответа.
- **Единые контракты расходов и ошибок**: `buildStepCostEntry` и `StepCostsMap` (`src/shared/lib/costs.ts`), `createStepError` и `StepErrorEntry` (`src/shared/lib/step-errors.ts`) — по образцу автономного `ValidationRun` расходы и ошибки `Depletion` хранятся в собственной таблице `DepletionRun` и не попадают в `PipelineRun.costs` / `PipelineRun.stepErrors`.
- **Ретраи БД и парсеры**: `withDbRetry` (`src/shared/lib/net/db-retry.ts`, оборачивает интерактивные транзакции целиком, так как в `src/db/prisma.ts` per-query ретраи внутри `$transaction` отключены), `extractJsonObject` (`src/shared/lib/extract-json.ts`), `parseVector` / `parseFactEmbeddings` / `strArray` (`src/shared/lib/parse.ts`).
- **Косинусное сходство**: функция `cosine(a, b)` вынесена из `src/features/retrieval/lib/matching.ts` в общий модуль `src/shared/lib/vector.ts` (с реэкспортом в `matching.ts`), чтобы `depletion` и `retrieval` не зависели друг от друга.
- **Конфигурация `retrieval`**: порог износа `DEPLETION_TAU = 0.7` оставлен в `src/features/retrieval/config/retrieval.config.ts`.
- **Точки встройки**: `executePipeline` в `src/features/pipeline/index.ts`, шаги `retrieval` (`recallCore`, `filterDepletion`, `selectFact`, `selectSwipe`) и выбор якоря `pickAnchorByPillar` в `src/features/generation/BodyGeneration/lib/pick-anchor.ts`.

## 3. Архитектура

### Структура модулей

```text
src/features/depletion/
├── index.ts                      — оркестратор runDepletionAnalysis + публичные экспорты
├── config/depletion.config.ts    — коэффициенты, пороги, тиры cooldown, buildThresholdsSnapshot
├── types/depletion.types.ts      — вход/выход, внутренние структуры скоринга и планов
├── steps/
│   ├── extract-post-facts.ts     — Шаг 2: LLM-извлечение 5–12 атомарных фактов поста
│   ├── embed-post.ts             — Шаг 3: батч-эмбеддинг [finalBody, ...postFacts]
│   └── check-facts.ts            — Шаг 5: слепой LLM-чекер пар P1..Pn (none | partial | full)
├── lib/
│   ├── prompts.ts                — чтение .md-промптов напрямую с диска
│   ├── math.ts                   — двусторонний векторный скоринг, plannedDelta, cooldown
│   └── persist-depletion.ts      — транзакционная запись Run/Ledger + очистка просроченных записей
└── scripts/run-depletion.ts      — CLI-раннер для ручного прогона/перепрогона по runId
```

### Ответственность и контракты модулей

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `runDepletionAnalysis` | Главный оркестратор анализа износа за один прогон | `(DepletionInput, DepletionDeps?)` → `Promise<DepletionOutput>` | Читает `PipelineRun`/`RetrievalBundle`/`Chunk`, вызывает шаги 2–5, `lib/math`, `saveDepletionSuccess`/`saveDepletionFailure` |
| `extractPostFacts` | Извлечение 5–12 уникальных фактов из `finalBody` | `(string, ExtractPostFactsDeps?)` → `Promise<ExtractPostFactsResult>` | `loadPostFactsPrompt`, `chatWithFallback`, `extractJsonObject`, `buildStepCostEntry` |
| `embedPostAndFacts` | Один батч-эмбеддинг текста поста и его фактов | `(string, readonly string[], EmbedPostDeps?)` → `Promise<EmbedPostResult>` | `embedBatch`, `config.EMBEDDING_*`, `buildStepCostEntry` |
| `scoreCoreFactCandidates` | Двусторонняя векторная оценка фактов ядра, префильтр и cap `25` | `(coreChunks, postVec, postFacts, postFactVecs)` → `ScoringResult` | `cosine` (`src/shared/lib/vector.ts`) |
| `checkFactCandidates` | Слепая классификация пар `chunkFact ↔ postFact` по тексту поста | `(string, readonly ScoredFactCandidate[], CheckFactsDeps?)` → `Promise<CheckFactsResult>` | `loadFactCheckerPrompt`, `chatWithFallback`, `extractJsonObject`, `buildStepCostEntry` |
| `buildCoreDepletionPlan` / `buildSpiceDepletionPlan` | Детерминированный расчёт `plannedFactsUsed`, `plannedDelta`, `cooldown` | `(chunk, scoring?, verdicts, now)` → `ChunkDepletionPlan` | `resolveCooldownTier`, `addDays` |
| `saveDepletionSuccess` / `saveDepletionFailure` | Запись `DepletionRun` и `ChunkDepletionLedger` в БД | `SaveDepletion*Params` → `Promise<string>` (`depletionRunId`) | `withDbRetry`, `prisma.$transaction` |
| `clearExpiredCooldowns` / `maybeClearExpiredCooldowns` | Обнуление истёкших `plannedCooldownUntil` и перевод протухших `pending` в `reverted` | `()` → `Promise<{ clearedCooldowns, expiredPending }>` / `Promise<void>` | `withDbRetry`, `prisma.$executeRaw` |
| `recallCore`, `selectFact`, `selectSwipe`, `filterDepletion`, `pickAnchorByPillar` | Жёсткая SQL/JS-отсечка изношенных и замороженных чанков при сборке бандла | — | `prisma.$queryRaw`, `DEPLETION_TAU` |

### Жизненный цикл записей

```text
DepletionRun.status:
  успех расчёта ──▶ done   (+ создание строк ChunkDepletionLedger)
  сбой шага 2/3/5 ─▶ failed (ChunkDepletionLedger не создаётся)

ChunkDepletionLedger.status:
  создание при done ──────────────────────────────▶ pending (expiresAt = now + 21d)
  повторный перепрогон того же (pipelineRunId, target) ─▶ reverted (resolvedAt = now)
  истечение lease (expiresAt <= NOW() в clearExpiredCooldowns) ─▶ reverted (resolvedAt = now)
  статус committed заложен в enum БД, переходов в него в текущем коде нет
```

## 4. Реализация

### Схема БД и миграция

В `prisma/schema.prisma` добавлены 5 enum-типов (`DepletionTarget`, `DepletionRunStatus`, `DepletionLedgerStatus`, `DepletionChunkRole`, `CooldownTier`) и 2 модели, применённые миграцией `prisma/migrations/20261229152200_add_depletion_tables/migration.sql`.

```prisma
// prisma/schema.prisma
model DepletionRun {
  id                 String             @id @default(cuid())
  pipelineRunId      String?
  target             DepletionTarget
  status             DepletionRunStatus
  costs              Json?
  stepErrors         Json?
  durationMs         Int?
  postFacts          Json?
  thresholdsSnapshot Json?
  statsJson          Json?
  createdAt          DateTime           @default(now())

  run           PipelineRun?           @relation(fields: [pipelineRunId], references: [id], onDelete: SetNull)
  ledgerEntries ChunkDepletionLedger[]

  @@index([pipelineRunId])
  @@index([target, createdAt])
}

model ChunkDepletionLedger {
  id                   String                @id @default(cuid())
  depletionRunId       String?
  chunkId              String
  pipelineRunId        String?
  reviewSetId          String?
  postId               String?
  target               DepletionTarget
  role                 DepletionChunkRole
  plannedDelta         Float
  plannedFactsUsed     Json?
  plannedBundleHit     Boolean
  plannedCooldownTier  CooldownTier
  plannedCooldownDays  Int?
  plannedCooldownUntil DateTime?
  factMatches          Json?
  status               DepletionLedgerStatus @default(pending)
  expiresAt            DateTime
  createdAt            DateTime              @default(now())
  resolvedAt           DateTime?

  depletionRun DepletionRun? @relation(fields: [depletionRunId], references: [id], onDelete: Cascade)
  chunk        Chunk         @relation(fields: [chunkId], references: [id], onDelete: Cascade)
  run          PipelineRun?  @relation(fields: [pipelineRunId], references: [id], onDelete: SetNull)
  post         Post?         @relation(fields: [postId], references: [id], onDelete: SetNull)

  @@index([pipelineRunId, status])
  @@index([reviewSetId, status])
  @@index([depletionRunId])
}
```

В SQL-миграции дополнительно создан partial index для выборки активных `pending`-записей:

```sql
-- prisma/migrations/20261229152200_add_depletion_tables/migration.sql
CREATE INDEX "ChunkDepletionLedger_pending_target_chunk_review_idx"
ON "ChunkDepletionLedger" ("target", "chunkId", "reviewSetId")
WHERE "status" = 'pending';
```

Ключевые особенности схемы:
- `DepletionRun.pipelineRunId` не имеет `@unique` — поддерживаются повторные перепрогоны анализа по одному `PipelineRun`.
- FK на `PipelineRun` и `Post` используют `onDelete: SetNull`, чтобы история расчётов не терялась при удалении прогона или поста; FK `depletionRunId` и `chunkId` — `onDelete: Cascade`.
- Поля `reviewSetId` и `postId` — nullable-резерв под последующие этапы (`Cron` и публикацию).
- В `DepletionRun.costs` хранится `StepCostsMap<DepletionCostStep>` с ключами `DEPLETION_COST_STEPS = ["post_facts", "embeddings", "fact_judge"]` (`src/shared/lib/costs.ts`), в `DepletionRun.stepErrors` — `DepletionStepError[]` с тем же набором шагов (`src/shared/lib/step-errors.ts`).

### Конфигурация, профили моделей и промпты

Все коэффициенты расчёта сосредоточены в `src/features/depletion/config/depletion.config.ts`:
- извлечение фактов: `POST_FACTS_MIN = 5`, `POST_FACTS_MAX = 12`, `DEPLETION_TEMPERATURE = 0`, `DEPLETION_MODEL_CASE = "depletion_facts"`;
- векторный скоринг: `W_FACT = 0.7`, `W_BODY = 0.3`, `DEPLETION_PREFILTER_TAU = 0` (префильтр шума стартово выключен, чтобы на калибровке в чекер проходили все пары), `MAX_CHECKER_CANDIDATES = 25`;
- веса и штрафы: `FACT_LEVEL_WEIGHTS = { none: 0, partial: 0.5, full: 1.0 }`, `PRESENCE_PENALTY_STEP = 0.03`, `DONOR_PRESENCE_PENALTY_CAP = 0.35`, `BODY_HIGH_TAU = 0.78`, `BODY_HIGH_BONUS = 0.1`;
- единый контракт длительности тиров (`COOLDOWN_TIER_DAYS`): `none` → `0` дн., `soft` → `4` дн., `medium` → `7` дн., `high` → `12` дн.;
- тиры cooldown ядра (`COOLDOWN_TIERS`, проверяются сверху вниз): `high` (`>= 0.4` → `12` дн.), `medium` (`>= 0.3` → `7` дн.), `soft` (`>= 0.18` → `4` дн.), `none` (`< 0.18` → `0` дн.);
- специи: `SPICE_COOLDOWN_TIER = "soft"`, `SPICE_COOLDOWN_DAYS = COOLDOWN_TIER_DAYS.soft` (`4` дн.);
- сроки жизни кэша и очистки: `PENDING_LEASE_DAYS = 21`, `EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS = 60_000`.

Функция `buildThresholdsSnapshot()` фиксирует текущий снимок всех порогов в `DepletionRun.thresholdsSnapshot` на каждый прогон.

В `src/config/model-profiles.ts` кейс `"depletion_facts"` подключён во все три профиля с двумя fallback-моделями (и добавлена подпись в `src/config/model-profiles-manifest.ts`):
- `base`: `[DS_1214, DS_1017, MISTRAL_NANO]`;
- `gemini`: `GEMINI_CHAIN` (`gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash`);
- `claudehub`: `[OPUS, ASTRA, KIMI]`.

Промпты лежат в `docs/Info_ForGeneration/validation/depletion/`:
- `Depletion_Post_Facts_Prompt.md` — правила атомарной декомпозиции с раскрытием местоимений (decontextualization), сохранением цифр/отрицаний, фильтрацией воды/CTA и контрастными примерами.
- `Depletion_Fact_Checker_Prompt.md` — слепая 3-уровневая рубрика (`none | partial | full`) с правилом сверки по полному тексту поста (а не только `postFact`), списком false-positive ловушек, Safe Harbors для перефразов и калибровочными примерами.

Оба файла зарегистрированы в `VALIDATION_ENTRIES` (`src/features/prompts/config/prompt-files.config.ts`), но в `ValidationFiles` БД не сидируются: `src/features/depletion/lib/prompts.ts` читает их напрямую с диска (`loadPostFactsPrompt`, `loadFactCheckerPrompt`).

### Оркестратор `runDepletionAnalysis`

```ts
// src/features/depletion/index.ts
export async function runDepletionAnalysis(
  input: DepletionInput,
  deps: DepletionDeps = {},
): Promise<DepletionOutput>
```

**`runDepletionAnalysis(input, deps)`**
- **Назначение:** выполняет полный цикл анализа износа чанков бандла и сохраняет его результат в `DepletionRun` + `ChunkDepletionLedger`.
- **Вход:** `{ pipelineRunId, target, finalBody?, bundleChunks?, reviewSetId? }` и опциональные DI-зависимости `{ signal?, chat?, embed? }`.
- **Разрешение контекста (`resolveRunContext`):** если `finalBody` не передан, читает `PipelineRun.finalBody`; если `bundleChunks` не передан, читает `RetrievalBundle.chunks`. Отсутствие любого из них выбрасывает исключение до старта LLM-шагов.
- **Загрузка и классификация чанков:**
  - `extractUniqueBundleRoles` дедуплицирует `bundleChunks` по `id` с приоритетом ролей `anchor < donor < spice`.
  - `loadBundleChunksFromDb` одним raw SQL-запросом загружает из `Chunk` поля `id`, `type::text`, `facts`, `"factEmbeddings"::text`, `"chunkEmbedding"::text`, `"bundleHits"`, `depletion`.
  - **Инвариант типа якоря:** в `RetrievalBundle.chunks` у якоря записан `type = "anchor"`, поэтому реальный тип чанка (`case` | `knowledge` | `fact` | `swipe` | `best` | `audience`) всегда берётся из строки `Chunk`, а роль (`anchor` | `donor` | `spice`) — из `RetrievalBundle.chunks`.
  - Чанки делятся на `coreChunks` (`case`/`knowledge`), `spiceChunks` (`fact`/`swipe`, сразу получают `ChunkDepletionPlan` с `plannedDelta = 0`, `plannedCooldownTier = "soft"`, `plannedCooldownDays = 4`); чанки `best` и `audience` игнорируются и в ledger не попадают.
- **Короткий путь:** если `coreChunks.length === 0`, шаги 2–5 пропускаются, в БД записываются `DepletionRun(status = "done")` и только записи `spicePlans`.
- **Основной путь:** последовательно исполняет `extractPostFacts` → `embedPostAndFacts` → `scoreCoreFactCandidates` → `checkFactCandidates` → `buildCoreDepletionPlan` → `saveDepletionSuccess`, собирая `costs` и `statsJson`.

### Шаг 2: Извлечение фактов поста (`extractPostFacts`)

```ts
// src/features/depletion/steps/extract-post-facts.ts
export async function extractPostFacts(
  finalBody: string,
  deps: ExtractPostFactsDeps = {},
): Promise<ExtractPostFactsResult>
```

- Вызывает `chatWithFallback` (`case: "depletion_facts"`, `temperature: 0`, `responseFormat: { type: "json_object" }`, `signal`, `onCost`) в цикле до `RETRY_DEFAULTS.validateAttempts` (3 попытки).
- Извлекает JSON через `extractJsonObject`, валидирует Zod-схемой `{ facts: z.array(z.string()) }`, очищает пробелы и дедуплицирует строки без учёта регистра (`normalizeUniqueFacts`).
- При `unique.length > POST_FACTS_MAX` (12) обрезает массив до 12. При `0` фактов или `1..4` фактах на попытках `< validateAttempts` отправляет повторный запрос с описанием ошибки; на последней попытке допускает принятие `1..4` фактов с `console.warn`, чтобы короткие посты не роняли расчёт.
- Учёт стоимости: `totalCost` копится через `onCost` со всех попыток (при передаче DI-мока `deps.chat` добавляется вручную из `llm.cost`), `goodCost` равен `llm.cost` последней успешной попытки, разница уходит в `wastedCost` через `buildStepCostEntry`.

### Шаг 3: Батч-эмбеддинг (`embedPostAndFacts`)

```ts
// src/features/depletion/steps/embed-post.ts
export async function embedPostAndFacts(
  finalBody: string,
  postFacts: readonly string[],
  deps: EmbedPostDeps = {},
): Promise<EmbedPostResult>
```

- Формирует единый батч `[finalBody, ...postFacts]` и вызывает `embedBatch` с параметрами `config.EMBEDDING_MODEL`, `config.EMBEDDING_INPUT_TYPE` (`"search_document"`), `config.EMBEDDING_DIM`.
- Разделяет ответ на `postVec = res.vectors[0]` и `postFactVecs = res.vectors.slice(1)`.
- Собирает `StepCostEntry` для `costs.embeddings` (`totalCost` включает сгоревшие попытки из `onCost`, `goodCost = res.cost`, `fallback = false`).

### Шаг 4 и Шаг 6: Векторная оценка и формула износа (`lib/math.ts`)

```ts
// src/features/depletion/lib/math.ts
export function scoreCoreFactCandidates(
  coreChunks: readonly CoreChunkForDepletion[],
  postVec: number[],
  postFacts: readonly string[],
  postFactVecs: readonly number[][],
): ScoringResult

export function buildCoreDepletionPlan(
  chunk: CoreChunkForDepletion,
  scoring: ChunkFactScoring | undefined,
  verdicts: ReadonlyMap<string, FactUsageLevel>,
  now: Date,
): ChunkDepletionPlan
```

**Двусторонняя векторная оценка (`scoreCoreFactCandidates`):**
- Во внешнем цикле по `coreChunks` ровно **один раз на чанк** вычисляется `bodySim = chunk.chunkEmbedding ? round4(cosine(postVec, chunk.chunkEmbedding)) : null` и кэшируется для всех фактов этого чанка.
- Для каждого непустого факта `chunk.facts[i]`:
  - при наличии `chunk.factEmbeddings[i]` и `postFactVecs` находится максимальный косинус `factSim = max_j cosine(factVec, postFactVecs[j])` (без усреднения) и соответствующий `bestPostFact = postFacts[j*]`;
  - считается `pairScore = bodySim !== null ? W_FACT * factSim + W_BODY * bodySim : factSim`;
  - если `pairScore < DEPLETION_PREFILTER_TAU`, факт помечается `decision = "vector_reject"` и в чекер не отправляется;
  - если у факта нет вектора `factEmbeddings[i]`, он получает `decision = "no_embedding_fallback"`, `factSim = null`, `pairScore = bodySim ?? 0`, `bestPostFact = postFacts[0] ?? ""` и всё равно включается в кандидаты.
- Все прошедшие кандидаты сортируются по `pairScore DESC`; первые `MAX_CHECKER_CANDIDATES` (25) получают идентификаторы `P1..Pn`, остальные помечаются `decision = "truncated_cap"`.
- Для каждого чанка также сохраняется `avgFactSim` по фактам с числовым `factSim`.

**Расчёт износа за текущий прогон (`buildCoreDepletionPlan`):**
- Считается строго дельта текущего прогона без накопительного сложения с `Chunk.factsUsed`:
  - для каждого факта берётся вердикт чекера (или `"none"`), вес `FACT_LEVEL_WEIGHTS[level]` (`0 | 0.5 | 1.0`); в `plannedFactsUsed` записываются только индексы с `weight > 0` (`Record<string, 0.5 | 1>`);
  - `factsRatio = chunk.facts.length > 0 ? weightSum / chunk.facts.length : 0`;
  - `presencePenalty`: для `anchor` фиксированно `0.03`, для `donor` — `Math.min(0.35, (chunk.bundleHits + 1) * 0.03)` (потолок `0.35` ограничивает только штраф за `bundleHits`);
  - `bodyBonus = bodySim !== null && bodySim >= 0.78 ? 0.10 : 0` (начисляется поверх `presencePenalty` даже при 0 подтверждённых фактов);
  - `plannedDelta = Math.min(1, round4(factsRatio + presencePenalty + bodyBonus))`.
- По `plannedDelta` через `resolveCooldownTier` выбираются `plannedCooldownTier`, `plannedCooldownDays` (`0 / 4 / 7 / 12`) и `plannedCooldownUntil` (`null` при `0` дн.).
- Диагностика (`bodySim`, `avgFactSim`, `bodyBonus`, массив `facts[]` с `index`, `factSim`, `pairScore`, `bestPostFact`, `level`, `decision`) сохраняется в `factMatches`.

### Шаг 5: Слепой LLM-чекер (`checkFactCandidates`)

```ts
// src/features/depletion/steps/check-facts.ts
export async function checkFactCandidates(
  finalBody: string,
  candidates: readonly ScoredFactCandidate[],
  deps: CheckFactsDeps = {},
): Promise<CheckFactsResult>
```

- При `candidates.length === 0` возвращает пустой `Map` и нулевой `StepCostEntry` (`attempts: 0`) без обращения к LLM.
- Формирует слепой список `{ id: "P1", chunkFact, postFact }` (без полных текстов чанков и без ролей `anchor`/`donor`) и передаёт его вместе с `finalBody` в один вызов `chatWithFallback` (`case: "depletion_facts"`, `temperature: 0`, `responseFormat: { type: "json_object" }`).
- В цикле до `RETRY_DEFAULTS.validateAttempts` валидирует ответ Zod-схемой и проверяет наличие **каждого** ожидаемого `id` из `P1..Pn` (дубликаты игнорируются, первый вердикт по `id` сохраняется; при пропусках запрашивается повтор с перечислением пропущенных `id`).
- Вердикты маппятся по составному ключу `${chunkId}:${factIndex}` (`factVerdictKey`); совпадение факта одного чанка не блокирует совпадение похожего факта другого чанка.

### Шаг 7: Транзакционное сохранение и очистка (`persist-depletion.ts`)

```ts
// src/features/depletion/lib/persist-depletion.ts
export async function saveDepletionSuccess(params: SaveDepletionSuccessParams): Promise<string>
export async function saveDepletionFailure(params: SaveDepletionFailureParams): Promise<string>
export async function clearExpiredCooldowns(): Promise<{ clearedCooldowns: number; expiredPending: number }>
export async function maybeClearExpiredCooldowns(): Promise<void>
```

- `saveDepletionSuccess`: выполняется внутри `withDbRetry(() => prisma.$transaction(...))`:
  1. переводит существующие `pending`-строки `ChunkDepletionLedger` для той же пары `(pipelineRunId, target)` в `status = "reverted"`, `resolvedAt = now`;
  2. создаёт `DepletionRun` (`status = "done"`);
  3. вставляет все `ChunkDepletionLedger` (`status = "pending"`, `expiresAt = now + 21d`) через `createMany`.
  Таблица `Chunk` не изменяется.
- `saveDepletionFailure`: создаёт только `DepletionRun` (`status = "failed"`, `costs`, `stepErrors`, `durationMs`, `thresholdsSnapshot`, `statsJson`), не затрагивая `ChunkDepletionLedger`.
- `clearExpiredCooldowns` / `maybeClearExpiredCooldowns`: троттлированная (не чаще 1 раза в `60_000` мс) очистка в `ChunkDepletionLedger` — обнуляет `plannedCooldownUntil` там, где `status = 'pending'` и `plannedCooldownUntil <= NOW()`, и переводит в `reverted` записи с `status = 'pending'` и `expiresAt <= NOW()`. Ошибки перехватываются с `console.warn`. Функция экспортирована из `src/features/depletion/index.ts`, но в текущей итерации из `retrieval` ещё не вызывается.

### CLI-раннер

Скрипт `src/features/depletion/scripts/run-depletion.ts` подключён в `package.json` как `npm run depletion:run -- --runId=<id> [--target=dev|cron]`. Вызывает `runDepletionAnalysis({ pipelineRunId, target })`, печатает JSON-результат в stdout и закрывает соединение `prisma.$disconnect()`.

### SQL-фильтры в `retrieval`, `pickAnchorByPillar` и интеграция в `runPipeline`

1. **`recallCore` (`src/features/retrieval/steps/recall/recall.ts`)**: жёсткие фильтры перенесены в `WHERE` до `ORDER BY score DESC LIMIT ${RECALL_K}`:
   ```sql
   WHERE type IN ('case', 'knowledge')
     AND id != ${profile.id}
     AND "chunkEmbedding" IS NOT NULL
     AND depletion <= ${DEPLETION_TAU}
     AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
   ```
2. **`selectFact` / `selectSwipe` (`src/features/retrieval/steps/spices/{fact,swipe}.ts`)**: в `WHERE` добавлено `AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`. Запросы `selectBest` и `selectAudience` не изменялись.
3. **`filterDepletion` (`src/features/retrieval/steps/depletion/depletion.ts`)**: проверка `depletion <= DEPLETION_TAU` ограничена только ядром (`case` и `knowledge`), остальные типы пропускаются без фильтрации.
4. **`pickAnchorByPillar` (`src/features/generation/BodyGeneration/lib/pick-anchor.ts`)**: в `WHERE` добавлены `depletion <= ${DEPLETION_TAU}` и `("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())`; удалён тихий fallback на исчерпанные чанки. При 0 доступных строк выбрасывается типизированная ошибка `NoAvailableAnchorError(pillar)`. При ручном `anchorOverride` в `runPipeline` функция `pickAnchorByPillar` не вызывается, а выбранный якорь используется независимо от его `depletion`/`cooldownUntil`.
5. **`runPipeline` (`src/features/pipeline/index.ts`, `src/features/pipeline/types.ts`)**:
   - В `PipelineDeps` добавлен опциональный DI-хук `runDepletion`.
   - По умолчанию `doDepletion = deps.runDepletion ?? (!deps.createRun ? runDepletionAnalysis : null)` — если в unit-тестах передан мок `deps.createRun` без `deps.runDepletion`, шаг пропускается.
   - Вызывается внутри `try/catch` сразу после успешного `updateRun(runId, { status: "generated", ... })` и до `emit({ type: "title" })` / `emit({ type: "done" })` с `target: source === "cron" ? "cron" : "dev"`. Если `PipelineRun` упал на любом предыдущем шаге, `runDepletionAnalysis` не вызывается.

## 5. Потоки данных

### Автоматический вызов в `runPipeline` и ручной CLI-прогон

```text
runPipeline(pillar, deps, anchorOverride?)               CLI: npm run depletion:run -- --runId=<id> [--target=dev|cron]
    │                                                         │
    ├── anchorOverride ?? pickAnchorByPillar(pillar)          │
    │     └── SQL Chunk: depletion <= 0.7 & cooldownUntil     │
    ├── retrieveBundle({ anchorId })                          │
    │     ├── recallCore: SQL id != anchor, depletion <= 0.7, │
    │     │   cooldownUntil (до LIMIT RECALL_K)               │
    │     ├── selectFact / selectSwipe: SQL cooldownUntil     │
    │     └── filterDepletion (только case/knowledge)         │
    ├── ... eval → Generation → Validation → Regen → Punct → Title
    ├── updateRun(runId, { status: "generated", finalBody, ... })
    │                                                         │
    └── try { doDepletion({ pipelineRunId, target,            └── runDepletionAnalysis({ pipelineRunId, target })
              finalBody, bundleChunks }) }                          └── resolveRunContext: читает PipelineRun.finalBody
            │                                                           и RetrievalBundle.chunks из БД
            ▼
    runDepletionAnalysis(input, deps)
        ├── extractUniqueBundleRoles(bundleChunks) + loadBundleChunksFromDb(ids)
        │     └── разбиение по Chunk.type: coreChunks (case/knowledge), spiceChunks (fact/swipe)
        │         (best/audience игнорируются; spicePlans формируются сразу)
        ├── [если coreChunks пуст] → saveDepletionSuccess(spicePlans) → return { status: "done" }
        ├── Шаг 2: extractPostFacts(finalBody)
        │     └── loadPostFactsPrompt() + chatWithFallback("depletion_facts") → postFacts[5..12] + costs.post_facts
        ├── Шаг 3: embedPostAndFacts(finalBody, postFacts)
        │     └── embedBatch([finalBody, ...postFacts], "search_document") → postVec, postFactVecs + costs.embeddings
        ├── Шаг 4: scoreCoreFactCandidates(coreChunks, postVec, postFacts, postFactVecs)
        │     └── bodySim 1 раз/чанк, max factSim, pairScore = 0.7·factSim + 0.3·bodySim, cap 25 → P1..Pn
        ├── Шаг 5: checkFactCandidates(finalBody, candidates)
        │     └── loadFactCheckerPrompt() + chatWithFallback("depletion_facts") → verdicts(none|partial|full) + costs.fact_judge
        ├── Шаг 6: buildCoreDepletionPlan(...) → plannedFactsUsed, plannedDelta, cooldownTier/Days/Until, factMatches
        └── Шаг 7: saveDepletionSuccess(...) [withDbRetry + prisma.$transaction]
              ├── UPDATE ChunkDepletionLedger SET status='reverted' WHERE (pipelineRunId, target, status='pending')
              ├── INSERT DepletionRun (status='done', costs, postFacts, thresholdsSnapshot, statsJson)
              └── INSERT ChunkDepletionLedger (status='pending', expiresAt = now + 21d)
            │
            ▼ (в runPipeline)
    emit({ type: "title" }) → emit({ type: "done" })
```

## 6. Граничные случаи и обработка ошибок

- **Сбой на шагах 2 (`post_facts`), 3 (`embeddings`) или 5 (`fact_judge`):** ошибка перехватывается в `runDepletionAnalysis`; из `err.depletionStepInfo` извлекаются частичная стоимость (`goodCost: 0`, `wastedCost: totalCost`), число попыток и модель. Записывается `StepErrorEntry` через `createStepError({ step: currentStep, error, fatal: true })`, создаётся `DepletionRun(status = "failed")`, в `ChunkDepletionLedger` ничего не пишется, возвращается `{ status: "failed", entriesCount: 0 }`. В `runPipeline` дополнительный `try/catch` гарантирует, что сбой `Depletion` (включая отказ БД или прерывание контекста) не откатит успешный `PipelineRun` и не заблокирует `emit({ type: "done" })`.
- **Повторный перепрогон по тому же `pipelineRunId` и `target`:** `saveDepletionSuccess` в одной транзакции сначала переводит старые `pending`-записи `(pipelineRunId, target)` в `reverted` (`resolvedAt = now`), и только затем создаёт новый `DepletionRun` и новые `pending`-строки, предотвращая дубли в кэше.
- **Отсутствие `coreChunks` в бандле:** шаги 2–5 не вызываются, расходы остаются пустыми, создаётся `DepletionRun(status = "done", postFacts = null)` и записи только для `spiceChunks`.
- **Отсутствие кандидатов для чекера (`candidates.length === 0`):** `checkFactCandidates` не вызывает LLM и возвращает `StepCostEntry` с `attempts: 0, cost: 0`.
- **Факт чанка без `factEmbeddings[i]`:** векторный скор пропускается, факт получает `decision = "no_embedding_fallback"`, `factSim = null`, `pairScore = bodySim ?? 0` и всё равно передаётся в общий пул кандидатов чекера.
- **Чанк ядра без `facts` (`facts.length === 0`):** `factsRatio = 0` (защита от деления на ноль), но `presencePenalty` и `bodyBonus` (при `bodySim >= 0.78`) всё равно учитываются в `plannedDelta`.
- **Сбой валидации ответа LLM (невалидный JSON, пустой `facts`, пропущенные `P1..Pn`):** до 3 попыток (`RETRY_DEFAULTS.validateAttempts`) с передачей текста ошибки в следующем user-сообщении; стоимость сгоревших попыток аккумулируется в `wastedCost`. При `< 5` фактов на попытках 1–2 выполняется повтор, на 3-й попытке `1..4` факта принимаются с предупреждением; при `> 12` массив обрезается до 12.
- **Отмена по `AbortSignal`:** `signal` пробрасывается в `chatWithFallback` и `embedBatch`; при отмене цикл валидации немедленно прерывается с `AbortError` и сохранением частичных затрат в `DepletionRun(status = "failed")`.
- **Нет свежих якорей по пиллару:** `pickAnchorByPillar` выбрасывает `NoAvailableAnchorError(pillar)` вместо выбора исчерпанного чанка.
- **Транзиентные ошибки БД/пулера:** транзакция `saveDepletionSuccess` и raw-апдейты `clearExpiredCooldowns` целиком обёрнуты в `withDbRetry`.
