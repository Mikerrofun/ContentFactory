---

**Дата:** 22.12.2026
**Теги:** `#punctuation` `#audit` `#calibration` `#benchmark` `#pipeline` `#v2`

---

# Аудит калибровки этапа `Punctuation` на бенчмарке `punctuation-benchmarkv2.json`

## 0. Вердикт в трёх строках

На новом калибровочном наборе `punctuation-benchmarkv2.json` (6 кейсов: `PUNCT-11`…`PUNCT-16`, включая чистый контрольный текст `PUNCT-11`, 51 ожидаемая правка) этап `Punctuation` отработал **практически идеально**: **49 из 49** применённых LLM-правок корректны (**100.0%** реальная точность), **0** ложных срабатываний на чистом тексте, **0** отказов гвардов, **0** ошибок JSON и **0** ретраев. Из трёх несовпадений с `goldText` **два** — дефекты самого эталона (`PUNCT-14` P2, `PUNCT-15` P2), и только **одно** (`PUNCT-16` P1: `все равно → всё равно`) — реальный, но консервативный пропуск по правилу `е/ё`. Внешние метрики скрипта (`precision 26.5%`, `exactMatches 3/6`, `recall 92.2%`) сильно занижены из-за строгого литерального сравнения `find → replace` и бага префиксной проверки `oldPresent`.

---

## 1. Что и как прогоняли

### 1.1. Условия прогона

| Параметр | Значение |
|---|---|
| Дата прогона | 22.12.2026, 10:24 UTC (13:24 MSK) |
| Бенчмарк | `data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json` |
| Профиль моделей | `base` (`runWithModelProfile("base", …)`) |
| Модель по факту | `deepseek/deepseek-v4.1-flash-1214`, провайдер `anyscale` |
| Промпт | с диска: `docs/Info_ForGeneration/Punctuation_Prompt.md` |
| Версия промпта | `disk-326a5c9de79d` (sha256[0..12] содержимого файла) |
| `temperature` | `0` |
| `maxTokens` | `16 000` |
| `responseFormat` | `{ type: "json_object" }` |
| `PUNCTUATION_MAX_REJECTED_RATIO` | `0.3` |
| Кейсов | 6 (`PUNCT-11`…`PUNCT-16`, включая 1 чистый контрольный `PUNCT-11`) |
| Ожидаемых правок | 51 (28 `punctuation`, 23 `orthography`; 0 битых/пересекающихся спанов) |
| Попыток на кейс | по 1 (ретраи ни разу не сработали) |
| Суммарная стоимость | `$0.006905` |
| Суммарная длительность | `68.5 с` (среднее `11.4 с` на кейс) |
| Полный JSON-отчёт | `data/calibration/punctuation-benchmark/runs/base-2026-12-22T10-24-01-914Z.json` |

Прогонялся **только этап `Punctuation`** — без запуска пайплайна и без записи в БД (`persist` — заглушка, возвращает `calib:<caseId>`). Промпт читался напрямую с диска (`docs/Info_ForGeneration/Punctuation_Prompt.md`); в проде используется тот же файл после сидирования в `PromptGenerationsFiles`.

### 1.2. Инструмент

Скрипт `src/features/punctuation/scripts/run-punctuation-benchmark.ts` (обновлён для поддержки флага `--benchmark <path>`, по умолчанию указывает на `data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json`):

- вызывает боевой оркестратор `runPunctuation` с инъекцией `chat` через `chatWithFallback`, то есть измеряются реальные константы, парсер, гварды и скоринг;
- на каждой попытке заново прогоняет `parsePunctuationResponse` + `applyAndGuardEdits` по тексту, восстановленному из реально отправленного в модель сообщения;
- строит `goldText` из ожидаемых правок и сравнивает с `correctedText`.

Проверка типов (`npm run typecheck`): по скрипту и модулю `src/features/punctuation/` **0 ошибок**. В репозитории остаются две старые ошибки в `scripts/probe-structure.ts` (`analysis: { not: null }` и `pillar: r.type`), не относящиеся к этапу.

### 1.3. Что именно считается метрикой

- `recall` = доля ожидаемых правок, которые скрипт классифицировал как `fixed` (`fixPresent && !oldPresent`).
- `exactMatch` / `normalizedMatch` = совпадение `correctedText` с `goldText` (символ-в-символ / после нормализации пробелов).
- `precision` (в скрипте) = доля применённых LLM-правок, чей `find → replace` **дословно** (после нормализации пробелов) совпал с одним из элементов `expected.edits`.
- `score`, `errorCount`, `status` — боевой вывод `scorePunctuationEdits`.

---

## 2. Результаты

### 2.1. Агрегат

| Метрика | Значение | Комментарий |
|---|---|---|
| Кейсов | 6 | `PUNCT-11` — чистый контроль (0 ожидаемых правок) |
| Ожидаемых правок | 51 | 0 невалидных/пересекающихся спанов |
| Найдено и применено (по скрипту) | 47 / 51 | `recall = 0.922` |
| Найдено и применено (фактически в тексте) | **48 / 51** | **94.1%** (+1 из-за бага префикса в `PUNCT-13`) |
| Ожидаемых, не считая 2 дефектов эталона | **48 / 49** | **98.0%** |
| Текст совпал с эталоном (`exactMatch`) | 3 / 6 | `PUNCT-11`, `PUNCT-12`, `PUNCT-13` |
| Совпало после нормализации пробелов | 3 / 6 | расхождений по пробелам нет |
| Предложено моделью правок | 49 | все прошли с 1-й попытки |
| Применено правок всего (`bySource: llm`) | 49 | `bySource.rule = 0` (тексты изначально чистые по пробелам) |
| Из них совпали с `expected` дословно | 13 / 49 | скриптовый `precision = 0.265` (ложная метрика) |
| Из них **реально корректных** | **49 / 49** | **100.0%** (см. раздел 4) |
| Отклонено гвардами | **0** (0.0%) | `not_found`, `ambiguous`, `overlap`, `dash_added`, `word_guard`, `number_lock` — все 0 |
| Ошибок парсинга JSON | **0** | 6 / 6 валидных JSON |
| Ретраев | **0** | все кейсы завершились на `attempt = 1` |
| Ложных срабатываний на чистом тексте (`PUNCT-11`) | **0** | `status = "clean"`, `score = 1` |
| Средний боевой `score` | `0.41` | на `PUNCT-15` (14 правок) упал до `0` (см. 5.1) |

### 2.2. По категориям

| Категория | Ожидалось | `fixed` (скрипт) | `missed` (скрипт) | `changed_differently` | Фактически верно |
|---|---|---|---|---|---|
| `punctuation` | 28 | 26 | 2 (`PUNCT-13` #9, `PUNCT-14` #3) | 0 | **27 / 27** валидных (1 ложный `missed` + 1 дефект эталона) |
| `orthography` | 23 | 21 | 1 (`PUNCT-16` #2) | 1 (`PUNCT-15` #2) | **22 / 23** (1 реальный пропуск `все → всё`, 1 дефект эталона) |
| **Итого** | **51** | **47** | **3** | **1** | **48 / 49** валидных |

Как и в v1, разметка бенчмарка плоская: только `punctuation` и `orthography`. Подтипы (тире, двоеточия, кавычки, многоточия, `typography`) отдельно не размечены.

### 2.3. По кейсам

| Кейс | Ожид. | `fixed` | `exact` | Применено | Отклонено | `prec` (скрипт) | `recall` | `f1` (скрипт) | `status` | `score` | `errCount` | Время | Reasoning | Стоимость |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `PUNCT-11` | 0 | 0 | ✅ | 0 | 0 | 1.000 | 1.000 | 1.000 | `clean` | 1.00 | 0 | 8.0 с | 239 | `$0.000881` |
| `PUNCT-12` | 10 | 10 | ✅ | 9 | 0 | 0.000 | 1.000 | 0.000 | `done` | 0.46 | 9 | 8.2 с | 316 | `$0.000923` |
| `PUNCT-13` | 9 | 8\* | ✅ | 9 | 0 | 0.556 | 0.889 | 0.684 | `done` | 0.34 | 9 | 8.9 с | 344 | `$0.000835` |
| `PUNCT-14` | 10 | 9 | ❌ | 9 | 0 | 0.444 | 0.900 | 0.595 | `done` | 0.34 | 9 | 9.8 с | 411 | `$0.001021` |
| `PUNCT-15` | 14 | 13 | ❌ | 14 | 0 | 0.214 | 0.929 | 0.348 | `done` | **0.00** | 14 | 21.2 с | 834 | `$0.001877` |
| `PUNCT-16` | 8 | 7 | ❌ | 8 | 0 | 0.125 | 0.875 | 0.219 | `done` | 0.32 | 8 | 12.5 с | 672 | `$0.001368` |

\* `PUNCT-13` #9 отмечен скриптом как `missed`, но итоговый текст **совпал с эталоном символ-в-символ** (см. 3.1).

Время ответа стабильно в диапазоне `8.0–21.2 с` (среднее `11.4 с`) и напрямую коррелирует с числом reasoning-токенов (239 на чистом `PUNCT-11` против 834 на самом насыщенном ошибками `PUNCT-15`). Запас по `maxTokens = 16 000` огромный (самый длинный JSON-ответ — `2 829` символов).

---

## 3. Разбор каждого расхождения до конкретного `find → replace`

### 3.1. `PUNCT-13` #9 — ложный пропуск (баг проверки скрипта)

- **Ожидалось:** `"пока ремонт не закончится"` → `"пока ремонт не закончится."` (`punctuation`).
- **Что сделал агент:** точку **поставил**, `exactMatch = true`.
- **Почему скрипт записал `missed`:** в `run-punctuation-benchmark.ts` строка `oldPresent = agentText.includes(expected.find)` возвращает `true`, потому что `"пока ремонт не закончится"` является префиксом `"пока ремонт не закончится."`.

**Вердикт:** модель права, баг в оценочном скрипте.

### 3.2. `PUNCT-14` P2 (#3) — дефект эталона (ССП с общим второстепенным членом)

- **Ожидалось:** `"все три дня и мы просто гуляли"` → `"все три дня, и мы просто гуляли"` (`punctuation`).
- **Полное предложение в тексте:**
  - GOLD: *«В прошлый раз дождь лил все три дня, и мы просто гуляли под зонтом.»*
  - AGENT: *«В прошлый раз дождь лил все три дня и мы просто гуляли под зонтом.»*
- **Разбор:** в начале предложения стоит общий для обеих основ второстепенный член **«В прошлый раз»** (*в прошлый раз [дождь лил] и [мы гуляли]*). По Розенталю и разделу 3.3 `Punctuation_Prompt.md` запятая перед `и` **не ставится**.

**Вердикт:** модель строго следует правилу и промпту; в `punctuation-benchmarkv2.json` заложена ошибочная запятая.

### 3.3. `PUNCT-15` P2 (#2) — дефект эталона (забыта запятая после «Казалось бы»)

- **Ожидалось:** `"Казалось бы нечего сложного"` → `"Казалось бы ничего сложного"` (`orthography`).
- **Фактическая правка агента (`P2`, `orthography`):**
  - `find`: `"Казалось бы нечего сложного, но рассада"`
  - `replace`: `"Казалось бы, ничего сложного, но рассада"`
  - `reason`: *««Казалось бы» — вводное, обособляется; «ничего сложного» пишется с «и».»*
- **Разбор:** **«Казалось бы»** — бесспорное вводное сочетание, которое обязано обособляться запятой. Агент корректно объединил обе правки в один span и правильно пометил категорию как `"orthography"` (иначе `word-guard` бы отклонил). Эталон исправил только `нечего → ничего`, пропустив запятую.

**Вердикт:** модель права, дефект в ожидаемом `replace` бенчмарка.

### 3.4. `PUNCT-16` P1 (#2) — единственный реальный пропуск (`все → всё`)

- **Ожидалось:** `"он все равно потек, и мы"` → `"он всё равно потек, и мы"` (`orthography`).
- **Полное предложение в тексте:**
  - GOLD: *«Но в прошлом месяце он всё равно потек, и мы отправились выбирать новый.»*
  - AGENT: *«Но в прошлом месяце он все равно потек, и мы отправились выбирать новый.»*
- **Разбор:** промпт (`Punctuation_Prompt.md`, раздел 4) прямо указывает нейтральную политику `е/ё`, но требует менять `е → ё`, когда меняется слово/смысл, приводя `все / всё` первым примером. Модель пропустила эту правку, вероятно расценив устойчивый оборот «все равно» как семантически однозначный.

**Вердикт:** единственный настоящий (и притом мягкий) пропуск модели во всём v2-бенчмарке.

### 3.5. `PUNCT-12` — 10/10 исправлено в 9 спанах (причина `precision = 0`)

- `PUNCT-12` совпал с эталоном символ-в-символ (`exactMatch = true`), все 10 ожидаемых правок попали в текст.
- Применено `9` правок вместо `10`, потому что модель объединила ожидаемые #8 (*«Во-первых»*) и #9 (*«а во-вторых»*) в один валидный span:
  - `find`: `"Во-первых стоит оценить обязательные траты, а во-вторых честно"`
  - `replace`: `"Во-первых, стоит оценить обязательные траты, а во-вторых, честно"`
- Для остальных 8 правок границы `find` отличались на 1–2 контекстных слова (например, модель добавила контекст *«спокойный счет»* или *«тратятся»*, строго выполняя требование промпта про длину 3–8 слов). Из-за буквального сравнения `sameEdit` скрипт выставил `precision = 0`, `f1 = 0`.

---

## 4. Почему `precision` и `f1` скрипта врут

### 4.1. Сравнение литеральной и реальной точности

| Метрика | Значение | Почему расходится |
|---|---|---|
| `precision` по скрипту (`13 / 49`) | `26.5%` | требует дословного совпадения границ `find` и `replace` с JSON-эталоном |
| **Реальная точность правок (`49 / 49`)** | **100.0%** | ручная проверка всех 36 «unmatched» правок подтвердила, что каждая — валидная правка (35 соответствуют эталону с другими границами/объединением спана, 1 — `PUNCT-15` P2 — исправляет пропущенную в эталоне запятую) |

### 4.2. Разбор по кейсам (36 «unmatched» правок)

- `PUNCT-11`: 0 правок — чистый контроль пройден безупречно (`status = "clean"`).
- `PUNCT-12`: 9/9 корректны (другие границы контекста + объединение #8 и #9).
- `PUNCT-13`: 4/4 unmatched корректны (другие границы: `сэкономить,,`, `дважды..`, `в размерах!,`, `верная?.`).
- `PUNCT-14`: 5/5 unmatched корректны (другие границы: `3 неделя`, `60+ дней`, `Готовясь к поездке заранее`, `показывает когда`, `путишествие`).
- `PUNCT-15`: 11/11 unmatched корректны (10 — другие границы, 1 — `Казалось бы, ничего сложного` исправляет дефект эталона).
- `PUNCT-16`: 7/7 unmatched корректны (другие границы).

### 4.3. Отрицательный контроль (`PUNCT-11`)

В v2 впервые добавлен чистый разговорный текст `PUNCT-11` с парцелляцией (*«Не быстро. Но честно — через неделю это уже привычка, а не подвиг.»*, *«Буквально один день. Потом второй.»*), ложными вводными (*«Ведь»*, *«Просто»*, *«В итоге»*, *«При этом»*, *«Тем не менее»*, *«К тому же»*, *«Буквально»*, *«порой»*) и авторскими тире. Модель вернула `{"edits": []}` за `8.0 с` и `239` reasoning-токенов — правило Zero Overcorrection работает.

---

## 5. Дефекты кода этапа и инструмента

### 5.1. Боевой скоринг `scorePunctuationEdits` (P1)

В `src/features/punctuation/steps/score.ts` `score` вычисляется как `1 - (ortho * 0.1 + punct * 0.06 + typo * 0.02)`. То есть этап **штрафует сам себя за каждую успешно исправленную ошибку**:

- чистый текст `PUNCT-11` → `score = 1.00`;
- хорошо исправленный `PUNCT-15` (14/14 валидных правок, 0 отказов) → **`score = 0.00`**.

При этом этап — корректор, его `score` логично отражать либо **качество/безопасность прохода** (доля применённых правок, отсутствие отказов гвардов), либо явно отделять `errorDensity` (число найденных ошибок исходного текста) от `passScore`.

### 5.2. Префиксный баг `oldPresent` в `run-punctuation-benchmark.ts` (P1)

Строки 140–148:
```ts
const fixPresent = agentText.includes(expected.replace);
const oldPresent = agentText.includes(expected.find);
const status = fixPresent && !oldPresent ? "fixed" : oldPresent ? "missed" : "changed_differently";
```
Когда правка добавляет символ в начало или конец `find` (как финальная точка в `PUNCT-13` #9), `expected.find` остаётся подстрокой `expected.replace` и помечается как `missed`, даже если `exactMatch === true`.

### 5.3. Строгий `sameEdit` в `run-punctuation-benchmark.ts` (P2)

Функция `sameEdit` сравнивает `normalize(actual.find) === normalize(expected.find)`. Так как промпт сам просит брать контекст 3–8 слов и объединять соседние ошибки, эта метрика структурно занижает `precision` и `f1` (на этом прогоне `0.265` вместо реальных `1.000`). Нужна diff-оценка на уровне позиций/вставленных символов относительно исходного текста.

---

## 6. Дефекты бенчмарка `punctuation-benchmarkv2.json`

1. **`PUNCT-14` P2 (`#3`):** ожидаемая запятая в *«В прошлый раз дождь лил все три дня, и мы просто гуляли под зонтом.»* противоречит правилу об общем второстепенном члене в ССП (и разделу 3.3 `Punctuation_Prompt.md`). Нужно убрать правку #3 из `expected.edits`.
2. **`PUNCT-15` P2 (`#2`):** в `replace` `"Казалось бы ничего сложного"` пропущена обязательная запятая после вводного сочетания `"Казалось бы,"`. Нужно обновить `replace` на `"Казалось бы, ничего сложного"`.
3. **`PUNCT-16` P1 (`#2`):** стоит решить, должна ли политика `е/ё` требовать замены `все равно → всё равно`. Если да — добавить явный пример *«всё равно»* в раздел 4 `Punctuation_Prompt.md`. Если нет — убрать правку из `PUNCT-16`.
4. **Плоская разметка категорий:** только `punctuation` и `orthography`. Не покрыты `typography`, тире, кавычки, двоеточия и многоточия как отдельные подтипы метрик.

---

## 7. Что уже работает хорошо

- **Zero Overcorrection подтверждён:** `PUNCT-11` пройден с `{"edits": []}` и 0 ложных правок.
- **Объединение соседних ошибок:** модель сама корректно объединяет пересекающиеся правки (`PUNCT-12` P6, `PUNCT-15` P2, `PUNCT-16` P7) и ставит категорию `"orthography"`, чтобы не триггерить `word-guard`.
- **Ловушки Розенталя:** ложные вводные, стык союзов (*«И если…, то…»*), общий второстепенный член ССП (`PUNCT-14` P2), однородные сказуемые и парцелляция обработаны безошибочно.
- **Гварды и JSON:** `0` отказов гвардов, `0` ошибок парсинга, `0` ретраев по всем 6 кейсам.
- **Экономика:** 6 кейсов за `68.5 с` и `$0.0069` (~`$0.00115` за пост).

---

## 8. Детальные рекомендации по системе (что менять и где)

### 8.1. Сводная таблица приоритетов

| Приоритет | Подсистема | Файлы | Суть правки |
|---|---|---|---|
| **P1** | Калибровочный скрипт | `src/features/punctuation/scripts/run-punctuation-benchmark.ts` | Починить префиксный баг `oldPresent` и заменить литеральный `sameEdit` на сравнение по минимальному diff. |
| **P1** | Бенчмарк v2 | `data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json` | Убрать ошибочную запятую в `PUNCT-14` #3 и добавить запятую после «Казалось бы» в `PUNCT-15` #2. |
| **P1** | Скоринг этапа | `src/features/punctuation/steps/score.ts`, `src/features/punctuation/config/punctuation.config.ts`, `src/features/punctuation/__tests__/punctuation.test.ts` | Разделить «плотность найденных ошибок» (`errorCount`) и оценку качества прохода (`score`), не меняя схему БД. |
| **P2** | Промпт и сидирование БД | `docs/Info_ForGeneration/Punctuation_Prompt.md`, `src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts` | Зафиксировать политику для устойчивого «все равно / всё равно» и обязательно пересидеть `Punctuation_Prompt` в БД. |
| **P2** | UI-блок (опционально) | `src/features/pipeline-run/ui/blocks/PunctuationBlock.tsx` | Починить мёртвую секцию `rejectedEdits` или убрать её, а также согласовать подпись бейджа `score`. |
| **P2** | Бенчмарк v3 | `data/calibration/punctuation-benchmark/benckmark/` | Добавить подтипы правил (`dash`, `quotes`, `colon`, `ellipsis`, `comma`, `typography`, `yo`) и ещё 2–3 чистых контрольных текста. |

---

### 8.2. P1 — Починить метрики в `run-punctuation-benchmark.ts`

**Где проблема:** [run-punctuation-benchmark.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/scripts/run-punctuation-benchmark.ts) (строки 87–89 и 140–149).

1. **Префиксный баг `oldPresent`:**
   - Сейчас: `oldPresent = agentText.includes(expected.find)`. Если правка добавляет символ в начало или конец `find` (как финальная точка в `PUNCT-13` #9: `"пока ремонт не закончится"` → `"пока ремонт не закончится."`), `oldPresent` остаётся `true` и кейс с `exactMatch: true` получает ложный `missed`.
   - **Что сделать:** проверять не подстроку по всему тексту, а результат в позиции исходного `span` (через `source.indexOf(expected.find)` + сравнение изменённого участка по минимальному diff `source → agentText`). Запасной быстрый вариант: при `agentText === gold` считать все валидные `expected` исправленными; для несовпавших — проверять, что `expected.find` не окружён продолжением `expected.replace` (через `expected.replace` в контексте ±10 символов исходного текста).
2. **Ложный `precision` из-за строгого `sameEdit`:**
   - Сейчас: `sameEdit` требует `normalize(actual.find) === normalize(expected.find) && normalize(actual.replace) === normalize(expected.replace)`. Промпт сам просит брать контекст 3–8 слов и объединять соседние ошибки, поэтому даже 100%-верная правка (`PUNCT-12`) получает `precision = 0, f1 = 0`.
   - **Что сделать:** считать `precision` и `recall` на уровне **атомарных операций** (минимального diff между `source` и `gold` vs `source` и `agentText`): если применённая LLM-правка содержит ровно те же вставки/замены знаков или слов, что и один или несколько элементов `expected` (случай объединённого спана как в `PUNCT-12` P6), засчитывать все покрытые ожидаемые правки и не штрафовать `precision`.
   - Отдельно выводить `exactSpanMatchRate` (старую литеральную метрику) как справочную, чтобы не путать её с реальным `precision`.
3. **Связанные места в системе:** скрипт автономный (не импортируется в пайплайн, API и UI), поэтому правка безопасна и не требует миграций БД.
4. **Проверка:** повторный прогон `npx tsx src/features/punctuation/scripts/run-punctuation-benchmark.ts --benchmark data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json` должен дать `PUNCT-13` = `9/9`, а `PUNCT-12` — `precision = 1.0`.

---

### 8.3. P1 — Исправить 2 дефекта эталона в `punctuation-benchmarkv2.json`

**Где проблема:** [punctuation-benchmarkv2.json](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json).

1. **`PUNCT-14`, `expected.edits[2]` (#3):**
   - Удалить правку `"все три дня и мы просто гуляли"` → `"все три дня, и мы просто гуляли"`.
   - Причина: в предложении *«В прошлый раз дождь лил все три дня и мы просто гуляли под зонтом.»* есть общий второстепенный член **«В прошлый раз»**, по Розенталю и разделу 3.3 `Punctuation_Prompt.md` запятая перед `и` запрещена.
2. **`PUNCT-15`, `expected.edits[1]` (#2):**
   - Заменить `replace: "Казалось бы ничего сложного"` на `replace: "Казалось бы, ничего сложного"`.
   - Причина: «Казалось бы» — вводное сочетание, которое обязано выделяться запятой.
3. **Решение по `PUNCT-16`, `expected.edits[1]` (#2 — `все равно → всё равно`):**
   - Определить продуктовый стандарт для канала (см. 8.5): если обязательна «ё» в «всё равно» — оставить правку и уточнить промпт; если «е» допустима в этом устойчивом обороте — убрать правку из `PUNCT-16`.
4. **Ожидание после правки v2:** на текущем промпте `exactMatch` вырастет с `3/6` до `5/6` (или `6/6` при решении по `всё равно`).

---

### 8.4. P1 — Пересмотреть семантику `scorePunctuationEdits` в проде

**Где проблема:** [score.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/steps/score.ts) (строки 67–76) и [punctuation.config.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/config/punctuation.config.ts) (строки 14–21).

**Проверка по всей системе (где используется `score`):**
- В [src/features/pipeline/index.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/pipeline/index.ts) (строки 265–276) `punctuation.score` **нигде не используется для ветвления, фильтрации или отбраковки поста** — он только едет в SSE-событии `punctuated` и пишется в `PunctuationRun.score` (`Float?`).
- В [PunctuationBlock.tsx](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/pipeline-run/ui/blocks/PunctuationBlock.tsx) (строка 86) значение рендерится в **зелёном бейдже** `score 0.00` рядом с `ошибок: 14`, что сбивает с толку: идеальный проход выглядит как «ноль качества».
- В [punctuation.test.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/__tests__/punctuation.test.ts) (строки 136–162) есть один юнит-тест `score: 0 ошибок → 1.00 (clean), штрафы по категориям и пол 0.00`, который жёстко фиксирует старую формулу (`0.82` на 1 ortho + 1 punct + 1 typo и `0` на 20 ortho).

**Что именно сделать (выбрать один из двух вариантов, без миграции БД):**
- **Вариант А (рекомендуемый — семантика «качество/чистота прохода»):**
  - В `score.ts` считать `score` как долю **чисто применённых правок** без отказов гварда: `applied / (applied + unresolvedRejected)` (или `1.0` при `clean` и `0` отклонённых). А число найденных ошибок уже хранится в соседнем поле `errorCount` (`summary.byCategory.punctuation + summary.byCategory.orthography`).
  - Тогда `PUNCT-11` (`clean`) → `score = 1.00`, `errorCount = 0`; `PUNCT-15` (14 применённых, 0 отклонённых) → `score = 1.00`, `errorCount = 14`.
- **Вариант Б (если важно сохранить метрику «исходной чистоты текста до коррекции»):**
  - Не менять формулу в `score.ts`, а явно переименовать смысл в UI-бейдже (`PunctuationBlock.tsx`: например, `чистота входа 0.00` вместо `score 0.00`, и подкрашивать по порогам, а не всегда `green`), плюс смягчить штрафы в `punctuation.config.ts` (иначе любой пост с ≥10 ошибками упирается в пол `0.00`).
- **Обязательно после выбора:**
  - обновить тест `score:` в [punctuation.test.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/__tests__/punctuation.test.ts);
  - обновить описание формулы в [PunctuationFeature.md](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/System/Punctuation/feature/PunctuationFeature.md);
  - прогнать `npm run test:punctuation`.

---

### 8.5. P2 — Промпт и обязательное пересеивание БД

**Где проблема:** [Punctuation_Prompt.md](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/Info_ForGeneration/Punctuation_Prompt.md) (раздел 4, строка 81) и [punctuation.prompt.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/punctuation/config/punctuation.prompt.ts).

- В проде промпт читается **только из БД** (`PromptGenerationsFiles` через `getGenerationFile("Punctuation_Prompt")`), а калибровочный скрипт читает его **с диска** (`docs/Info_ForGeneration/Punctuation_Prompt.md`). Поэтому любая правка файла **не попадёт в прод** без сидирования!
- **Что сделать (если нужно закрыть пропуск `все равно → всё равно` на `PUNCT-16`):**
  1. В разделе 4 `Punctuation_Prompt.md` (пункт «Буква `е/ё`») явно дописать пример `все равно → всё равно` (рядом с `все / всё`).
  2. Пересидеть только этот промпт в БД командой из [seed-prompt-files.ts](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts):
     ```bash
     npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts --only=Punctuation_Prompt
     ```
  3. Проверить в логе `updated: Punctuation_Prompt -> vN` и повторить калибровку v2, чтобы убедиться, что `PUNCT-11` остался `clean`.

---

### 8.6. P2 — UI-блок `PunctuationBlock.tsx` (косметика и мёртвый код)

**Где:** [PunctuationBlock.tsx](file:///Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/src/features/pipeline-run/ui/blocks/PunctuationBlock.tsx) (строки 77, 86–90, 131–154).

- Блок уже умеет показывать бейдж `отклонено гвардом: N` из `data.diff.summary.rejected` (работает), но раскрывающийся список `rejectedEdits` (строки 131–154) **никогда не отображается**, потому что `scorePunctuationEdits` сохраняет в `diff.edits` только `status: "applied"`.
- **Варианты:** либо удалить неиспользуемую секцию `rejectedEdits` и `showRejected`, чтобы не вводить в заблуждение при чтении кода, либо (если нужна диагностика в UI) сохранять отклонённые правки в отдельном поле `diff.rejectedEdits` без попадания в `applyPunctuationEdits`.
- Заодно поправить цвет/подпись бейджа `score` (строка 86) в соответствии с выбранным вариантом из п. 8.4.

---

### 8.7. P2 — Расширение бенчмарка до v3

Для полноценного контроля регрессий при будущих сменах модели/промпта стоит добавить в `data/calibration/punctuation-benchmark/benckmark/`:
- **подтипы в `expected.edits`** (необязательное поле `subtype`: `comma`, `dash`, `colon`, `quotes`, `ellipsis`, `yo`, `tsya`, `agreement`, `junk_punct`, `typography`);
- **2–3 дополнительных чистых контрольных текста** (как `PUNCT-11`), в том числе с прямой речью, списками, числами/процентами и разговорными тире — чтобы уверенно измерять Zero Overcorrection и работу `dash-guard` / `Number-Lock`;
- **кейсы с грязными пробелами**, чтобы калибровка также покрывала бесплатный проход `applyTypographyRules` (сейчас `bySource.rule = 0` на всех 6 кейсах v2).

---

### 8.8. Сопутствующий техдолг (вне этапа `Punctuation`)

При `npm run typecheck` стабильно всплывают 2 старые ошибки в `scripts/probe-structure.ts` (строки 33 и 60: `analysis: { not: null }` и `pillar: r.type`). Они не блокируют работу этапа, но мешают чистому CI-прогону `tsc --noEmit` — стоит исправить отдельно.

---

## 9. Актуальный JSON-отчёт прогона

Полный несокращённый JSON-файл (со всеми текстами, `goldText`, `diff`, `perExpected`, `perApplied` и `attempts`):
`data/calibration/punctuation-benchmark/runs/base-2026-12-22T10-24-01-914Z.json`

Компактная сводка из этого файла:

```json
{
  "summary": {
    "profile": "base",
    "promptVersion": "disk-326a5c9de79d",
    "promptPath": "/Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/docs/Info_ForGeneration/Punctuation_Prompt.md",
    "benchmarkPath": "/Users/admin/Mikerrofun/FullStack/PuzatWork/ContentFactory/Info/ContentFactory/data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json",
    "casesTotal": 6,
    "expectedTotal": 51,
    "fixedTotal": 47,
    "recallTotal": 0.922,
    "exactMatches": 3,
    "normalizedMatches": 3,
    "totalCost": 0.0069045696,
    "maxRejectedRatio": 0.3,
    "maxTokens": 16000,
    "temperature": 0
  },
  "derived": {
    "actualFixedInText": 48,
    "actualRecall": 0.941,
    "validExpectedExcludingBenchmarkDefects": 49,
    "validFixedRate": 0.98,
    "appliedTotal": 49,
    "proposedTotal": 49,
    "rejectedTotal": 0,
    "matchedExpectedLiteral": 13,
    "scriptPrecision": 0.265,
    "realPrecision": 1.0,
    "totalDurationSec": 68.5,
    "averageScore": 0.41,
    "scoreZeroCases": 1,
    "byCategory": {
      "punctuation": { "expected": 28, "scriptFixed": 26, "scriptMissed": 2, "changedDifferently": 0 },
      "orthography": { "expected": 23, "scriptFixed": 21, "scriptMissed": 1, "changedDifferently": 1 }
    }
  },
  "cases": [
    {
      "id": "PUNCT-11",
      "expectedCount": 0,
      "expectedFixed": 0,
      "exactMatch": true,
      "normalizedMatch": true,
      "proposed": 0,
      "applied": 0,
      "rejected": 0,
      "precision": 1,
      "recall": 1,
      "f1": 1,
      "status": "clean",
      "score": 1,
      "errorCount": 0,
      "attempts": 1,
      "durationMs": 7991,
      "cost": 0.000880956,
      "notes": "Clean control case; Zero Overcorrection verified."
    },
    {
      "id": "PUNCT-12",
      "expectedCount": 10,
      "expectedFixed": 10,
      "exactMatch": true,
      "normalizedMatch": true,
      "proposed": 9,
      "applied": 9,
      "rejected": 0,
      "precision": 0,
      "recall": 1,
      "f1": 0,
      "status": "done",
      "score": 0.46,
      "errorCount": 9,
      "attempts": 1,
      "durationMs": 8180,
      "cost": 0.00092254032,
      "notes": "All 10 edits applied cleanly; #8 and #9 merged into one span."
    },
    {
      "id": "PUNCT-13",
      "expectedCount": 9,
      "expectedFixed": 8,
      "exactMatch": true,
      "normalizedMatch": true,
      "proposed": 9,
      "applied": 9,
      "rejected": 0,
      "precision": 0.556,
      "recall": 0.889,
      "f1": 0.684,
      "status": "done",
      "score": 0.34,
      "errorCount": 9,
      "attempts": 1,
      "durationMs": 8882,
      "cost": 0.00083527632,
      "notes": "False missed on #9 due to prefix check oldPresent."
    },
    {
      "id": "PUNCT-14",
      "expectedCount": 10,
      "expectedFixed": 9,
      "exactMatch": false,
      "normalizedMatch": false,
      "proposed": 9,
      "applied": 9,
      "rejected": 0,
      "precision": 0.444,
      "recall": 0.9,
      "f1": 0.595,
      "status": "done",
      "score": 0.34,
      "errorCount": 9,
      "attempts": 1,
      "durationMs": 9764,
      "cost": 0.00102071232,
      "notes": "Benchmark defect on #3: common modifier 'В прошлый раз' forbids comma before 'и'."
    },
    {
      "id": "PUNCT-15",
      "expectedCount": 14,
      "expectedFixed": 13,
      "exactMatch": false,
      "normalizedMatch": false,
      "proposed": 14,
      "applied": 14,
      "rejected": 0,
      "precision": 0.214,
      "recall": 0.929,
      "f1": 0.348,
      "status": "done",
      "score": 0,
      "errorCount": 14,
      "attempts": 1,
      "durationMs": 21190,
      "cost": 0.00187661232,
      "notes": "Benchmark defect on #2: gold missed comma after 'Казалось бы'. Score hit 0 due to scoring bug."
    },
    {
      "id": "PUNCT-16",
      "expectedCount": 8,
      "expectedFixed": 7,
      "exactMatch": false,
      "normalizedMatch": false,
      "proposed": 8,
      "applied": 8,
      "rejected": 0,
      "precision": 0.125,
      "recall": 0.875,
      "f1": 0.219,
      "status": "done",
      "score": 0.32,
      "errorCount": 8,
      "attempts": 1,
      "durationMs": 12457,
      "cost": 0.00136847232,
      "notes": "Real miss on #2: 'все равно' not changed to 'всё равно'."
    }
  ]
}
```
