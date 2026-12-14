# Модели и провайдеры OpenRouter

Единый справочник: какие модели использует проект, для каких задач и через каких
провайдеров OpenRouter. Источник правды в коде — `src/config/model-registry.ts`
(реестр «случаев» → primary + fallback, у обеих моделей прибит провайдер). Менять
модели/провайдеров нужно там, а затем обновлять эту страницу.

## Как это работает

- **Primary — рабочая модель кейса** (per-task), с **жёстко прибитым провайдером**:
  в запрос OpenRouter уходит объект
  `"provider": { "order": [<слаги>], "allow_fallbacks": false }`.
  `allow_fallbacks: false` + `order` → OpenRouter пробует **только** перечисленные
  дешёвые провайдеры и падает, если все недоступны; **на дорогих провайдеров не уводит**.
- **Fallback / Fallback 2 — запасные модели** (DeepSeek 1214 / DeepSeek 1017 / Inkling / GLM), тоже с прибитыми провайдерами.
- Обёртки-клиенты (3 шт.) прокидывают `provider` в тело запроса:
  - `src/features/generation/BodyGeneration/lib/openrouter.ts` (генерация, cleaner, title)
  - `src/scripts/chunking/lib/llm/openrouter.ts` (LLM-заполнение чанков)
  - `src/features/retrieval/eval/llm.ts` (retrieval-eval judge)

## Кейсы (реестр `MODEL_REGISTRY`)

| Кейс | Где | Primary | Fallback | Fallback 2 |
|---|---|---|---|---|
| `chunking` | LLM-заполнение полей чанков | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `retrieve` | Retrieval-eval judge (EVALKIT) | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `generation` | Генерация тела | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `cleaner` | Cleaner (diff-агент промпта) | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `title` | Генерация заголовков | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `analyst` | Главный аналитик валидации (паспорт текста) | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `groundedness` | Чекер groundedness валидации (сверка текста с бандлом) | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | — |
| `compliance` | Чекер compliance валидации (красные линии формулировок, без бандла) | `deepseek/deepseek-v4.1-flash-1214` (`relace/prime`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | — |

> Кейс `compliance` заведён 14.12.2026 при реализации чекера (отдельный кейс по решению владельца: primary — новый DeepSeek 1214, fallback — прежний DeepSeek 1017; смена модели независимо от groundedness; см. `System/Validation/SubAgents/ComplianceAgent/ComplianceFeature.md`). Живых прогонов compliance пока не было; живые прогоны 14.12.2026 аналитик/groundedness фиксировали историчные модели (`thinkingmachines/inkling-2-small`, `deepseek/deepseek-v4.1-flash-1017`) — сверять по `ValidationRun.analysis[].model` / `checks[].model`.

> У всех моделей `allow_fallbacks: false`.

## Вне реестра: `/api/summarize` (микро-summary для фронта)

Роут `src/app/api/summarize/route.ts` (краткое summary justification судьи в блоке Judge на
фронте) **намеренно отвязан** от реестра моделей и генерации: модель и провайдер прибиты
хардкодом прямо в роуте, чтобы правки `MODEL_REGISTRY` не влияли на фронт-фичу.

- Модель: `z-ai/glm-5.3-flash`, провайдер `wafer/us` → `relace/fp4` (`allow_fallbacks:false`).
- `temperature 0`, `max_tokens 200`, вход обрезается до 6000 символов, `AbortSignal.timeout(30s)`.
- Stateless: в БД ничего не пишет, ключ `OPENROUTER_API_KEY` только на сервере.

## Модели и цены (OpenRouter, на 14.12.2026)

Цены за 1M токенов (вход / выход). Провайдеры — точные слаги для `provider.order`.

### `deepseek/deepseek-v4.1-flash-1214` — DeepSeek V4.1 Flash 1214 (primary: generation/title/cleaner/analyst/retrieve/groundedness/compliance)
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Relace Prime (`relace/prime`, priority tier) — **единственный прибитый маршрут** | $0.02 | $0.50 | $0.015 | ~193 tok/s | 100% |
| Relace (`relace/fp4`, обычный tier — не прибит) | $0.10 | $0.40 | $0.002 | ~191 tok/s | 100% |

Контекст 1M, max completion 943 718. Обновление 14.12.2026 позиционируется под coding/computer-use агентов (параллельные вызовы инструментов, меньше времени на многошаговых задачах при схожей длине выхода); публичного прироста по чтению длинного текста/JSON не заявлено — поэтому массовая экстракция (`chunking`) осталась на 1017.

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

### `deepseek/deepseek-v4.1-flash-1017` — DeepSeek V4.1 Flash 1017 (primary: chunking; fallback у generation/title/analyst/compliance)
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
  DeepSeek 1214 на единственном маршруте `relace/prime` (вход $0.02/1M), GLM как запас.
- **generation / title** — баланс цены, скорости и качества русского текста →
  DeepSeek 1214 (`relace/prime`) primary, далее DeepSeek 1017 и GLM 5.3 Flash как запасные уровни.
- **cleaner** — diff-агент, важен точный формат SEARCH/REPLACE →
  DeepSeek 1214 (`relace/prime`) primary, GLM как запас.
- **analyst** — самая смысловая задача (паспорт текста, claims, числа, строгий JSON) →
  DeepSeek 1214 (`relace/prime`) primary; Inkling 2 Small опущен в fallback, второй запасной — DeepSeek 1017.
- **compliance** — чекер красных линий формулировок (вход легче groundedness: без бандла) →
  DeepSeek 1214 (`relace/prime`) primary, прежний DeepSeek 1017 запасной (решение владельца 14.12.2026).

## Как добавить/поменять кейс

1. В `src/config/model-registry.ts` правим `MODEL_REGISTRY` (primary/fallback: модель + `provider.order`).
2. Клиент, отвечающий за кейс, уже прокидывает `provider` (см. список обёрток выше).
3. Обновляем таблицы на этой странице.
