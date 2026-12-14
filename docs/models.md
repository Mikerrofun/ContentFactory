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
- **Fallback — другая модель из трёх** (DeepSeek / GLM / Qwen), тоже с прибитым провайдером.
- Обёртки-клиенты (3 шт.) прокидывают `provider` в тело запроса:
  - `src/features/generation/BodyGeneration/lib/openrouter.ts` (генерация, cleaner, title)
  - `src/scripts/chunking/lib/llm/openrouter.ts` (LLM-заполнение чанков)
  - `src/features/retrieval/eval/llm.ts` (retrieval-eval judge)

## Кейсы (реестр `MODEL_REGISTRY`)

| Кейс | Где | Primary | Fallback |
|---|---|---|---|
| `chunking` | LLM-заполнение полей чанков | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `retrieve` | Retrieval-eval judge (EVALKIT) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `generation` | Генерация тела + заголовков | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `cleaner` | Cleaner (diff-агент промпта) | `qwen/qwen4-35b-a3b` (`primeintellect/flex`, `primeintellect/fp8`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |
| `title` | Генерация заголовков | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `analyst` | Главный аналитик валидации (паспорт текста) | `thinkingmachines/inkling-2-small` (`primeintellect/flex`, `primeintellect/fp4`) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) |
| `groundedness` | Чекер groundedness валидации (сверка текста с бандлом) | `deepseek/deepseek-v4.1-flash-1017` (`sail-research`, `cohere`) | `z-ai/glm-5.3-flash` (`wafer/us`, `relace/fp4`) |

> У всех моделей `allow_fallbacks: false`.

## Вне реестра: `/api/summarize` (микро-summary для фронта)

Роут `src/app/api/summarize/route.ts` (краткое summary justification судьи в блоке Judge на
фронте) **намеренно отвязан** от реестра моделей и генерации: модель и провайдер прибиты
хардкодом прямо в роуте, чтобы правки `MODEL_REGISTRY` не влияли на фронт-фичу.

- Модель: `z-ai/glm-5.3-flash`, провайдер `wafer/us` → `relace/fp4` (`allow_fallbacks:false`).
- `temperature 0`, `max_tokens 200`, вход обрезается до 6000 символов, `AbortSignal.timeout(30s)`.
- Stateless: в БД ничего не пишет, ключ `OPENROUTER_API_KEY` только на сервере.

## Модели и цены (OpenRouter, на 06.12.2026)

Цены за 1M токенов (вход / выход). Провайдеры — точные слаги для `provider.order`.

### `thinkingmachines/inkling-2-small` — Inkling 2 Small (analyst primary)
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

### `deepseek/deepseek-v4.1-flash-1017` — DeepSeek V4.1 Flash 1017
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Sail Research (`sail-research`) | $0.02 | $0.20 | $0.001 | — | 93–98% |
| Cohere (`cohere`) | $0.045 | $0.27 | $0.0025 | ~101 tok/s | 100% |
| Tenstorrent (`tenstorrent`) | $0.051 | $0.25 | $0.0021 | ~75 tok/s | 99.7% |
| Wafer (`wafer/us`) | $0.036 | $0.50 | $0.01 | ~133 tok/s | 100% |

### `qwen/qwen4-35b-a3b` — Qwen4 35B A3B
| Провайдер (слаг) | Вход | Выход | Cache read | Скорость | Uptime |
|---|---|---|---|---|---|
| Prime Intellect Flex (`primeintellect/flex`) | $0.03 | $0.18 | $0.0015 | ~157 tok/s | 99.9% |
| Prime Intellect (`primeintellect/fp8`) | $0.06 | $0.36 | $0.003 | ~141 tok/s | 98.8% |
| Venice (`venice`) | $0.04 | $0.30 | — | ~184 tok/s | 99.96% |
| Chutes (`chutes`) | $0.04 | $0.25 | $0.003 | ~86 tok/s | 98.6% |

### Прочее (без изменений)
- **Embeddings:** `qwen/qwen3-embedding-8b` (индексация чанков) — ключ `OPENROUTER_API_KEY_EMBEDING`.
- **Rerank:** `cohere/rerank-5-fast` (retrieval) — ключ `OPENROUTER_API_KEY`.

## Почему такие модели (по соотношению вход/выход)

- **retrieve / chunking** — вход доминирует (бандл до ~50k токенов, выход крошечный) →
  самый дешёвый вход: DeepSeek 1017 на `sail-research` ($0.02), GLM как запас.
- **generation / title** — важен баланс цены, скорости и качества русского текста →
  GLM 5.3 Flash на `wafer/us` (быстро, 99.7%), DeepSeek как запас.
- **cleaner** — статичный промпт переиспользуется → выгоден кэш: Qwen4 Flex
  (cache read $0.0015), GLM как запас.

## Как добавить/поменять кейс

1. В `src/config/model-registry.ts` правим `MODEL_REGISTRY` (primary/fallback: модель + `provider.order`).
2. Клиент, отвечающий за кейс, уже прокидывает `provider` (см. список обёрток выше).
3. Обновляем таблицы на этой странице.
