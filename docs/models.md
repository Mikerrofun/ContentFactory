# Модели и провайдеры OpenRouter

Единый справочник: какие модели использует проект, для каких задач и через каких
провайдеров OpenRouter. Источник правды в коде — `src/config/model-registry.ts`
(реестр «случаев» → primary + fallback, у каждой модели перечислены провайдеры). Менять
модели/провайдеров нужно там, а затем обновлять эту страницу.

## Как это работает

- **Primary — рабочая модель кейса** (per-task), с перечисленными провайдерами:
  наш транспорт (`runProviderFallback`, `src/shared/lib/net/provider-fallback.ts`)
  шлёт запросы по одному провайдеру с `"provider": { "order": [<один слаг>], "allow_fallbacks": false }`.
  `allow_fallbacks: false` → **на дорогих провайдеров не уводит**.
- **Умная смена провайдера (15.12.2026):** если провайдер вернул пустой ответ,
  HTTP 200 с не-JSON текстом или транспортную ошибку — пробуем **следующего
  провайдера той же модели**, а не повторяем того же провайдера и не уходим сразу
  на следующую модель. Только после всех провайдеров модели включается
  существующая цепочка **Fallback / Fallback 2** (DeepSeek 1214 / DeepSeek 1017 / Inkling / GLM).
  Ретраи `withRetry` внутри провайдера — только на retryable HTTP/сетевых ошибках.
- Обёртки-клиенты (3 шт.) прокидывают `provider` в тело запроса:
  - `src/features/generation/BodyGeneration/lib/openrouter.ts` (генерация, cleaner, title)
  - `src/scripts/chunking/lib/llm/openrouter.ts` (LLM-заполнение чанков)
  - `src/features/retrieval/eval/llm.ts` (retrieval-eval judge)

## Кейсы (реестр `MODEL_REGISTRY`)

| Кейс | Где | Primary | Fallback | Fallback 2 |
|---|---|---|---|---|
| `chunking` | LLM-заполнение полей чанков | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `retrieve` | Retrieval-eval judge (EVALKIT) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `generation` | Генерация тела | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `cleaner` | Cleaner (diff-агент промпта) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `title` | Генерация заголовков | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `analyst` | Главный аналитик валидации (паспорт текста) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `groundedness` | Чекер groundedness валидации (сверка текста с бандлом) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `groundedness_ensemble_b` | Слот B (Прогон 2) только для `groundedness` (с бандлом) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `compliance` | Чекер compliance валидации (красные линии формулировок, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `voice_tone` | Чекер voice_tone валидации (тон и разговорность, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `ai_tells` | Чекер ai_tells валидации (признаки машинного письма, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `structure` | Чекер structure валидации (структурная целостность хода мысли, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `validation_ensemble_b` | Слот B (Прогон 2) x2-ансамбля всех 5 чекеров валидации | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `synthesizer` | Агент-синтезатор валидации (сводка всех 5 чекеров в `ValidationRun.summary`) | `deepseek/deepseek-v4.1-flash-1214` (`relace/fp4`, `deepinfra/fp8`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |

> Кейс `compliance` заведён 14.12.2026 при реализации чекера (отдельный кейс по решению владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017; смена модели независимо от groundedness; см. `System/Validation/SubAgents/ComplianceAgent/ComplianceFeature.md`). Живых прогонов compliance пока не было; живые прогоны 14.12.2026 аналитик/groundedness фиксировали историчные модели (`thinkingmachines/inkling-2-small`, `deepseek/deepseek-v4.1-flash-1017`) — сверять по `ValidationRun.analysis[].model` / `checks[].model`.

> Кейс `voice_tone` заведён при реализации чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance; смена модели независимо). Живых прогонов voice_tone пока не было.

> Кейс `ai_tells` заведён при реализации четвёртого чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance/voice_tone; смена модели независимо). Промт чекера уже в БД (`ValidationFiles`, v3, пересид 15.12.2026); живые прогоны 15.12.2026 выполнялись на primary `deepseek/deepseek-v4.1-flash-1214` (3 поста: score 1.0 и два по 0.68 с находками М02/М04/М10/М19 — см. `AiTellsFeature.md` §9).

> Кейс `structure` заведён при реализации пятого чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance/voice_tone/ai_tells; смена модели независимо). Лимит вывода чекера — 64000 токенов (`STRUCTURE_MAX_TOKENS`, указание владельца 16.12.2026), у соседних чекеров — 32000. Промт чекера в БД пока не засижен (строка в сиде есть, сид — по команде владельца); живых прогонов ещё не было.

> Кейс `synthesizer` заведён при реализации агента-синтезатора (16.12.2026): primary — DeepSeek 1214, fallback — DeepSeek 1017, fallback2 — GLM 5.3 Flash (`temperature: 0`, `response_format: { type: "json_object" }`, `SYNTHESIZER_MAX_TOKENS = 128000`). Промпт `Validation_Synthesizer_Prompt` сидится в `ValidationFiles` без `Validation_SubAgents_Base_Prompt`.

> У всех моделей `allow_fallbacks: false`.

## Вне реестра: `/api/summarize` (микро-summary для фронта)

Роут `src/app/api/summarize/route.ts` (краткое summary justification судьи в блоке Judge на
фронте) **намеренно отвязан** от реестра моделей и генерации: модель и провайдер прибиты
хардкодом прямо в роуте, чтобы правки `MODEL_REGISTRY` не влияли на фронт-фичу.

- Модель: `z-ai/glm-5.3-flash`, провайдер `wafer/us` → `relace/fp4` (`allow_fallbacks:false`).
- `temperature 0`, `max_tokens 200`, вход обрезается до 6000 символов, `AbortSignal.timeout(30s)`.
- Stateless: в БД ничего не пишет, ключ `OPENROUTER_API_KEY` только на сервере.

## Модели и цены (OpenRouter, на 15.12.2026)

Цены за 1M токенов (вход / выход). Провайдеры — точные слаги для `provider.order`.

### `deepseek/deepseek-v4.1-flash-1214` — DeepSeek V4.1 Flash 1214 (primary: generation/title/cleaner/analyst/retrieve/groundedness/compliance/voice_tone/ai_tells/structure)
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Relace (`relace/fp4`, обычный tier) — **прибитый маршрут №1** | $0.08 | $0.10 | $0.006 | ~184 tok/s | 100% |
| DeepInfra (`deepinfra/fp8`) — **прибитый маршрут №2, фолбэк** (live-цена со скидкой 51%) | $0.098 | $0.294 | $0.00294 | ~86 tok/s | 100% |

Контекст 1M (max completion: DeepInfra 393 216, Relace 943 718). Маршрут `relace/prime` убран решением владельца 15.12.2026. Обновление 14.12.2026 позиционируется под coding/computer-use агентов (параллельные вызовы инструментов, меньше времени на многошаговых задачах при схожей длине выхода); публичного прироста по чтению длинного текста/JSON не заявлено — поэтому массовая экстракция (`chunking`) осталась на 1017.

### `thinkingmachines/inkling-2-small` — Inkling 2 Small (analyst fallback)
| Провайдер (слаг) | Вход | Выход | Контекст |
|---|---|---|---|
| Prime Intellect Flex (`primeintellect/flex`) | $0.075 | $0.25 | 1M (max completion 943718) |
| Prime Intellect (`primeintellect/fp4`) | $0.15 | $0.50 | 1M |

### `z-ai/glm-5.3-flash` — GLM 5.3 Flash
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Wafer (`wafer/us`) | $0.042 | $0.184 | $0.041 | ~157 tok/s | 99.7% |
| Relace (`relace/fp4`) | $0.0356 | $0.0815 | $0.03 | ниже | ~96% |
| Pareto (`pareto-inference/nvfp4`) | $0.0375 | $0.125 | $0.0075 | средняя | 100% |

### `deepseek/deepseek-v4.1-flash-1017` — DeepSeek V4.1 Flash 1017 (primary: chunking; fallback у generation/title/analyst/compliance/voice_tone/ai_tells/structure)
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Sail Research (`sail-research`) — основной прибитый маршрут (в реестре слаг указан без суффикса; фактический эндпоинт OpenRouter — `sail-research/fp4/us`) | $0.026 | $0.26 | $0.0013 | ~99–113 tok/s | 100% |
| Cohere (`cohere`) — второй прибитый маршрут | $0.045 | $0.27 | $0.0025 | ~101 tok/s | 100% |
| Tenstorrent (`tenstorrent`) — не прибит | $0.051 | $0.25 | $0.0021 | ~75 tok/s | 99.7% |
| Wafer (`wafer/us`) — не прибит | $0.036 | $0.50 | $0.01 | ~133 tok/s | 100% |

Контекст 1M, max completion 384 000 (Sail), 943 718 (Relace-эндпоинты модели — не прибиты).

### Прочее (без изменений)
- **Embeddings:** `qwen/qwen3-embedding-8b` (индексация чанков) — ключ `OPENROUTER_API_KEY_EMBEDING`.
- **Rerank:** `cohere/rerank-5-fast` (retrieval) — ключ `OPENROUTER_API_KEY`.

## Почему такие модели (по соотношению вход/выход)

- **chunking** — массовая экстракция полей чанков при доминирующем входе и большом объёме →
  прежний DeepSeek 1017 на Sail Research (вход $0.026/1M), GLM как запас. Заявленный прирост
  1214 (агентность/параллельные тулзы) задаче не нужен, а цена входа при единственном
  маршруте Relace делает её неоправданно дорогой.
- **retrieve / groundedness** — вход доминирует (бандл до ~50k токенов, выход крошечный) →
  DeepSeek 1214 на маршрутах `relace/fp4` + `deepinfra/fp8` (решение владельца 15.12.2026), GLM как запас.
- **generation / title** — баланс цены, скорости и качества русского текста →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, далее DeepSeek 1017 и GLM 5.3 Flash как запасные уровни.
- **cleaner** — diff-агент, важен точный формат SEARCH/REPLACE →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, GLM как запас.
- **analyst** — самая смысловая задача (паспорт текста, claims, числа, строгий JSON) →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary; Inkling 2 Small опущен в fallback, второй запасной — DeepSeek 1017.
- **compliance** — чекер красных линий формулировок (вход легче groundedness: без бандла) →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, прежний DeepSeek 1017 запасной (решение владельца 14.12.2026).
- **voice_tone** — чекер тона и разговорности (warn-only) →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, прежний DeepSeek 1017 запасной (решение владельца при реализации; провайдеры те же, что у compliance).
- **ai_tells** — чекер признаков машинного письма (warn-only) →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, прежний DeepSeek 1017 запасной (решение владельца при реализации; провайдеры те же, что у compliance/voice_tone).
- **structure** — чекер структурной целостности хода мысли (warn-only) →
  DeepSeek 1214 (`relace/fp4`, `deepinfra/fp8`) primary, прежний DeepSeek 1017 запасной (решение владельца при реализации; провайдеры те же, что у compliance/voice_tone/ai_tells). Лимит вывода — 64000 токенов (указание владельца 16.12.2026), у остальных чекеров — 32000.

## Как добавить/поменять кейс

1. В `src/config/model-registry.ts` правим `MODEL_REGISTRY` (primary/fallback: модель + `provider.order`).
2. Клиент, отвечающий за кейс, уже прокидывает `provider` (см. список обёрток выше).
3. Обновляем таблицы на этой странице.
