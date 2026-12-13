---

**Дата:** 10.12.2026
**Теги:** #features #pipeline #retrieval #generation #refactoring

---

# Рефакторинг pipeline: приоритет якоря, вето rerank, схема best и наблюдаемый proxy

## 1. Зачем

Воронка retrieval и сборка промпта generation долгое время работали так, что сильные сигналы тонули в шуме:

- секция 01 дважды содержала текст якоря, а подпись «Якорь (тема)» читалась моделью как подсказка о теме, а не как главный источник;
- rerank-модель сортировала кандидатов, но не могла никого отбросить: кандидат с низким relevanceScore оставался в пуле и мог попасть в бандл;
- эталоны стиля (`best`) отбирались в основном по тематическому косинусу к якорю, поэтому одни и те же BEST-чанки повторялись из прогона в прогон и задавали одинаковый голос разным постам;
- детерминированные proxy-метрики не видели главного шума: `typeCoverage` сатурировался на максимуме, а `nearDupSurvived` считал только пары целых чанков с косинусом выше 0.85 и показывал 0 даже при дословно общих абзацах между донорами.

Рефакторинг меняет четыре точки конвейера, не меняя его состав: якорь становится единственным главным источником в секции 01, rerank получает право вето с порогом 0.25 без добивания пула (только для ядра knowledge/case; best/swipe в rerank не участвуют — правка по живому прогону CASE_0019), отбор `best` получает мягкий модификатор по совместимости S-схемы с пилларом якоря, а proxy начинает измерять per-type состав и параграф-уровень дублей. Пункт про audience (порог и дедуп по фразам) и SQL-оптимизация специй в эту итерацию не вошли — поведение audience не изменено. Следом по тому же живому прогону cleaner усилен запретами (микропромпт v8: блок целиком не удалять, сюжетное сходство ≠ дубль) и guard-инвариантом уникальных чисел.

## 2. Где/что уже было

- Retrieval v6 уже собирал бандл единым пулом (`profile → recall → union → dedup → depletion → gate → MMR → rerank → assemble`) и возвращал `BundleResult { context, chunks, composition, counters, truncated, anchor, proxy }`. Рефакторинг переиспользует этот оркестратор (`src/features/retrieval/index.ts`, `retrieveBundle`) и меняет только шаги assemble, rerank, специй и proxy — новые шаги и таблицы не появляются.
- Сборка промпта generation уже делила текст на кодовые секции 00/01/08/09 и статику 02–07 из БД `PromptGenerationsFiles` (`buildSections`/`assemblePrompt` в `BodyGeneration/prompt/assemble.ts`). Роль секции 00 уже называла якорь главным источником — дубль текста якоря жил ниже, в секции 01 и в `bundle.context`.
- Cleaner (шаг G2) уже работал только с телом секции 01 и получал заключение EvalKit (`metrics` + `reasoning`). До рефакторинга ему приходилось вырезать второй дубль якоря мягкой чисткой; после рефакторинга дубля в сборке нет, и микропромпт cleaner синхронизирован под единственный якорь.
- Единый скоринг специй уже существовал: `score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh` (`blendScore` в `lib/rrf.ts`; `W_REL=0.6`, `W_PRIOR=0.25`, `W_FRESH=0.15`). Прямое совпадение пилларов якорь↔кандидат уже учитывалось внутри `prior` — новый сигнал схемы надстроен поверх score, чтобы не дублировать pillar.
- У `best` поля `sScheme`/`closingType`/`markers` заполняет отдельный LLM-проход чанкинга (`src/scripts/chunking/best/llm-validating/`); retrieval только читает их из БД. Привязка S-схем к пилларам: справочник захардкожен в `src/scripts/chunking/best/llm-validating/config.ts` (SCHEME_REFERENCE), где у каждой схемы S1–S15 указано «Когда: …».
- Proxy уже считался чистой функцией без сети и писался в `BundleResult.proxy`, `EvalRun.proxy` и файл-отчёт eval. Метрики покрытия фактами в proxy нет: `factCoverage` удалён полностью по решению владельца и как ненужный не возвращается.

## 3. Архитектура

```text
Retrieval (retrieveBundle)
├── Profile / Recall / Spices     — кандидаты и единый score
│   └── best: scoreSpice + bestSchemeModifier (п.7)
├── Dedup / Depletion / Gate / MMR — фильтры и diversity (без изменений)
├── Rerank (шаг 7)                 — slot-preserving + вето 0.25 (п.6)
├── Assemble (шаг 8)               — контекст, якорь одним блоком (п.5)
└── Proxy                          — perType + paragraphDup (п.12)

Generation (G1 assemble)
└── bundleSection (секция 01)      — Тема + Фактура-бандл, без повтора якоря (п.5)

Cleaner (G2, микропромпт из БД)
└── единственный якорь между маркерами; дубль сборки не чистит
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `retrieveBundle` | Оркестратор retrieval v6 | `BundleInput` → `BundleResult` | Вызывает шаги по порядку; считает `proxy` в конце |
| `assembleBundle` / `renderUnit` | Рендер контекста по ролям, caps и бюджет 50k | `AssembleParams` → `Omit<BundleResult,"proxy">` | Якорь рендерит `normalizeAnchorText` |
| `normalizeAnchorText` | Дедуп абзацев внутри якоря, срез обрывков с краёв | `string` → `string` | Вызывается только из `renderUnit(anchor)` |
| `rerankCore` | Rerank ядра (knowledge/case) + вето по `RERANK_MIN_SCORE` | `(anchorText, cands, deps?)` → отфильтрованный список | Вызывает `lib/rerank` через `withRetry` |
| `scoreSpice` / `bestSchemeModifier` | Единый score специи; для best — модификатор схемы | `(profile, chunk)` → `ScoredChunk` | Используется специями best/swipe/fact |
| `bundleSection` | Секция 01 промпта generation | `GenerationInput` → `PromptSection` | Кладет `bundle.context` как есть |
| `computeProxy` | Детерминированные метрики бандла | `chunks[]` → `ProxyMetrics` | Чистая функция, без БД/сети |

## 4. Реализация

### 4.1. Якорь: один главный источник (п.5)

Каноничное вхождение якоря живёт в retrieval, первым блоком `bundle.context`. Заголовок роли задаётся константой, а текст нормализуется перед рендером:

```ts
// src/features/retrieval/steps/assemble/assemble.config.ts
export const SECTION_HEADERS: Record<Role, string> = {
  anchor: "## ГЛАВНЫЙ ИСТОЧНИК — Якорь. Пост раскрывает якорь; всё ниже — вспомогательная фактура, не тема",
  donor: "## Фактура-донор",
  best: "## Эталон стиля (few-shot, копировать стиль и структуру, не содержание)",
  /* ... */
};
```

```ts
// src/features/retrieval/steps/assemble/assemble.ts
export function normalizeAnchorText(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.split(/\n\s*\n/)) {
    const p = raw.trim();
    if (!p) continue;
    const key = p.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(p);
  }
  let out = kept.join("\n\n");
  /* срез обрывков с краёв — только при строчной букве на стыке */
  return out;
}
```

Логика нормализации:

- текст делится на абзацы по пустым строкам; абзац выбрасывается только при точном повторе (ключ — абзац с нормализованными пробелами в нижнем регистре), уникальный текст сохраняется дословно;
- если текст начинается со строчной буквы и первое завершённое предложение находится позже начала, начало срезается до конца первого предложения; симметрично — хвост без завершённого предложения при строчной последней букве срезается до последнего завершённого. Если завершённых предложений нет, текст не трогается;
- логика никак не переписывает якорь и не суммирует near-dup — это остаётся работой cleaner по заключению eval.

В generation второе вхождение убрано: `bundleSection` больше не вставляет `anchor.profile.text`, а кладёт только тему и готовый `bundle.context`:

```ts
// src/features/generation/BodyGeneration/prompt/base/sections.ts
export function bundleSection(input: GenerationInput): PromptSection {
  const { bundle } = input;
  const anchor = bundle.anchor;
  const body = [
    anchor.profile.topic ? `Тема: ${anchor.profile.topic}` : "",
    "",
    "Фактура-бандл (доноры, факты, эталоны, морф-шаблоны, язык аудитории):",
    bundle.context,
    bundle.truncated ? "\n[бандл обрезан по бюджету]" : "",
  ].filter(Boolean).join("\n");
  return { id: "01", header: SECTION_HEADERS["01"], source: "bundle", body };
}
```

Синхронно обновлён микропромпт cleaner (`Generation_Cleaner_Prompt`, файл в репозитории, целевая версия v9 после пересида в БД `PromptGenerationsFiles`): убрана инструкция «Якорь — мягкий режим»; якорь передаётся как read-only контекст (`anchorContext`) отдельно от редактируемой части бандла (`editableBundle` после `=== КОНЕЦ ЯКОРЯ ===`), `applyDiffBlocks` и `checkGuard` работают только по `editableBundle`, в `guard.ts` добавлена проверка неприкосновенности маркеров якоря, фильтрация URL/`[ID]`-тегов перед подсчётом `digits`/`numberTokens` и привязка `BLOCK_HEADER` к `[ID]`. В промпте зафиксированы строгие правила `SEARCH` под `applicator.ts` (регистр, кавычки, тире, markdown-экранирование, замена только первого вхождения) и смягчены правила для внутриблочного мусора (off-topic фрагменты из `EvalKit`, служебный мета-мусор, повторы при `noise = 2`). В коде `cleanPrompt` пустой diff при шуме eval (`noise ≤ 1 || coherence ≤ 1`) считается проваленной попыткой с повтором и явной причиной в следующей попытке; каждая попытка логируется (`rawLen`/`blocks`/`rejected`/`guardOk`).

### 4.2. Rerank: право вето 0.25 без backfill (п.6)

Порог вынесен в конфиг retrieval, рядом с остальными константами воронки:

```ts
// src/features/retrieval/config/retrieval.config.ts
export const RERANK_MIN_SCORE = 0.25;
export const BEST_SCHEME_BONUS = 0.05; // совместимая/несовместимая схема: ±BONUS, null — 0
```

`rerankCore` после получения hits сортирует их по `index`, затем делит цели на выживших и остальных:

```ts
// src/features/retrieval/steps/rerank/rerank.ts
export interface RerankDeps {
  enabled?: boolean;
  rerankFn?: typeof rerank;
  // Порог вето; по умолчанию RERANK_MIN_SCORE из конфига.
  minScore?: number;
}
```

```ts
// src/features/retrieval/steps/rerank/rerank.ts
const scoredAll = targets.map((c, i) => ({ c, s: byIndex.get(i) }));
const survived = scoredAll
  .filter((x): x is { c: ScoredChunk; s: number } => x.s !== undefined && x.s >= minScore)
  .sort((a, b) => b.s - a.s)
  .map(({ c, s }) => ({ ...c, score: s }));
const missing = scoredAll.filter((x) => x.s === undefined).map((x) => x.c);
const queue = [...survived, ...missing];
```

Поведение:

- вето: кандидаты ядра с `relevanceScore < minScore` (по умолчанию 0.25) выбрасываются; `score` у выживших заменяется на rerank-score, как раньше;
- **best/swipe в rerank НЕ участвуют** (правка по живому прогону CASE_0019): тематический cross-encoder по тексту якоря для них невалиден — все кандидаты слоя стиля получали < 0.25 и вырезались целиком, хотя как эталоны голоса были валидны; перезапись score дополнительно стирала prior/fresh/бонус схемы. Отбор best/swipe — MMR + `scoreSpice` (с модификатором схемы п.7) + caps в assemble;
- кандидаты без hit в ответе модели (`topN < targets.length`) не ветируются: они идут следом в исходном порядке со старым score — вето применяется только к явно оценённому мусору;
- освободившиеся слоты никем не добиваются: MMR-хвост в rerank не тащится, бандл может стать меньше. Это осознанное решение владельца: объём не цель, цель — убрать мусор;
- `fact` и `audience` в rerank не участвуют и не режутся порогом, взаимный порядок slot-preserving среди выживших сохраняется.

### 4.3. Best: мягкий плюс за совместимую схему (п.7)

Отбор `best` по-прежнему идёт через `scoreSpice` (косинус в `chunkSim`, единый бленд в `score`). Поверх добавляется модификатор только для типа `best`:

```ts
// src/features/retrieval/steps/spices/common.ts
export const SCHEME_PILLARS: Record<string, string[]> = {
  S1: ["HUMAN", "TRUST"],
  S2: ["TRUST", "METHOD"],
  S3: ["METHOD"],
  S4: ["PROOF", "TRUST"],
  /* ... S5–S14 по VOICE.md §7; S15 без пилларов — отсутствует намеренно */
};

export function bestSchemeModifier(profile: AnchorProfile, c: ScoredChunk): number {
  if (c.type !== "best" || !c.sScheme || profile.pillars.length === 0) return 0;
  const allowed = SCHEME_PILLARS[c.sScheme];
  if (!allowed) return 0;
  return allowed.some((p) => profile.pillars.includes(p)) ? BEST_SCHEME_BONUS : -BEST_SCHEME_BONUS;
}
```

```ts
// src/features/retrieval/steps/spices/common.ts
export function scoreSpice(profile: AnchorProfile, c: ScoredChunk): ScoredChunk {
  const chunkSim = semanticScore(profile, c);
  const base = blendScore(chunkSim, prior(profile, c), fresh(c));
  const score = c.type === "best" ? Math.max(0, Math.min(1, base + bestSchemeModifier(profile, c))) : base;
  return { ...c, chunkSim, score };
}
```

Ключевые свойства:

- модификатор применяется только к `score`, не к `rel`/`chunkSim`: единый гейт на `rel` (шаг 5) и MMR-floor проходят как раньше;
- бонус `0.05` меньше максимального вклада `fresh` (`W_FRESH=0.15`): сильный по теме, но несовместимый по схеме эталон не вылетает, а лишь опускается ниже совместимых конкурентов. Жёсткого фильтра нет — для METHOD совместимых схем всего 8 известных из 64, пул слишком мал для отсечения;
- прямой pillar якорь↔best продолжает считаться внутри `prior` — сигнал не дублируется. У якорей `sScheme` всегда null, поэтому прежняя ветка `matchScheme` для best была мертва; карта VOICE.md добавляет отсутствующий структурный сигнал через пиллар якоря;
- `sScheme = null` у части best и S15 без пилларов дают нейтральный модификатор 0.

### 4.4. Proxy: perType и параграф-уровень (п.12)

`ProxyMetrics` расширен, но `typeCoverage` и `nearDupSurvived` сохранены для совместимости с существующими читателями (eval-отчёт, `EvalRun.proxy`, UI бандла):

```ts
// src/features/retrieval/types/retrieval.types.ts
export interface ProxyMetrics {
  typeCoverage: number; // число различных не-anchor типов в бандле
  perType: Record<ChunkType, number>; // счётчики по каждому типу (не сатурируется, в отличие от typeCoverage)
  nearDupSurvived: number; // сколько пар > DEDUP_TAU осталось (после дедупа ≈ 0)
  paragraphDupSurvived: number; // пары с общим абзацем (token-Jaccard > TEXT_DEDUP_TAU), пропущенным embedding-дедупом
}
```

`computeProxy` остаётся чистой функцией одного аргумента — финального пула после rerank:

```ts
// src/features/retrieval/eval/proxy.ts
export function computeProxy(
  bundleChunks: Array<{ type: string; embedding?: number[] | null; text?: string }>,
): ProxyMetrics {
  const chunks = bundleChunks as ScoredChunk[];
  return {
    typeCoverage: typeCoverage(bundleChunks),
    perType: perType(bundleChunks),
    nearDupSurvived: nearDupSurvived(chunks),
    paragraphDupSurvived: paragraphDupSurvived(chunks),
  };
}
```

- `perType` считает каждый из шести типов отдельно и не сатурируется: `typeCoverage=5` больше не маскирует пустой слой (например, `case=0` при полном наборе остальных);
- `paragraphDupSurvived` идёт параграф-уровень: тексты режутся по пустым строкам, токены абзацев считаются один раз на чанк (локальный кэш на прогон proxy), и пара чанков считается дублем, если есть абзацы с token-Jaccard выше `TEXT_DEDUP_TAU` (0.9). Это ловит общий абзац между длинными чанками, который embedding-метрика пропускает;
- метрики покрытия фактами в proxy нет: `factCoverage` удалён полностью по решению владельца (тип, конфиг, функция, UI и тесты убраны вместе). Возвращать её без отдельного решения не следует;
- полный trace по 8 стадиям уже писался в `EvalRun` и файл-отчёт eval до рефакторинга — в этой части поведение не менялось.

Proxy по-прежнему считается в `retrieveBundle` по финальному пулу `reranked` (уже после caps/budget assemble он не пересчитывается — известный остаток, зафиксирован в плане).

API и данные: миграций схемы нет. `BundleResult.proxy` пишется в существующие Json-колонки `RetrievalBundle.proxy` и `EvalRun.proxy`; форма Json расширена новыми полями, старые строки не переписываются. Микропромпт cleaner в БД обновлён точечным пересидом с бампом `fileVersion` (v5 → v7 с учётом последующего ослабления), текст БД совпадает с файлом в репозитории.

## 5. Потоки данных

Основной поток одного прогона pipeline:

```text
runPipeline
    ↓ pickAnchor → createPipelineRun
retrieveBundle(profile)
    ↓ recallCore + collectSpices (scoreSpice: best получает модификатор схемы)
    ↓ union → dedup → depletion → gate(rel) → MMR
    ↓ rerankCore: вето < 0.25 без backfill (fact/audience не участвуют)
    ↓ assembleBundle: якорь одним блоком с маркерами + normalizeAnchorText
    ↓ proxy = computeProxy(reranked)  →  BundleResult.proxy → EvalRun / RetrievalBundle
evalRetrieve(force)                 → metrics + reasoning (без изменений)
    ↓
runGeneration → G1 buildSections
    ↓ секция 01: Тема + bundle.context (якорь внутри, без второго вхождения)
    ↓ G2 cleaner: только тело 01 + EvalContext, микропромпт v6
G3–G7 без изменений
```

## 6. Граничные случаи и обработка ошибок

- **Вето rerank при частичном ответе.** Если модель вернула hits меньше, чем `targets` (`topN`/`RERANK_OUT`), кандидаты без hit не отбрасываются, а сохраняют прежний порядок и score после выживших. Отказ rerank-сервиса целиком (`withRetry` исчерпан) — degrade на исходный MMR-порядок без вето, как раньше; бандл не рушится.
- **Пустой результат после вето.** Если все rerank-кандидаты ниже порога, в бандле остаются только `fact`/`audience` и якорь. Это допустимое поведение по решению владельца (объём не цель); assemble caps и бюджет применяются к оставшемуся пулу как обычно.
- **Якорь без завершённых предложений или полностью повторяющийся.** `normalizeAnchorText` не трогает текст, если ни одного завершённого предложения нет; полностью повторяющийся якорь схлопывается до одного абзаца. Пустой вход даёт пустую строку между маркерами — сборка секции при этом не падает.
- **Best без схемы или якорь без пилларов.** Модификатор равен 0: отбор идёт по прежнему score. Неизвестный код схемы (вне S1–S14 карты) также нейтрален.
- **Старые данные proxy.** Строки `EvalRun`/`RetrievalBundle`, записанные до расширения, не имеют новых полей — читатели, ожидающие `perType`/`paragraphDupSurvived`, должны учитывать отсутствие полей у исторических строк.
- **Cleaner со старым микропромптом.** Прогоны, собранные до пересида v6, использовали прежний текст с инструкцией про второй дубль; новые прогоны читают v6 из БД на каждый вызов G2.
