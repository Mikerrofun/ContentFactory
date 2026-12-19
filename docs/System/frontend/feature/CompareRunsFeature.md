---

**Дата:** 15.12.2026
**Теги:** #features #pipeline-run #frontend #compare #glm #observability

---

## 1. Зачем

Прогоны пайплайна жили в двух местах: живой стрим в дашборде (localStorage-снапшот) и история в БД (`PipelineRun` + дочерние артефакты). Сравнить два прогона — «что поменялось, что стало лучше/хуже, какой текст сильнее» — было нельзя: не было ни списка прогонов из БД, ни side-by-side, ни AI-разбора.

Фича даёт: вкладку «Сравнение» в лаунчере (список всех прогонов из БД по id с якорем, выбор ровно двух), отдельный роут `/compare?a=…&b=…` (side-by-side карточки в том же стиле, что и живой дашборд) и AI-разбор через GLM 5.3 Flash (полные дампы обоих прогонов → сравнение).

## 2. Где/что уже было

Новая генерация не писалась: фича читает готовые артефакты из БД и переиспользует блоки живого дашборда.

- `PipelineRun` + `RetrievalBundle` + `EvalRun` + `GeneratedPost` + `DraftJudge`/`DraftJudgeStep` + `PromptFileUsage` + `ValidationRun` — всё уже пишется пайплайном; каскад `onDelete: Cascade`. `prisma/schema.prisma`.
- Блоки шагов (`BundleBlock`, `EvalBlock`, `AssembledBlock`, `DraftsBlock`, `JudgeBlock`, `TitleBlock`, `ValidationBlock`, `FinalBlock`) и `StepBlock` — переиспользуются как есть; состояние раскрытия локальное (стор/localStorage не трогаем).
- `normalizeEntry`/`normalizePassport` (`api/validation.ts`) — чистые функции, переиспользуются для шага validation из БД.
- `DownloadButton` + `DumpPayload` — скачивание карточки файлом: полный дамп из данных (`lib/run-dump.ts`, с `RunDumpExtras`: дата, статус БД, тема, формат, статус поста, якорь, промпты G1/G2), fallback на текст из DOM.
- `POST /api/summarize` — образец stateless-вызова GLM 5.3 Flash через OpenRouter (модель/провайдер прибиты, в БД ничего не пишет).
- Визуальная система «Editorial Studio» — токены в `globals.css`, см. `refactoring/FrontendRedesignRefactoring.md`.

Бэкенд-пайплайн не трогаем: только новые read-only роуты и stateless LLM-вызов.

## 3. Архитектура

```text
Вкладка «Сравнение» (RunLauncher → ComparePicker)
└── GET /api/runs            — список прогонов (id, type, anchorId + якорь из Chunk, status, costs, createdAt), take 100

/compare?a=…&b=… (app/compare/page.tsx → CompareView)
├── GET /api/runs/[id]       — полный прогон из БД (server/run-from-db.ts: getRunFromDb)
├── model/from-db.ts         — маппинг RunFromDb → CompareRun (RunState + anchor + promptDraft/prompt)
├── CompareRunCard ×2        — StepBlock ×9 + blocks/* (cleaned — CleanedFromDbBlock: промпты G1/G2 целиком)
└── AiCompareBlock           — POST /api/compare { aId, bId } → GLM 5.3 Flash → текст разбора
                               (кэш в localStorage cf.compare.v1 — открывается в любой момент)

POST /api/compare (route.ts)
└── getRunFromDb ×2 → serializeRunForCompare ×2 (полный дамп, как «скачать карточку», cap 80k симв. на прогон)
    → OpenRouter z-ai/glm-5.3-flash (wafer/us → relace/fp4, allow_fallbacks: true) → { comparison }

Снапшот (lib/snapshot.ts → lib/snapshot-compares.tsx)
└── renderComparesForSnapshot() — cf.compare.v1 → fetchRunFromDb ×2 на пару (кап 15 с, без ретраев)
    → CompareRunCard ×2 (expandAll) + AI-разбор → скрытый контейнер → innerHTML
    → вкладка «Сравнения» в статичном HTML (radio + CSS, без JS)
```

| Модуль / функция | Ответственность | Принимает → возвращает | Взаимодействия |
|---|---|---|---|
| `getRunFromDb` (`server/run-from-db.ts`) | Собирает полный прогон из БД (run + bundle + eval + post + promptFiles + draftJudge + steps + последний validation + якорь из Chunk) | `id` → `RunFromDbPayload \| null` | `prisma.pipelineRun.findUnique`, `prisma.chunk.findUnique` |
| `serializeRunForCompare` (`server/run-from-db.ts`) | Полный текстовый дамп прогона для GLM (все шаги, контекст бандла, финальный текст) | `RunFromDbPayload` → `string` (cap 80k) | — |
| `GET /api/runs` (`route.ts`) | Список прогонов для пикера | — → `{ runs: RunListItem[] }` | `prisma.pipelineRun.findMany`, `prisma.chunk.findMany` |
| `GET /api/runs/[id]` (`route.ts`) | Полный прогон для /compare | `id` → `{ run }` | `getRunFromDb` |
| `POST /api/compare` (`route.ts`) | AI-разбор двух прогонов | `{ aId, bId }` → `{ comparison }` | `getRunFromDb`, OpenRouter |
| `runFromDbToCompare` (`model/from-db.ts`) | Маппинг сырого JSON в view-модель (`RunState` + `CompareRun`); легенда драфтов восстанавливается из драфтов (в БД не хранится) | `RunFromDb` → `CompareRun` | `normalizeEntry` |
| `ComparePicker` (`ui/compare/`) | Список прогонов, выбор ровно двух, переход на /compare | — | `fetchRunsList`, `useRouter` |
| `CompareRunCard` (`ui/compare/`) | Карточка прогона из БД: локальное раскрытие шагов, скачивание карточки файлом | `CompareRun`, `label: "A" \| "B"` | `StepBlock`, `blocks/*`, `DownloadButton` |
| `AiCompareBlock` (`ui/compare/`) | Кнопка «Сравнить с GLM 5.3» + состояния checking/idle/loading/error/done; авто-показ сохранённого разбора | `aId`, `bId` | `requestCompare`, `compare-store` |
| `compare-store` (`model/compare-store.ts`) | localStorage-кэш разборов (`cf.compare.v1`): load/list/save/remove по паре `aId::bId` | — | `window.localStorage` |
| `renderComparesForSnapshot` (`lib/snapshot-compares.tsx`) | Рендер сохранённых сравнений в статику: разбор + side-by-side карточки из БД в скрытый контейнер (createRoot + flushSync), radio-инпуты и таббар — сырым HTML | — → `{ html, count, css }` | `fetchRunFromDb`, `CompareRunCard`, `compare-store` |

## 4. Реализация

### 4.1. Источник данных и ограничения

- Список и полный прогон читаются из БД (`PipelineRun`), не из localStorage: история полная, а не только то, что стримилось в этом браузере.
- `PipelineRun.type` — lowercase enum (`proof|method|trust|human`), на фронте приводится к `Pillar` (uppercase). `RunStatus` — `pending|retrieved|evaluated|generated|failed`: `generated → готово`, `failed → ошибка`, остальное → `не завершён`.
- Режим запуска (`exact|random|batch`) в БД не хранится — в /compare не показывается.
- Cleaned: diff-блоки (SEARCH/REPLACE) в БД не хранятся — шаг показывает промпты G1/G2 целиком в `<details>` (`CleanedFromDbBlock`).
- Легенда драфтов (пиллар → углы) в БД не хранится — восстанавливается из драфтов (`deriveLegend`).
- Validation: берётся последний `ValidationRun` по `pipelineRunId`; `analysis` — массив раундов, берётся последний элемент (как в `GET /api/validation`).

### 4.2. AI-разбор

- Модель: `z-ai/glm-5.3-flash` (OpenRouter, `wafer/us → relace/fp4`, `allow_fallbacks: true` — при недоступности основных провайдеров OpenRouter переключается на другие той же модели) — та же, что в `/api/summarize`; в реестре моделей проекта другой GLM 5.3 нет.
- Вход: полные дампы обоих прогонов (`serializeRunForCompare`, cap 80 000 символов на прогон с маркером обрезки).
- Промпт просит: что поменялось → что стало лучше/хуже → оценка текстов (заголовок/тело/структура/голос/конкретика) → метрики (eval, валидация, цена) → итоговый вывод.
- Stateless на сервере: в БД ничего не пишет; `max_tokens` 2500, таймаут 120 с, `temperature: 0`.
- Клиент (`requestCompare`): вызов тяжёлый, поэтому ретраи — до 3 попыток с backoff 2 с; ретраебельны сеть (TypeError), 408/429/5xx и пустой ответ; 4xx показываются как есть. Таймаут попытки 150 с (сервер ждёт LLM до 120 с + запас). В UI — «Попытка N из 3».
- Разбор сохраняется в localStorage (`cf.compare.v1`, ключ `aId::bId`): при открытии `/compare` сохранённый разбор показывается сразу, без вызова GLM; «Сравнить заново» перезаписывает; «Удалить» убирает из кэша. Список сохранённых разборов — в вкладке «Сравнение» (открыть/удалить).
- Ошибки наружу — санитизированные (`БД недоступна`, `GLM 5.3 ответил <status>`); детали — в `console.error` на сервере.

### 4.3. UI

- Вкладка «Сравнение» в лаунчере (`role="tablist"`): список прогонов (id, пиллар, якорь + topic из Chunk, дата, цена, статус), выбор ровно двух (третий не выбирается), кнопка «Сравнить» → `/compare?a=…&b=…`. Ниже — «Сохранённые разборы» из localStorage (пара id, дата, модель; открыть/удалить).
- `/compare`: шапка с возвратом, AI-разбор сверху (авто-показ сохранённого), side-by-side карточки (`grid xl:grid-cols-2`), шаг `final` раскрыт по умолчанию.
- Карточки — те же блоки, что в живом дашборде; раскрытие локальное (`useState`), стор и localStorage не трогаются.

### 4.4. Снапшот со сравнениями

«Скачать снапшот» (`lib/snapshot.ts`) встраивает сохранённые сравнения отдельной вкладкой — снапшот остаётся одним самодостаточным HTML без JS.

- Вкладки «Прогоны · N» / «Сравнения · M» — radio + CSS (`#snap-tab-*:checked ~ .snap-panel-*`), без JS; шапка общая (лого, итого, счётчики прогонов/сравнений, дата), подзаголовок «статичный снапшот · только просмотр».
- Для каждого сохранённого разбора (`cf.compare.v1`) оба прогона подтягиваются из БД (`fetchRunFromDb`, кап 15 с на пару, без ретраев — при недоступной БД встраивается только разбор + заглушки «не удалось загрузить прогон»).
- Карточки рендерятся теми же `CompareRunCard` с новым пропом `expandAll` (все шаги в DOM; в статике сворачиваются нативным `<details>`, открыт только `final`) — данные сравнения скачиваются полностью, а не только видимый шаг.
- AI-разбор встраивается целиком: текст + дата + модель + дисклеймер; переключение между сравнениями — вложенные radio + CSS (`#snap-compare-N`).
- Деградация по сторонам: один битый прогон/сравнение не роняет снапшот (`runFromDbToCompare` в try/catch, `renderComparesForSnapshot` обёрнут в try/catch — при полном сбое снапшот скачивается только с прогонами).
- Кнопка «Скачать снапшот» активна, если есть прогоны ИЛИ сохранённые сравнения (раньше — только прогоны).
- Скачивание в снапшоте: `DOWNLOAD_SCRIPT` читает встроенный `DumpPayload` (`data-download-text="run|step"`) — полный дамп данных, включая промпты G1/G2 и поля, не показанные в UI; если дампа нет (старый снапшот) — открывает все `<details>` и читает `innerText` (файл `.txt.gz`).

## 5. Проверка

- `pnpm typecheck`, `pnpm lint` — чисто (2 pre-existing warning в `validation/.../validate.ts`).
- Маппер и сериализатор прогнаны на синтетическом прогоне (tsx): статусы шагов, costs, легенда, вердикт — корректны.
- Визуально: вкладка «Сравнение», состояния пикера (loading/error/retry), `/compare` (error без параметров, error при недоступной БД, ready-state на фикстуре — карточки, блоки, AI-блок).
- Снапшот со сравнениями: на фикстуре (mock `window.fetch` для `/api/runs/*` + сохранённый разбор в `cf.compare.v1`) — вкладка «Сравнения», переключение radio + CSS, AI-разбор целиком, side-by-side карточки со всеми шагами в `<details>` (раскрываются нативно), скачивание карточки файлом. При недоступной БД — разбор + заглушки вместо карточек, снапшот скачивается.
- **Не проверено в этом окружении:** happy-path с реальной БД — `DATABASE_URL` в sandbox не задан (локальный Postgres пользователя на 127.0.0.1:5432 недоступен); `/api/runs` отвечает 500 «БД недоступна», UI показывает ошибку с «Повторить». Проверить на машине с БД: вкладка «Сравнение» → выбрать два прогона → /compare → «Сравнить с GLM 5.3» → «Скачать снапшот» → вкладка «Сравнения» в скачанном файле.
