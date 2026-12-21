# Модели и провайдеры OpenRouter

Единый справочник: какие модели использует проект, для каких задач и через каких
провайдеров OpenRouter. Источник правды в коде — `src/config/model-profiles.ts`:
там в одном месте описаны все профили прогона (`base`, `gemini`, `claudehub`), их модели,
провайдеры, per-case (и per-slot для `drafts`) цепочки, потолки `max_tokens` и тарифы.
`llm.ts` только читает этот конфиг; фронт рисует карточку профиля из производного
`src/config/model-profiles-manifest.ts` (без ручного копирования). `model-registry.ts` и
`claudehub-registry.ts` оставлены тонкими реэкспортами для совместимости.
Менять модели/провайдеров нужно в `model-profiles.ts`, а затем обновлять эту страницу.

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
| `chunking` | LLM-заполнение полей чанков | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | — |
| `retrieve` | Retrieval-eval judge (EVALKIT) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | — |
| `generation` | Генерация тела (судья G4, прочие вызовы) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) |
| `drafts` | Мультигенерация тела поста (G3, 3 драфта) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) |
| `cleaner` | Cleaner (diff-агент промпта) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | — |
| `title` | Генерация заголовков | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) |
| `analyst` | Главный аналитик валидации (паспорт текста) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `groundedness` | Чекер groundedness валидации (сверка текста с бандлом) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | — |
| `groundedness_ensemble_b` | Слот B (Прогон 2) только для `groundedness` (с бандлом) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `compliance` | Чекер compliance валидации (красные линии формулировок, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `voice_tone` | Чекер voice_tone валидации (тон и разговорность, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `ai_tells` | Чекер ai_tells валидации (признаки машинного письма, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `structure` | Чекер structure валидации (структурная целостность хода мысли, warn-only, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |
| `validation_ensemble_b` | Слот B (Прогон 2) x2-ансамбля всех 5 чекеров валидации | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `synthesizer` | Агент-синтезатор валидации (сводка всех 5 чекеров в `ValidationRun.summary`) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) |
| `regenerator` | Перегенерация поста после валидации (1 проход редактуры) | `deepseek/deepseek-v4.1-flash-1214` (`anyscale`, `modelrun/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `pareto-inference/nvfp4`) |

> Кейс `compliance` заведён 14.12.2026 при реализации чекера (отдельный кейс по решению владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017; смена модели независимо от groundedness; см. `System/Validation/SubAgents/ComplianceAgent/ComplianceFeature.md`). Живых прогонов compliance пока не было; живые прогоны 14.12.2026 аналитик/groundedness фиксировали историчные модели (`thinkingmachines/inkling-2-small`, `deepseek/deepseek-v4.1-flash-1017`) — сверять по `ValidationRun.analysis[].model` / `checks[].model`.

> Кейс `voice_tone` заведён при реализации чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance; смена модели независимо). Живых прогонов voice_tone пока не было.

> Кейс `ai_tells` заведён при реализации четвёртого чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance/voice_tone; смена модели независимо). Промт чекера уже в БД (`ValidationFiles`, v3, пересид 15.12.2026); живые прогоны 15.12.2026 выполнялись на primary `deepseek/deepseek-v4.1-flash-1214` (3 поста: score 1.0 и два по 0.68 с находками М02/М04/М10/М19 — см. `AiTellsFeature.md` §9).

> Кейс `structure` заведён при реализации пятого чекера (решение владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017, провайдеры те же, что у compliance/voice_tone/ai_tells; смена модели независимо). Лимит вывода чекера — 64000 токенов (`STRUCTURE_MAX_TOKENS`, указание владельца 16.12.2026), у соседних чекеров — 32000. Промт чекера в БД пока не засижен (строка в сиде есть, сид — по команде владельца); живых прогонов ещё не было.

> Кейс `synthesizer` заведён при реализации агента-синтезатора (16.12.2026): primary — DeepSeek 1214, fallback — DeepSeek 1017, fallback2 — GLM 5.3 Flash (`temperature: 0`, `response_format: { type: "json_object" }`, `SYNTHESIZER_MAX_TOKENS = 128000`). Промпт `Validation_Synthesizer_Prompt` сидится в `ValidationFiles` без `Validation_SubAgents_Base_Prompt`.

> **Профили прогона `Base | Gemini | ClaudeHub` (18.12.2026, обновлён 20.12.2026):** на фронте (`RunLauncher`) перед запуском можно выбрать профиль. Через `AsyncLocalStorage` (`src/shared/lib/llm/model-profile-context.ts`) кейсы уводятся из `MODEL_REGISTRY` с обычными ретраями `withRetry` и **без отката на OpenRouter** (если все модели цепочки недоступны — честная ошибка):
> - `Gemini` — 6 кейсов: `drafts`, `analyst`, `synthesizer`, `regenerator`, `punctuation`, `title` → Google AI Studio (`GEMINI_API_KEY`, `GEMINI_BASE_URL`) по цепочке `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash`; `max_tokens` не ниже 64k, TTFT 120с, `reasoning_effort` medium/high (только эта ветка).
> - `ClaudeHub` (ветка `FrontendClaudeHub`, тестовый) — **все** кейсы, кроме `cleaner` (Cleaned · G2) и `retrieve` (EvalKit): `drafts`, `generation` (Judge G4/G5), все валидации (`analyst`, `groundedness`, `compliance`, `voice_tone`, `ai_tells`, `structure`, `*_ensemble_b`, `synthesizer`), `regenerator`, `punctuation`, `title` → ClaudeHub (`CLAUDEHUB_API_KEY`, `CLAUDEHUB_BASE_URL`, дефолт `https://api.claudehub.fun/v1`) по цепочке `claude-opus-5` → `gpt-6-astra` → `claude-sonnet-5-5`; `max_tokens` ≤ 128k, TTFT 120с. Цена: `usage.cost` прокси, если вернул; иначе оценка по токенам `usage` по тарифу $0.40 / 1M (вход + выход); нет `usage` → cost не считается (0). Оценка кладётся в существующий `cost` шага — `PipelineRun.costs`, `normalizeStepCosts` и БД не менялись.
>
> Все остальные этапы и запуски бэкенда/CLI без фронта всегда идут на `Base` (`MODEL_REGISTRY`).

## Вне реестра: `/api/summarize` (микро-summary для фронта)

Роут `src/app/api/summarize/route.ts` (краткое summary justification судьи в блоке Judge на
фронте) **намеренно отвязан** от реестра моделей и генерации: модель и провайдер прибиты
хардкодом прямо в роуте, чтобы правки `MODEL_REGISTRY` не влияли на фронт-фичу.

- Модель: `z-ai/glm-5.3-flash`, провайдер `wafer/us` → `pareto-inference/nvfp4` (`allow_fallbacks:false`; в `/api/compare` те же провайдеры с `allow_fallbacks:true`).
- `temperature 0`, `max_tokens 200`, вход обрезается до 6000 символов, `AbortSignal.timeout(30s)`.
- Stateless: в БД ничего не пишет, ключ `OPENROUTER_API_KEY` только на сервере.

## Модели и цены (OpenRouter, обновлено 19.12.2026)

Цены за 1M токенов (вход / выход). Провайдеры — точные слаги для `provider.order`.

### `deepseek/deepseek-v4.1-flash-1214` — DeepSeek V4.1 Flash 1214 (primary: generation/drafts/title/cleaner/analyst/retrieve/groundedness/compliance/voice_tone/ai_tells/structure/synthesizer)
| Провайдер (слаг) | Вход | Выход | Cache read | Задержка | Uptime |
|---|---|---|---|---|---|
| Anyscale (`anyscale`, 70% off) — **прибитый маршрут №1** (обновлено 18.12.2026) | $0.054 | $0.216 | $0.00108 | ~1.26s | 99.3% |
| ModelRun by Modular (`modelrun/fp4`) — **прибитый маршрут №2, фолбэк** (обновлено 18.12.2026) | $0.035 | $0.22 | $0.001 | ~0.89s | 100% |

Контекст 1M (max completion: Anyscale 943 718, ModelRun 131 072; оба поддерживают `response_format`). Прежние `relace/fp4` (снят у OpenRouter → 404) и медленный `deepinfra/fp8` заменены решением владельца 18.12.2026. Обновление 14.12.2026 позиционируется под coding/computer-use агентов; массовая экстракция (`chunking`) осталась на 1017.

### `thinkingmachines/inkling-2-small` — Inkling 2 Small (analyst fallback)
| Провайдер (слаг) | Вход | Выход | Контекст |
|---|---|---|---|
| Prime Intellect Flex (`primeintellect/flex`) | $0.075 | $0.25 | 1M (max completion 943718) |
| Prime Intellect (`primeintellect/fp4`) | $0.15 | $0.50 | 1M |

### `z-ai/glm-5.3-flash` — GLM 5.3 Flash
| Провайдер (слаг) | Вход | Выход | Cache read | Max out | Uptime |
|---|---|---|---|---|---|
| Wafer (`wafer/us`) — **прибитый маршрут №1** | $0.042 | $0.184 | $0.041 | 943k | 97.3% (1д) / 100% (30м) |
| Pareto (`pareto-inference/nvfp4`) — **прибитый маршрут №2, фолбэк** (обновлено 19.12.2026) | $0.0585 | $0.235 | $0.0156 | 131k | 100% |

Контекст 1M, оба поддерживают `response_format: true`. Прежний `relace/fp4` отсутствует у OpenRouter (404) и заменён на `pareto-inference/nvfp4` 19.12.2026.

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
  DeepSeek 1214 на маршрутах `anyscale` + `modelrun/fp4`, GLM как запас.
- **generation / drafts / title** — баланс цены, скорости и качества русского текста →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, далее DeepSeek 1017 и GLM 5.3 Flash как запасные уровни.
- **cleaner** — diff-агент, важен точный формат SEARCH/REPLACE →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, GLM как запас.
- **analyst** — самая смысловая задача (паспорт текста, claims, числа, строгий JSON) →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary; Inkling 2 Small опущен в fallback, второй запасной — DeepSeek 1017.
- **compliance** — чекер красных линий формулировок (вход легче groundedness: без бандла) →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, прежний DeepSeek 1017 запасной.
- **voice_tone** — чекер тона и разговорности (warn-only) →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, прежний DeepSeek 1017 запасной.
- **ai_tells** — чекер признаков машинного письма (warn-only) →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, прежний DeepSeek 1017 запасной.
- **structure** — чекер структурной целостности хода мысли (warn-only) →
  DeepSeek 1214 (`anyscale`, `modelrun/fp4`) primary, прежний DeepSeek 1017 запасной. Лимит вывода — 64000 токенов (указание владельца 16.12.2026), у остальных чекеров — 32000.

## Как добавить/поменять кейс

1. В `src/config/model-registry.ts` правим `MODEL_REGISTRY` (primary/fallback: модель + `provider.order`).
2. Клиент, отвечающий за кейс, уже прокидывает `provider` (см. список обёрток выше).
3. Обновляем таблицы на этой странице.
