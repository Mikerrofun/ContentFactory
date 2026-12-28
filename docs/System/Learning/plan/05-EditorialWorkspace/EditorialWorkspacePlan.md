> **Статус: НЕ РЕАЛИЗОВАНО (план архитектуры и потоков данных, создан 25.12.2026; актуализирован 28.12.2026 по итогам `BeforeLearning`, `BeforeLearningRefactoring`, `FrontendSplit` и `Statistics` 2A/2B + рефакторинга 2B).**
> **Этап 5** в системе [LearningPlan.md](../LearningPlan.md) *(перенесён с 3 на 5 — реализуется **после** Этапа 3 [DepletionPlan.md](../03-Depletion/DepletionPlan.md) и Этапа 4 [CronPlan.md](../04-Cron/CronPlan.md), 28.12.2026)*.
> Оживляет уже существующую вкладку **«Посты»** (`/studio/posts`, сейчас на моках) в User Studio и формирует главные обучающие сигналы (`preference ranking 1 > 2 > 3` + `humanDiff`) в таблицах `ReviewSet`, `Post` и `Episode`.
>
> **Утверждённое правило таблицы `Post`:** все 3 кандидата сета остаются в **`PipelineRun`** (и связываются через `ReviewSet`). В таблицу **`Post`** попадает **только 1 выбранный и утверждённый копирайтером победитель** (в момент `Approve`), а отброшенные варианты (2-е/3-е место и `Reject All`) фиксируются ссылками `pipelineRunId` в `ReviewSet` / `Episode` — чтобы самообучение не теряло пары `1 > 2`, `1 > 3`, `2 > 3` и причины брака.

---

# Этап 5. Рабочее место копирайтера (Сеты ×3, ранжирование 1-2-3, редактор)

**Главная цель:** организовать удобный недельный рабочий процесс копирайтера (зашёл раз в неделю → обработал 7 сетов по 3 карточки → получил 7 готовых постов на неделю), при котором каждое его действие автоматически и незаметно для него создаёт **максимально качественный сигнал для самообучения**.

---

## 1. Модель сущностей: Неделя → Сет (×3) → Пост → Эпизод

```text
[ReviewBatch / Недельный выпуск (опционально — либо группировка по дате/неделе)]
   └── 7 × [ReviewSet / Слот дня]   (каркас заводится на Этапе 4 `Cron`)
             ├─ id, weekKey / scheduledDate
             ├─ pillar: PostType (разные пиллары по слотам недели; поля format в системе нет!)
             ├─ status: "pending_review" | "in_progress" | "approved" | "rejected_all"
             ├─ rejectReason?: string (если забракованы все 3)
             ├─ candidates: 3 × [ReviewSetCandidate — новая связка]
             │    ├─ pipelineRunId (FK → PipelineRun.id)
             │    ├─ slotIndex (1 | 2 | 3 — порядок показа рандомизирован)
             │    ├─ choiceRank: 1 | 2 | 3 | null (расстановка мест копирайтером)
             │    ├─ outcome: "pending" | "winner" | "rejected_ranked" | "rejected_all"
             │    └─ (тексты и метаданные читаются напрямую из PipelineRun без legacy-реконструкции:
             │        finalTitle, finalBody, modelProfile — base/gemini/claudehub,
             │        promptSnapshot, promptConfigHash, winnerAngleId/winnerInstruction и температура из DraftJudge)
             │
             ├─▶ [Post — создаётся ТОЛЬКО для 1 утверждённого победителя!]
             │     (каркас очищен в Этапе 0; FK pipelineRunId @unique ON DELETE SET NULL)
             │     ├─ source: RunSource, reviewStatus: PostReviewStatus ("approved")
             │     ├─ type: PostType, anchorId?, topic?, title, draft (= PipelineRun.finalBody)
             │     ├─ finalTitle?, final? (после правок копирайтера)
             │     ├─ verdict?, modelProfile?, model?, winnerAngleId?
             │     └─ promptSnapshot (копия из PipelineRun.promptSnapshot)
             │     (+ опционально на миграции Этапа 5: promptConfigHash, winnerInstruction)
             │
             └─▶ [Episode — создаётся при утверждении слота (или Reject All)]
                   (ссылается на reviewSetId, победителя Post? и все 3 pipelineRunId с рангами 1/2/3 и diff)
```

> **Источник сетов:** на Этапе 5 вкладка «Посты» работает уже поверх готовых `ReviewSet` от недельного крона (Этап 4); для ручного тестирования допустимо собирать сеты из отобранных `PipelineRun` одного пиллара. Главное — сохранить контракт «1 сет = 3 кандидата `PipelineRun` → при `Approve` в `Post` создаётся 1 победитель».
>
> **Заметка для миграции Этапа 5 (сверка с фактическим `prisma/schema.prisma` на 28.12.2026):**
> - В `BeforeLearning` + рефакторинге уже готовы:
>   - `PipelineRun`: `finalTitle`, `finalBody`, `source: RunSource`, `modelProfile`, `promptSnapshot`, `promptConfigHash` (индексированный 12-hex SHA-256 от `32` промптов, добавлен в 2A), `costs` (строгая тройка `cost/goodCost/wastedCost`), `stepErrors` (строгий `StepErrorEntry` с `ErrorCode`);
>   - `DraftJudge`: `winnerAngleId` (индексирован) и `winnerInstruction`; температура победителя хранится внутри `DraftJudge.drafts` (`t = 0.75 / 0.9 / 1.05`, уже агрегируется в `Statistics`);
>   - `Post`: `pipelineRunId @unique ON DELETE SET NULL`, `source`, `reviewStatus: PostReviewStatus = pending_review | approved | rejected`, `type`, `anchorId`, `topic`, `title`, `draft`, `finalTitle`, `final`, `verdict`, `modelProfile`, `model`, `winnerAngleId`, `promptSnapshot`, `updatedAt`;
>   - `ValidationRun`: `postId` (`FK → Post.id ON DELETE CASCADE`) и `targetKind: ValidationTargetKind = generated | regenerated | human_final` уже готовы под будущую повторную валидацию на Этапе 6.
> - **Что вырезано и НЕ должно возвращаться:** поле `format` полностью удалено из БД, чанкинга, retrieval, промптов и UI; `PromptFileUsage` удалена; legacy-реконструкция `finalBody`/`finalTitle` из `GeneratedPost`/`applyPunctuationEdits` удалена в 2A; колонка `cost` удалена из `EvalRun`/`RegenerationRun`/`PunctuationRun`, а `cost`/`goodCost` вырезаны из JSON `ValidationRun.{analysis,checks,summary}`; модуль `src/features/analytics/` удалён и заменён на `src/features/statistics/`.
> - **Обязательные изменения схемы на Этапе 5:**
>   1. `ReviewSet` и `ReviewSetCandidate` создаются на Этапе 4 (`Cron`) — на Этапе 5 при необходимости добавляются только поля/индексы ревью (уникальные пары `[reviewSetId, pipelineRunId]` и `[reviewSetId, slotIndex]`).
>   2. **`Episode.postId` сейчас NOT NULL (`postId String`)!** Чтобы записывать `Episode` при `Reject All` (когда `Post` не создаётся), нужно сделать `Episode.postId String?` (`ON DELETE SET NULL`) либо хранить `Reject All` исключительно в `ReviewSet` (см. открытые вопросы §5).
>   3. Дополнить `Episode` полями `reviewSetId`, ссылками на все 3 кандидата (или `candidatesSnapshot` с `choiceRank`, `modelProfile`, `promptConfigHash`, `winnerAngleId`, `winnerInstruction`, температурой победителя и метриками паспорта/валидации), `promptSnapshot`, `hed` и `reversionFlags`. Поле `Episode.tactFlags` — легаси старой 5-тактной спеки (по аналогии с удалением `Post.tactFlags` в `BeforeLearning` — не использовать или дропнуть миграцией).
>   4. Рассмотреть добавление `promptConfigHash String?` (копия из `PipelineRun.promptConfigHash`) и `winnerInstruction String?` в `Post` для прямых выборок без join на `PipelineRun`.
>   5. Все миграции выполнять строго по ручному протоколу [DB_MIGRATIONS.md](../../../../DB_MIGRATIONS.md) (Prisma CLI висит на пулере `:6543`).

---

## 2. Пользовательский сценарий копирайтера (поток данных шаг за шагом)

### Шаг 1 — Обзор недельной очереди (7 сетов)
- Копирайтер открывает уже существующую вкладку **«Посты»** (`/studio/posts`) и видит 7 карточек-слотов на неделю (например, Пн–Вс, каждый со своим пилларом и статусом: *Ожидает / В работе / Утверждён / Забракован*).
- Отдельный таб/фильтр (`PillTabs`): **«Принятые посты»** — список всех утверждённых финалов с возможностью скопировать в Telegram/канал или открыть историю правок.

### Шаг 2 — Слепое сравнение и ранжирование 1-е / 2-е / 3-е место
- Копирайтер открывает один сет и видит **3 готовых поста рядом** (`PipelineRun.finalTitle` + `PipelineRun.finalBody`, без fallback-реконструкции).
- **Инвариант слепого сравнения (Blind Review):**
  - На этапе оценки скрыты технические метки: `modelProfile` (`base` / `gemini` / `claudehub`), названия моделей, `winnerAngleId`, `winnerInstruction`, температура черновика, баллы валидации, маркеры `M01..M22`/`C01..C08` и `verdict` — чтобы копирайтер оценивал **только живой текст**.
  - ⚠️ В текущем моке [PostsView.tsx](../../../../../src/features/studio/ui/posts/PostsView.tsx) строки `variant.angle`, `variant.modelProfile` и `variant.judgeScore` **выведены прямо на карточке** — при реализации Этапа 5 их нужно скрыть до завершения ревью (или показывать только после `Approve` / роли `dev` через `useSession()`).
  - Порядок карточек в сете перемешан (`slotIndex = 1 | 2 | 3`, чтобы 1-я колонка не всегда была, например, `gemini`).
- **Действие А — Полное ранжирование (`1-е > 2-е > 3-е место`):**
  - Копирайтер расставляет места всем трём вариантам (1 клик на карточку: `1 место`, `2 место`, `3 место`).
  - Полное ранжирование даёт **3 обучающие пары** (`1 > 2`, `1 > 3`, `2 > 3`) вместо двух — это ускоряет обучение весов, отбора углов/температур и слепое сравнение профилей `base / gemini / claudehub`.
- **Действие Б — Предохранитель «Все 3 не подходят» (`Reject All`):**
  - Если все 3 варианта слабые, копирайтер **не обязан** назначать победителя из плохого материала.
  - Нажимает кнопку **«Все 3 не подходят»** и выбирает 1–2 быстрые причины (*не тот тон / слабая фактура / повтор темы / фактическая ошибка / скучная подача* + опциональный комментарий).
  - Сет уходит в статус `rejected_all`, предварительные списания чанков откатываются / ставится `soft-cooldown` (Этап 3; `computeChunksFingerprint()` в `Statistics` уже отслеживает `cooldownUntil > now()`, поэтому `Runway` обновится автоматически), а статистика фиксирует провал.

### Шаг 3 — Редактирование победителя (1-е место)
- После расстановки мест открывается **редактор карточки-победителя** (1-е место):
  - редактируемый заголовок (`finalTitle`) и тело поста (`final`);
  - живой счётчик символов/абзацев (ориентиры формата Telegram);
  - опционально — подсветка отличий от исходного текста пайплайна (toggle «Показать мои правки») и автосохранение черновика правок.

### Шаг 4 — Утверждение поста (`Approve`) и фиксация обучающих артефактов
При нажатии **«Утвердить пост»** запускается атомарный серверный поток (интерактивная транзакция `prisma.$transaction`):

> **Примечание по БД-ретраям (`src/db/prisma.ts`, `src/shared/lib/net/db-retry.ts`):** внутри интерактивной `$transaction` per-query ретраи автоматически отключены через `AsyncLocalStorage`, а ошибки ограничений (`P2002`/`P2003`/`P2025`) никогда не ретраятся. Серверный `Approve` должен быть идемпотентным (проверка текущего `ReviewSet.status` под `SELECT ... FOR UPDATE` по аналогии с `prompt-service.ts`).

```text
[Кнопка «Утвердить пост» (finalTitle, final, ranks: 1/2/3)]
        │
        ├── 1. Обновление ReviewSet и создание 1 записи Post:
        │      • 3 кандидата в ReviewSetCandidate получают choiceRank (1/2/3) и outcome ("winner" / "rejected_ranked")
        │      • ТОЛЬКО для 1-го места создаётся запись в таблице Post:
        │        pipelineRunId, source, reviewStatus="approved", type, anchorId, topic,
        │        title=PipelineRun.finalTitle, draft=PipelineRun.finalBody,
        │        finalTitle, final, verdict, modelProfile, model, winnerAngleId,
        │        promptSnapshot=PipelineRun.promptSnapshot (+ promptConfigHash/winnerInstruction, если добавим)
        │      • 2-е и 3-е места остаются в PipelineRun (в Post не копируются!)
        │
        ├── 2. Расчёт структурированного зонального diff (кодом, без LLM):
        │      • delivered (Post.draft + Post.title) → human (Post.final + Post.finalTitle)
        │      • можно переиспользовать поабзацный LCS-подход из regeneration/steps/diff.ts (computeRegenerationDiff)
        │      • Human Edit Distance (HED: доля изменённых токенов/символов, 0..1)
        │      • Разбивка правок по зонам текста:
        │          - title   (правка заголовка)
        │          - hook    (1-й абзац)
        │          - body    (средние абзацы)
        │          - ending  (финальный абзац — ловит постоянное удаление CTA!)
        │          - lexicon (точечные словарные замены внутри абзацев)
        │      • Детекция Reversion (отмены правок перегенератора):
        │          сравнение RegenerationRun.diff (ParagraphDiffItem[]) vs humanDiff — вернул ли
        │          человек формулировку, которую перегенератор удалил/изменил
        │
        ├── 3. Создание неизменяемого Episode (Слой 1 памяти обучения):
        │      • ссылки на ReviewSet, победителя Post (nullable при Reject All) и ВСЕ 3 PipelineRun
        │        (с choiceRank 1/2/3, явным разделением на выбранный и 2 отброшенных варианта)
        │      • копия promptSnapshot + promptConfigHash НА МОМЕНТ ГЕНЕРАЦИИ поста
        │        (критично при задержке 1–7 дней между кроном и ревью!)
        │      • снапшот метрик паспорта, чекеров валидации (ValidationRun без cost внутри JSON),
        │        winnerAngleId, winnerInstruction, температуры победителя и modelProfile всех 3 вариантов
        │      • diff (зональный) + HED + reversionFlags
        │
        ├── 4. Хук на Этап 3 (Учёт чанков):
        │      • commit depletion для 1-го места; rollback для 2-го и 3-го мест
        │
        └── 5. Хук на Этап 6 (Самообучение — включается позже):
               • постановка Episode в асинхронную очередь повторной валидации (ValidationRun.targetKind = "human_final")
                 и извлечения паттернов правил/весов
```

---

## 3. Мульти-модельные сеты (эксперименты внутри сета)

Сет из 3 карточек поддерживает **два режима комплектации** (выбирается настройкой генерации/крона):
1. **Однородный сет (1 профиль на сет):** все 3 варианта сгенерированы текущим основным профилем (разные близкие якоря / разные углы).
2. **Мульти-модельный A/B/C сет:** внутри одного сета вариант A сгенерирован профилем `base` (OpenRouter), вариант B — `gemini`, вариант C — `claudehub` (в слепом порядке).
   - Поскольку копирайтер расставляет места **1-е / 2-е / 3-е вслепую**, через 2–3 недели статистика даёт объективный рейтинг профилей и моделей именно по вкусу живого редактора (а не по синтетическим оценкам LLM-судьи).

---

## 4. Интеграция с готовой инфраструктурой Этапов 0–2

| Контур | Что уже готово (переиспользовать) | Что учесть на Этапе 5 |
|---|---|---|
| **Auth и API** (`FrontendSplitFeature`) | `src/proxy.ts`, `requireStudioSession()` (пускает `user` и `dev`), `requireDevSession()` (только `dev`), `useSession()` (`src/features/auth/model/use-session.ts`). | Новые роуты размещать под `/api/studio/posts/*` (или `/api/studio/review-sets/*`) и защищать `requireStudioSession()` первой строкой. Ссылки на `/dev` и раскрытие `modelProfile` / цен (при желании) гейтить по `role === "dev"`. |
| **UI User Studio** (`FrontendSplitFeature` + рефакторинг 2B) | Оболочка `StudioShell` + `StudioDock`, страница `/studio/posts`, токены «Editorial Studio», `MotionConfig reducedMotion="user"`, `StudioPageHeader`, `StudioCard`, `PillTabs`, `StudioSelect`, `lib/format.ts` (`formatUsd`, `formatPct`, `formatDuration`). | Заменить моки `mocks/posts.mock.ts`, убрать `DemoBadge`, скрыть технические бейджи на этапе слепого сравнения, использовать `StudioSelect` для фильтров/причин `Reject All` и `PillTabs` для переключения «Очередь / Принятые посты». |
| **Телеметрия и цены** (`BeforeLearning`, 2A) | `PipelineRun.finalTitle/finalBody`, строгие `StepCostEntry` (`cost/goodCost/wastedCost`), строгие `StepErrorEntry` с `ErrorCode` (17 кодов), `PipelineRun.promptSnapshot` + `promptConfigHash`, автономный `ValidationRun` (`targetKind`, `postId`), `RegenerationRun` без `cost`. | Не дублировать цены и ошибки в `Post`/`Episode`/`ReviewSet`; при необходимости показа диагностики (после `Approve` / для `dev`) читать строго из `PipelineRun.costs`/`ValidationRun.costs` и `issue-markers.ts`. |
| **Статистика** (2B + рефакторинг 2B) | `src/features/statistics/` (`StatsDailyRollup`, `StatsSyncState`, `ROLLUP_SCHEMA_VERSION = 3`, `AUTO_SYNC_COOLDOWN_MS = 180_000`, кэш `cf.studio.stats.v2`), `computeChunksFingerprint()` (учитывает `cooldownUntil > now()`). | В `/studio/stats` уже зарезервирован слот `RESERVED_LEARNING_SLOTS[0]` (`id: "editorial"`, **«Редакционная эффективность»**: `Acceptance Rate`, `HED`, карта зональных правок; пометка «Этап 3» в UI-моке осталась от старого порядка). Не связывать `Approve` синхронно с пересчётом `StatsDailyRollup` — статистика читает/агрегирует редакционные данные лениво. |
| **Промпты и diff** (`BeforeLearning`, `Regeneration`) | `computeRegenerationDiff()` (`src/features/regeneration/steps/diff.ts`), `normalizePromptText()` / `computeUnifiedDiff()` (`src/features/prompts/lib/normalize.ts`), `PromptRevision` (32 файла). | Переиспользовать поабзацный LCS-подход для расчёта `humanDiff`, `HED` и сверки отмен правок против `RegenerationRun.diff`. |

---

## 5. Статус решений по Этапу 5

### Утверждено
- Недельный ритм: **7 сетов × 3 карточки**, копирайтер заходит раз в неделю и собирает 7 постов.
- **Полное ранжирование 1-е / 2-е / 3-е место** (три пары предпочтений `1 > 2`, `1 > 3`, `2 > 3`) в **слепом режиме** (без показа моделей/углов/температур/скоров на этапе выбора).
- Обязательна кнопка **«Все 3 не подходят»** (`Reject All`) с фиксацией причины.
- Поддержка **мульти-модельных сетов** (`base` / `gemini` / `claudehub`) для слепого сравнения.
- Правки человека пишутся в **`Post.final`**, автоматически считается **Human Edit Distance (HED)**, **зональный diff** (включая `ending`) и **отмены правок перегенератора**, всё фиксируется в `Episode` со снапшотом версий (`promptSnapshot` + `promptConfigHash`) на момент генерации.
- Без поля `format`, без `src/features/analytics/`, без legacy-адаптеров чтения `PipelineRun`/`ValidationRun`.

### Ещё на уточнении
- Как фиксировать `Reject All`: делать `Episode.postId` nullable (`String?`, `ON DELETE SET NULL`) и создавать `Episode` без `Post`, либо хранить отклонённые сеты только в `ReviewSet` + `ReviewSetCandidate` (без записи в `Episode`).
- Нужно ли копировать `promptConfigHash` и `winnerInstruction` прямо в `Post` (помимо `Episode` и `PipelineRun`) для быстрых запросов в статистике.
- Удалить ли легаси-колонку `Episode.tactFlags` на миграции Этапа 5 (как удалили `Post.tactFlags` в `BeforeLearning`).
- Нужен ли копирайтеру в редакторе доступ к исходному якорю/фактам из `RetrievalBundle` (справочная боковая панель «Проверить факты и цифры», чтобы при правке не выдумать цифру), или только чистый текст.
- Можно ли редактировать уже утверждённый пост повторно (и пересчитывать `humanDiff` / `Episode`), если копирайтер заметил опечатку через час.
- Нужна ли кнопка «Опубликовать / Отправить в Telegram-бот» прямо из вкладки «Принятые посты» на этом этапе или сначала достаточно копирования текста.
- Обязателен ли выбор причины при нажатии «Все 3 не подходят» (1 клик по пресету) и должен ли слот автоматически ставиться в очередь на догенерацию.
