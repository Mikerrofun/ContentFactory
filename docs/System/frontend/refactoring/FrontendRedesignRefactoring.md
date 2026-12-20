---

**Дата:** 14.12.2026
**Теги:** #refactoring #frontend #design-system #editorial-studio #visual-only

---

## 1. Зачем

Фронт Pipeline Run был собран на «сырых» slate-утилитах Tailwind (тёмная тема, без дизайн-токенов, без единой типографики). Редизайн (коммит `b1dee8f`, 14.12.2026) переводит его на светлую дизайн-систему **«Editorial Studio»**: тёплая бумага + глубокий сосновый зелёный + латунь.

**Только визуал.** Данные, API-контракты (SSE, GET costs/validation, DELETE), стор (`useSyncExternalStore` + localStorage), бизнес-логика, роуты и схема БД не менялись. DOM-контракты для копирования и снапшота (`data-step`, `data-run`, `data-copy-skip`, `data-snapshot-hide`) сохранены.

## 2. Что изменилось

26 файлов, +823/−412.

- `package.json` — добавлен `lucide-react` (^1.91.0), иконки вместо инлайн-SVG/текста.
- `src/app/globals.css` — дизайн-токены (`:root` + `@theme inline`), фоновая текстура, скроллбары, анимации.
- `src/app/layout.tsx` — шрифты `Inter` + `Spectral` через `next/font/google` (subsets `latin` + `cyrillic`), `lang="ru"`, `themeColor: #f4f3ee`.
- `src/app/page.tsx` — `bg-background text-ink`.
- `src/features/pipeline-run/ui/**` — рестайлинг всех компонентов: `Dashboard`, `RunLauncher`, `RunGrid`, `RunCard`, `StepBlock`, все блоки шагов (`blocks/*`), общие (`common/Badge`, `Card`, `CopyButton`, `KVTable`, `DiffView`, `Legend`).

## 3. Дизайн-токены (`globals.css`)

| Токен | Значение | Назначение |
|---|---|---|
| `--background` | `#f4f3ee` | тёплая бумага (фон страницы) |
| `--surface` | `#ffffff` | карточки/панели |
| `--surface-2` | `#edebe4` | приглушённые плашки, pending-шаги |
| `--surface-3` | `#e1ded3` | глубже приглушённый |
| `--ink` | `#232220` | основной текст |
| `--ink-2` | `#55534c` | вторичный текст |
| `--ink-3` | `#8b887d` | подписи/мета |
| `--line` | `#e2dfd4` | тонкие границы |
| `--line-strong` | `#cfccc0` | границы при hover/акцент |
| `--primary` | `#175e4c` | сосновый зелёный (бренд, активные состояния) |
| `--primary-strong` | `#10493a` | hover/нажатие |
| `--primary-soft` / `--primary-softer` | `#e4ede8` / `#eef3ef` | мягкие подложки primary |
| `--success` | `#1e7a46` (+`-soft`) | готово/успех |
| `--warning` | `#9a5b07` (+`-soft`) | предупреждения, баннер ошибки |
| `--error` | `#b42318` (+`-soft`) | ошибки |
| `--info` | `#1f5a8a` (+`-soft`) | информационные бейджи (PROOF) |
| `--plum` | `#6d4a7a` (+`-soft`) | METHOD-пиллар, violet-бейджи |
| `--ring` | `rgba(23,94,76,.32)` | кольцо активного шага |
| `--shadow-card` / `--shadow-lift` | мягкие тёплые тени | карточки / hover-подъём |

Токены проброшены в Tailwind v4 через `@theme inline` (`--color-*`), поэтому в коде используются семантические утилиты: `bg-surface`, `text-ink`, `border-line`, `bg-primary-soft` и т.д. Прямых `slate-*`/`white`/`black` в компонентах не осталось.

Фон `body` — точечная сетка `radial-gradient(circle at 1px 1px, rgba(35,34,32,.055) 1px, transparent 0) 0 0 / 22px 22px` поверх `--background`. Плюс: `::selection` (мятный), `:focus-visible` (2px primary outline), тонкие тёплые скроллбары, нативные `<details>` без маркера с вращением `.chev` на 90° в открытом состоянии.

## 4. Типографика

- **Spectral** (400/500/600/700 + italic) — display: заголовки (`font-display`), цитаты в паспорте (`font-display italic`).
- **Inter** — UI и данные (`font-sans`); числа — `tabular-nums` (стоимость, счётчики, бейджи).
- `--font-mono` указывает на Inter (моноширинного шрифта нет; `font-mono` используется для `runId` как «технический» акцент).
- Оба шрифта с subset `latin` + `cyrillic` — русский текст рендерится нативно.

## 5. Компоненты

- **Dashboard** — sticky-шапка с `backdrop-blur`, лого-плашка `Feather` на primary, «итого стоимость» (tabular-nums, primary), бейдж числа прогонов, кнопки «Скачать снапшот» / «Очистить всё» (иконки `Download`/`Trash2`).
- **RunLauncher** — режимы exact/random/batch с иконками (`Crosshair`/`Shuffle`/`Layers`), пиллары с цветными точками (PROOF → info, METHOD → plum, TRUST → success, HUMAN → warning), иконка `Rocket` в шапке секции.
- **RunCard** — `rounded-2xl`, шапка с градиентом `from-primary-softer/80`, статус-точка (running → info, done → success, error → error), стоимость прогона справа, hover-подъём тени.
- **StepBlock** — статусы: `active` — primary-кольцо + `animate-pulse-dot`, `done` — success-точка, `error` — error-soft подложка, `pending` — surface-2; `ChevronRight` поворачивается на 90° при раскрытии; раскрытие — `animate-reveal`.
- **Badge** — 6 тонов (`neutral`/`blue`/`green`/`red`/`amber`/`violet`→plum), `ring-1 ring-inset`, `tabular-nums`.
- **Card** — `rounded-2xl border-line shadow-[var(--shadow-card)]`.
- **Блоки шагов** — цитаты паспорта в `font-display italic`; секции `ValidationBlock` с `ChevronRight` и count-бейджами; `DiffView` (− красный / + зелёный), `KVTable`, `Legend`, `CopyButton` — в общей токен-системе.

## 6. Анимации и доступность

- `rise` — появление карточек прогонов; `reveal` — раскрытие содержимого шага; `pulse-dot` — пульсация активного шага.
- `@media (prefers-reduced-motion: reduce)` — все анимации и transition отключаются.
- `:focus-visible` — видимое кольцо primary на всех интерактивных элементах.
- ARIA: `role="group"`/`aria-label` у переключателей режима, `aria-expanded` у шагов, `aria-hidden` на декоративных иконках, `role="alert"` у баннера ошибки, семантика `header`/`main`/`section`, заголовки `h1`/`h2`.

## 7. Что НЕ менялось

- SSE-контракт и роуты (`/api/pipeline/run`, `/api/anchors`, `/api/validation`, `/api/summarize`).
- Стор и персист (`cf.pipeline-run.v1`), гидратация, `markRunningAsError`, удаление прогона.
- Бизнес-логика шагов, цены, паспорт аналитика, копирование и HTML-снапшот (`lib/copy.ts`, `lib/snapshot.ts`, `lib/copy-script.ts`).
- Схема БД и Prisma.

## 8. Связанные доки

- `feature/FrontendPipelineFeature.md` — канон фичи Pipeline Run (SSE, стор, блоки, снапшот).
- `plan/FrontendPipelinePlan.md` — исходный план; упоминания «тёмная тема» в нём устарели — актуальная визуальная система описана здесь.

## 9. FrontendV5: белая тема и правки UI (20.12.2026)

Только фронтенд/визуал: данные, стор, SSE, роуты и бизнес-логика не менялись.

- **Белая тема.** В `globals.css` добавлен блок `[data-theme="white"]`: белый фон без точечной текстуры,
  нейтральные серые поверхности (`--surface-2/3`, `--line`, `--ink*`), тот же сосновый primary и мягкие тени.
  Переключатель `ui/common/ThemeToggle.tsx` (Sun/Sunset) стоит в шапке `Dashboard` и `/compare`;
  выбор хранится в `localStorage` (`cf.theme`), применяется атрибутом `data-theme` на `<html>`,
  до первой отрисовки его выставляет inline-скрипт в `layout.tsx`. Снапшот сохраняет выбранную тему.
- **Шапка шага (`StepBlock`).** Стоимость `—` для шагов без цены больше не выводится; шеврон — в
  квадратной плашке, в раскрытом состоянии шапка получает мягкую подложку, шеврон поворачивается и
  подсвечивается primary (CSS `.step-chev`, `[data-expanded="true"]`; в снапшоте — `details[open]`).
  Вместо пустой строки с одинокой кнопкой — строка «детали шага» + «скачать данные».
- **Шапка дашборда.** Адаптивная вёрстка (`flex-wrap`, на мобильном скрываются подпись «· Pipeline Run»,
  бейдж числа прогонов и тексты кнопок); число прогонов склоняется (`1 прогон / 2 прогона / 5 прогонов`,
  `pluralizeRu` / `formatRunsCount` в `config/`). Аналогично в шапке снапшота.
- **Лаунчер.** Табы «Прогон / Сравнение» перенесены в шапку секции. Подсказка профиля `Gemini` —
  отдельный callout: этапы канона, уходящие в Google AI Studio (`Drafts · G3 ×3`,
  `Validation · аналитик`, `Validation · синтезатор`, `Regeneration`, `Title` — новый этап),
  цепочка `gemini-helium → gemini-4-hydrogen → gemini-3.8-flash`, остальные этапы — Base · OpenRouter.
- **Сетки и раскрытые блоки.** Один прогон занимает всю ширину `RunGrid`; `DraftsBlock`, `BundleBlock`,
  `EvalBlock`, `RegenerationBlock`, `KVTable` переведены на container queries (`@container` на теле шага),
  чтобы карточки не сжимались в три колонки внутри полуширинной карточки.
- **Снапшот.** `stripMotionStyles` снимает недоигравшие inline `opacity/transform/height` motion-анимаций —
  раскрытые в снапшоте шаги больше не выглядят пустыми; тема и склонения прогонов сохраняются.
