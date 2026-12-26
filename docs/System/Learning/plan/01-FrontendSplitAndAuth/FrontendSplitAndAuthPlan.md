> **Статус: РЕАЛИЗОВАНО (25.12.2026, ветка `frontend-split`).**
> **Этап 1** в системе [LearningPlan.md](../LearningPlan.md).
> План архитектуры и потоков данных финализирован 25.12.2026; карта реализации — в §7.
> Минимальный этап: разделить фронтенд на два контура (Dev и User), закрыть доступ паролями из `.env` (с валидацией только в auth-конфиге), добавить cookie-сессию на 30 дней с авто-редиректом через `src/proxy.ts`, единый стиль/тему и 3 вкладки User Studio с изолированными мок-данными без подключений к БД и API.

---

# Этап 1. Разделение фронтенда на Dev и User + Доступ и профили

**Главная цель:** минимальными правками отделить техническую панель разработчика (SSE-лаунчер, 11 шагов, `/compare`, запуск/удаление прогонов) от пользовательского кабинета, защитить оба контура паролями из `.env`, запоминать последний режим (`user` / `dev`) в cookie на 30 дней и сохранить единый визуальный стиль «Editorial Studio» с переключением темы в обоих контурах и на `/login`.

---

## 1. Два контура в одном Next.js приложении

Оба фронтенда живут в одном проекте (общая дизайн-система **«Editorial Studio»** из `src/app/globals.css`, шрифты и тема из `src/app/layout.tsx`), но изолированы по маршрутам (Next.js App Router), layout'ам и API:

| Контур | Маршруты | Кто пользуется | Что внутри на Этапе 1 | Какие API использует |
|---|---|---|---|---|
| **Корень** | `/` | Все | Серверный редирект через `src/proxy.ts`: нет сессии → `/login`; есть сессия → по cookie `cf_mode` (`/dev` или `/studio/stats`) | — |
| **Вход** | `/login` | Все неавторизованные | Минимальная форма ввода пароля в стиле «Editorial Studio» + `ThemeToggle` | `POST /api/auth/login` |
| **User Studio** (пользовательский кабинет) | `/studio/posts`, `/studio/stats`, `/studio/learning` (`/studio` → редирект на `/studio/stats`) | Копирайтер, редактор, владелец | Единый shell с **нижней скруглённой панелью-свитчером** (3 вкладки, адаптивна под телефон и десктоп) + компактный мини-профиль с `ThemeToggle` + лёгкие **мок-каркасы** без запросов к БД/API (легко удаляются на Этапах 2/3/6) | Только `POST /api/auth/logout` и переключение режима `POST /api/auth/mode` *(данные вкладок — 100% статика)* |
| **Dev Workbench** (отладка пайплайна) | `/dev`, `/dev/compare` | Разработчик / владелец | Текущий `Dashboard` (`src/features/pipeline-run/`): SSE-лаунчер (`Exact/Random/Batch`), профиль моделей, 11 раскрываемых шагов, загрузка из БД, HTML-снапшот + текущий `CompareView` + мини-профиль с кнопкой перехода в User Studio | `/api/pipeline/run`, `/api/runs`, `/api/runs/[id]`, `/api/anchors`, `/api/validation`, `/api/regeneration`, `/api/punctuation`, `/api/compare`, `/api/summarize` |

> **Правки существующих ссылок при переезде `/dev`:**
> - `src/features/pipeline-run/ui/compare/ComparePicker.tsx`: `/compare?...` → `/dev/compare?...`;
> - `src/features/pipeline-run/ui/compare/CompareView.tsx`: `href="/"` → `href="/dev"`.
>
> `localStorage`-ключи `cf.pipeline-run.v1` и `cf.theme` остаются на том же origin — история прогонов и тема сохранятся.

---

## 2. Единый стиль, тема и нижняя навигация User Studio

### Общий стиль и `ThemeToggle`
- Оба контура и `/login` наследуют корневые `src/app/layout.tsx` и `src/app/globals.css` (палитра «Editorial Studio», шрифты `Inter` + `Spectral`, скрипт `THEME_INIT_SCRIPT` и ключ `localStorage["cf.theme"]`).
- Сейчас `ThemeToggle` лежит внутри фичи разработчика (`src/features/pipeline-run/ui/common/ThemeToggle.tsx`).
- `ThemeToggle` выносится в `src/shared/components/` — единый переиспользуемый компонент для `/login`, User Studio и Dev Workbench (без кросс-импортов между фичами).

### Навигация User Studio (mobile-first)
- **Внизу экрана:** простая, красивая **закруглённая плавающая панель-свитчер** (dock/pill) с 3 вкладками: **Посты** (`/studio/posts`), **Статистика** (`/studio/stats`), **Самообучение** (`/studio/learning`). Одинаково удобно на телефоне (под большой палец, с `safe-area-inset-bottom`) и на компьютере (компактно по центру снизу).
- **Сверху (тонкая шапка):** бренд `ContentFactory · Studio` + компактный мини-профиль и `ThemeToggle`.
- **Мини-профиль (в обоих контурах):**
  - отображает роль (`Dev · Полный доступ` или `User · Редакция`);
  - для роли `dev`: кнопка **«В Dev» / «В Studio»** (обновляет `cf_mode` и переводит в другой контур);
  - кнопка **«Выйти»** (`POST /api/auth/logout` → `/login`).

---

## 3. Пароли в `.env` и изоляция auth-конфига

- **Переменные в `.env` (обязательные для веб-авторизации):**
  - `USER_ACCESS_PASSWORD` → роль `user` (доступ только в User Studio);
  - `DEV_ACCESS_PASSWORD` → роль `dev` (доступ в Dev Workbench и User Studio);
  - `SESSION_SECRET` → секрет для HMAC-SHA256 подписи session cookie (без БД и без JWT).
- **Где валидируется:** **только в отдельном auth-конфиге** (например, `src/shared/lib/auth/config.ts`), который вызывается auth-роутами и `src/proxy.ts`.
  - В глобальный `src/config/env.ts` эти переменные **не добавляются** — чтобы CLI-скрипты (`chunk`, `retrieve`, `generate`, `bot` и др.) продолжали работать без веб-паролей.
- **При отсутствии переменных в веб-части:** явная ошибка конфигурации (доступ не открывается «по умолчанию»).
- **Без БД на Этапе 1:** таблицы аккаунтов не создаются. *(При последующем появлении операций изменения данных в User Studio — например, удаление правил или откат промптов — те API будут использовать тот же серверный хелпер проверки сессии.)*

---

## 4. Сессия (30 дней), cookie `cf_mode` и `src/proxy.ts`

> **Для Next.js 16.4.6:** `middleware.ts` официально переименован в **`src/proxy.ts`** (экспорт `proxy()`), по умолчанию работает в **Node.js runtime** (без ограничений Edge Runtime). Чтение `process.env` и HMAC-проверка подписи выполняются прямо там.

### Поток запроса

```text
[Заход на сайт]
        │
        ▼
[src/proxy.ts — проверка подписанной HttpOnly session cookie (TTL: 30 дней)]
        ├── Нет / невалидная сессия
        │     ├─ Страница (/, /dev*, /studio*)              ──▶ redirect /login
        │     └─ Защищённый API (/api/*, кроме /api/auth/*) ──▶ 401 Unauthorized
        │
        └── Есть валидная сессия (роль: "user" | "dev")
              ├─ Заход на / или /login → читаем cookie cf_mode (TTL: 30 дней):
              │     • cf_mode === "dev" И роль === "dev" → redirect /dev
              │     • иначе                              → redirect /studio/stats
              ├─ Роль "user" идёт на /dev*         → redirect /studio/stats
              ├─ Роль "user" идёт на Dev API       → 403 Forbidden
              └─ Роль "dev"                        → доступ к обоим контурам
```

### Параметры cookie
- Обе cookie (`cf_session` и `cf_mode`):
  - `Max-Age = 2592000` (**30 дней**);
  - `Path = /`;
  - `SameSite = Lax`;
  - `Secure = true` в `production`;
  - `cf_session` — обязательно `HttpOnly` (подпись HMAC-SHA256 через `SESSION_SECRET`, payload: `role` + `exp`).

### Auth API (минимальный набор)
- `POST /api/auth/login` — сверяет пароль (`timingSafeEqual`) с `DEV_ACCESS_PASSWORD` и `USER_ACCESS_PASSWORD`, выставляет `cf_session` и `cf_mode` (при первом входе `dev` → `"dev"`, `user` → `"user"`), возвращает целевой URL (`/dev` или `/studio/stats`).
- `POST /api/auth/logout` — очищает `cf_session` и редиректит на `/login` *(сохраняя или сбрасывая `cf_mode` — для `dev` удобно сохранять последний режим)*.
- `POST /api/auth/mode` *(только роль `dev`)* — обновляет `cf_mode` (`"user" | "dev"`) при нажатии переключателя в мини-профиле.

### Двойная защита API (defense-in-depth)
- `src/proxy.ts` закрывает страницы и API на границе (редиректы + быстрый `401`/`403`).
- В каждом защищённом Dev Route Handler дополнительно вызывается общий хелпер `requireDevSession()`.
- **Полный список Dev API (только роль `dev`):**
  - `/api/pipeline/run` (`POST` с `source`/`modelProfile`/`AbortSignal`, `GET ?id=` — отдаёт merged `costs` + `detailedCosts` + `validationCosts`, `DELETE`)
  - `/api/runs` *(уже поддерживает фильтры `source`/`status`/`pillar`/`modelProfile`/`from`/`to` и пагинацию `limit`/`offset` без `LIMIT 100`, возвращает `{ runs, total }` через `src/features/analytics/`)* и `/api/runs/[id]`
  - `/api/anchors`
  - `/api/validation` *(обязательный фильтр `targetKind: "generated"`, дополнительно возвращает `costs`, `error`, `stepErrors`)*
  - `/api/regeneration`
  - `/api/punctuation`
  - `/api/compare`
  - `/api/summarize` *(LLM-вызов микро-summary — строго только в Dev)*

> **Доработка существующего Dev-клиента (найдено при аудите 26.12.2026):** `src/features/pipeline-run/api/runs.ts` (`fetchRunsList`), `LoadRunsDialog.tsx` и `ComparePicker.tsx` сейчас вызывают голый `/api/runs` без `limit` и фильтров, а `RunListItem` не включает новые поля (`source`, `modelProfile`, `finalTitle`, `durationMs`, `totalCost`, `verdict`). При реализации/подключении Stage 1–2 стоит сразу прокинуть фильтры/пагинацию и обновить тип `RunListItem` на фронте.

---

## 5. Изолированные мок-каркасы 3 вкладок User Studio

Все 3 вкладки на Этапе 1 **не делают ни одного запроса к БД или API**. Визуальные примеры строятся на чисто статических мок-данных, вынесенных в отдельную папку/модуль (например, `src/features/studio/mocks/`), чтобы на Этапах 2, 3 и 6 их можно было удалить или заменить одним движением:

1. **Статистика** (`/studio/stats`, стартовая вкладка по умолчанию):
   - минимальный визуальный превью-макет с мок-данными по структуре [StatisticsPlan.md](../02-Statistics/StatisticsPlan.md): KPI-карточки экономики/скорости (расходы, цена поста, длительность), краткая сводка надёжности/падений по шагам, вердикты валидации, запас чанков и заглушки под будущие метрики редакции и самообучения.
   - Помечено аккуратным бейджем `Демо-данные`.
2. **Посты** (`/studio/posts`):
   - минимальный мок-пример интерфейса: пустой/демо-вид недельных слотов и карточки поста с пометкой `Демо-данные`.
3. **Самообучение** (`/studio/learning`):
   - минимальный мок-пример интерфейса: заглушка списков правил и предложений по правке промптов с пометкой `Демо-данные`.

---

## 6. Зафиксированные решения по Этапу 1

- **URL-схема:** `/login`, `/studio/posts`, `/studio/stats` (стартовая по умолчанию), `/studio/learning`, `/dev`, `/dev/compare`; `/` редиректит через `src/proxy.ts`.
- **Навигация User Studio:** адаптивная **нижняя скруглённая панель-свитчер** (3 вкладки) + компактная верхняя строка с мини-профилем и `ThemeToggle`.
- **Единый стиль и тема:** «Editorial Studio», `ThemeToggle` переносится в `src/shared/components/` и работает на `/login`, в User Studio и в Dev Workbench.
- **Срок жизни cookie:** строго **30 дней** (`Max-Age=2592000`) для `cf_session` и `cf_mode`.
- **Защита и валидация `.env`:** `USER_ACCESS_PASSWORD`, `DEV_ACCESS_PASSWORD` и `SESSION_SECRET` проверяются **только в auth-конфиге** (не в `src/config/env.ts`, чтобы не ломать CLI-скрипты). Без БД и без JWT — подписанная `HttpOnly` cookie (HMAC-SHA256).
- **Редиректор и защита API:** Next.js 16 **`src/proxy.ts`** (Node.js runtime) + `requireDevSession()` внутри каждого Dev API (`/api/pipeline/*`, `/api/runs/*`, `/api/anchors`, `/api/validation`, `/api/regeneration`, `/api/punctuation`, `/api/compare`, **`/api/summarize`**).
- **Содержимое вкладок на Этапе 1:** минимальные визуальные мок-примеры без подключений к БД/API (статистика — по наброску из `StatisticsPlan.md`), изолированные в `mocks/` для простого удаления.
- **Будущие мутации User Studio** (удаление правил, откат промптов и т.п. на Этапе 6) также будут закрыты проверкой сессии на сервере.

Открытых вопросов по Этапу 1 не осталось — план готов к реализации.
