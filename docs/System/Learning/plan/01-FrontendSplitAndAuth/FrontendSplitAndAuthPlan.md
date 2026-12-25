> **Статус: РЕАЛИЗОВАНО (25.12.2026, ветка `frontend-split`).**
> **Этап 1** в системе [LearningPlan.md](../LearningPlan.md).
> План архитектуры и потоков данных финализирован 25.12.2026; карта реализации — в §7.
> Минимальный этап: разделить фронтенд на два контура (Dev и User), закрыть доступ паролями из `.env` (с валидацией только в auth-конфиге), добавить cookie-сессию на 30 дней с авто-редиректом через `src/proxy.ts`, единый стиль/тему и 3 вкладки User Studio с изолированными мок-данными без подключений к БД и API.

---

# Этап 1. Разделение фронтенда на Dev и User + Доступ и профили

**Главная цель:** минимальными правками отделить техническую панель разработчика (SSE-лаунчер, 11 шагов, `/dev/compare`, запуск/удаление прогонов) от пользовательского кабинета, защитить оба контура паролями из `.env`, запоминать последний режим (`user` / `dev`) в cookie на 30 дней и сохранить единый визуальный стиль «Editorial Studio» с переключением темы в обоих контурах и на `/login`.

---

## 1. Два контура в одном Next.js приложении

Оба фронтенда живут в одном проекте (общая дизайн-система «Editorial Studio» из `src/app/globals.css`, шрифты и тема из `src/app/layout.tsx`), но изолированы по маршрутам (Next.js App Router), layout'ам и API:

| Контур | Маршруты | Кто пользуется | Что внутри на Этапе 1 | Какие API использует |
|---|---|---|---|---|
| **Корень** | `/` | Все | Серверный редирект через `src/proxy.ts`: нет сессии → `/login`; есть сессия → по cookie `cf_mode` (`/dev` или `/studio/stats`) | — |
| **Вход** | `/login` | Все неавторизованные | Минимальная форма ввода пароля в стиле «Editorial Studio» + ThemeToggle | `POST /api/auth/login` |
| **User Studio** (пользовательский кабинет) | `/studio/posts`, `/studio/stats`, `/studio/learning` (`/studio` → редирект на `/studio/stats`) | Копирайтер, редактор, владелец | Единый shell с нижней скруглённой панелью-свитчером (3 вкладки, адаптивна под телефон и десктоп) + компактный мини-профиль с ThemeToggle + лёгкие мок-каркасы без запросов к БД/API (легко удаляются на Этапах 2/3/5) | Только `POST /api/auth/logout` и переключение режима `POST /api/auth/mode` (данные вкладок — 100% статика) |
| **Dev Workbench** (отладка пайплайна) | `/dev`, `/dev/compare` | Разработчик / владелец | Текущий Dashboard (`src/features/pipeline-run/`): SSE-лаунчер (Exact/Random/Batch), профиль моделей, 11 раскрываемых шагов, загрузка из БД, HTML-снапшот + текущий CompareView + мини-профиль с кнопкой перехода в User Studio | `/api/pipeline/run`, `/api/runs`, `/api/runs/[id]`, `/api/anchors`, `/api/validation`, `/api/regeneration`, `/api/punctuation`, `/api/compare`, `/api/summarize` |

Правки существующих ссылок при переезде `/dev`:

- `src/features/pipeline-run/ui/compare/ComparePicker.tsx`: `/compare?...` → `/dev/compare?...`;
- `src/features/pipeline-run/ui/compare/CompareView.tsx`: `href="/"` → `href="/dev"`.

`localStorage`-ключи `cf.pipeline-run.v1` и `cf.theme` остаются на том же origin — история прогонов и тема сохранятся.

---

## 2. Единый стиль, тема и нижняя навигация User Studio

### Общий стиль и ThemeToggle
- Оба контура и `/login` наследуют корневые `src/app/layout.tsx` и `src/app/globals.css` (палитра «Editorial Studio», шрифты Inter + Spectral, скрипт `THEME_INIT_SCRIPT` и ключ `localStorage["cf.theme"]`).
- `ThemeToggle` вынесен из фичи разработчика в `src/shared/components/ThemeToggle.tsx` — единый переиспользуемый компонент для `/login`, User Studio и Dev Workbench (без кросс-импортов между фичами).

### Навигация User Studio (mobile-first)
- Внизу экрана: закруглённая плавающая панель-свитчер (dock/pill) с 3 вкладками: Посты (`/studio/posts`), Статистика (`/studio/stats`), Самообучение (`/studio/learning`). Одинаково удобно на телефоне (под большой палец, с `safe-area-inset-bottom`) и на компьютере (компактно по центру снизу).
- Сверху (тонкая шапка): бренд `ContentFactory · Studio` + компактный мини-профиль и ThemeToggle.

### Мини-профиль (в обоих контурах)
- отображает роль (`Dev · Полный доступ` или `User · Редакция`);
- для роли `dev`: кнопка «В Dev» / «В Studio» (обновляет `cf_mode` и переводит в другой контур);
- кнопка «Выйти» (`POST /api/auth/logout` → `/login`).

---

## 3. Пароли в .env и изоляция auth-конфига

Переменные в `.env` (обязательные для веб-авторизации):

- `USER_ACCESS_PASSWORD` → роль `user` (доступ только в User Studio);
- `DEV_ACCESS_PASSWORD` → роль `dev` (доступ в Dev Workbench и User Studio);
- `SESSION_SECRET` → секрет для HMAC-SHA256 подписи session cookie (без БД и без JWT, минимум 32 символа).

Где валидируется: только в `src/shared/lib/auth/config.ts`, который вызывается auth-роутами и `src/proxy.ts`. В глобальный `src/config/env.ts` эти переменные не добавляются — CLI-скрипты (chunk, retrieve, generate, bot и др.) продолжают работать без веб-паролей. При отсутствии переменных в веб-части — явная ошибка конфигурации (доступ не открывается «по умолчанию»): API отвечает `503 { code: "auth_not_configured" }`, страницы ведут на `/login?error=config` с баннером.

Без БД на Этапе 1: таблицы аккаунтов не создаются.

---

## 4. Сессия (30 дней), cookie cf_mode и src/proxy.ts

Для Next.js 16.4.6: `middleware.ts` официально переименован в `src/proxy.ts` (экспорт `proxy()`), по умолчанию работает в Node.js runtime. Чтение `process.env` и HMAC-проверка подписи выполняются прямо там.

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
- Обе cookie (`cf_session` и `cf_mode`): `Max-Age = 2592000` (30 дней), `Path=/`, `Secure=true`;
- `SameSite`: `Lax` в production, `None` в development (превью v0 открывается в iframe и требует кросс-сайтовую cookie);
- `cf_session` — обязательно `HttpOnly`, payload `{ role, exp }` + подпись HMAC-SHA256 через `SESSION_SECRET`.

### Auth API

- `POST /api/auth/login` — сверяет пароль (`timingSafeEqual` по SHA-256-дайджестам) с `DEV_ACCESS_PASSWORD` и `USER_ACCESS_PASSWORD`, выставляет `cf_session` и `cf_mode` (`dev` → `dev`, `user` → `user`), возвращает целевой URL (`/dev` или `/studio/stats`). Есть in-memory лимит попыток (10 неудач за 10 минут на IP → `429`).
- `POST /api/auth/logout` — очищает `cf_session`, `cf_mode` сохраняется (dev вернётся в свой последний контур).
- `POST /api/auth/mode` (только роль `dev`) — обновляет `cf_mode` (`user` | `dev`).
- `GET /api/auth/session` — возвращает `{ authenticated, role, mode }` для мини-профиля (SWR).

### Двойная защита API (defense-in-depth)

- `src/proxy.ts` закрывает страницы и API на границе (редиректы + быстрый 401/403).
- В каждом защищённом Dev Route Handler дополнительно вызывается `requireDevSession()` (`src/shared/lib/auth/server.ts`): `/api/pipeline/run` (POST/GET/DELETE), `/api/runs`, `/api/runs/[id]`, `/api/anchors`, `/api/validation`, `/api/regeneration`, `/api/punctuation`, `/api/compare`, `/api/summarize`.

---

## 5. Изолированные мок-каркасы 3 вкладок User Studio

Все 3 вкладки на Этапе 1 не делают ни одного запроса к БД или API. Мок-данные вынесены в `src/features/studio/mocks/` (и типы — в `src/features/studio/model/`), чтобы на Этапах 2, 3 и 5 их можно было удалить или заменить одним движением. Каждая вкладка помечена бейджем «Демо-данные».

- **Статистика** (`/studio/stats`, стартовая вкладка): KPI-карточки экономики/скорости (расходы, цена успешного и эффективная цена поста, прогнозы недели/месяца, длительность), динамика расходов и разбивка по 8 шагам, надёжность/падения по шагам и пост-обработка, вердикты валидации, 5 чекеров, топ-проблемы, углы `DraftJudge`, качество Eval, таблица профилей моделей, запас чанков по типам/пилларам и зарезервированные слоты под Этапы 3 и 5. Переключатель периода `7д / 30д / 90д` меняет срез мок-данных.
- **Посты** (`/studio/posts`): недельный выпуск 7 слотов × 3 варианта — карточки слотов с пилларом, статусом (`На ревью` / `Утверждён` / `Генерируется`), вариантами с углом, профилем и оценкой судьи, а также архив выпусков с HED.
- **Самообучение** (`/studio/learning`): колонки правил (активные / кандидаты / вето), предложения по правке промптов с диффом и локальными (демо) кнопками «Согласовать / Отклонить / Вернуть», история версий промптов и журнал эпизодов.

---

## 6. Зафиксированные решения по Этапу 1

- URL-схема: `/login`, `/studio/posts`, `/studio/stats` (стартовая по умолчанию), `/studio/learning`, `/dev`, `/dev/compare`; `/` редиректит через `src/proxy.ts`.
- Навигация User Studio: адаптивная нижняя скруглённая панель-свитчер (3 вкладки) + компактная верхняя строка с мини-профилем и ThemeToggle.
- Единый стиль и тема: «Editorial Studio», ThemeToggle перенесён в `src/shared/components/`.
- Срок жизни cookie: строго 30 дней (`Max-Age=2592000`) для `cf_session` и `cf_mode`.
- Защита и валидация `.env`: только в `src/shared/lib/auth/config.ts` (не в `src/config/env.ts`). Без БД и без JWT.
- Редиректор и защита API: `src/proxy.ts` + `requireDevSession()` в каждом Dev API.
- Содержимое вкладок: минимальные визуальные мок-примеры без подключений к БД/API, изолированные в `mocks/`.
- Будущие мутации User Studio (Этап 5) также будут закрыты проверкой сессии на сервере.

---

## 7. Реализация (карта файлов)

**Auth-ядро (`src/shared/lib/auth/`)**
- `types.ts` — `AuthRole`, `AuthMode`, `AuthSession` (без серверных импортов, клиент-безопасно);
- `config.ts` — чтение и валидация `USER_ACCESS_PASSWORD`, `DEV_ACCESS_PASSWORD`, `SESSION_SECRET`, `resolveRole` (constant-time сравнение);
- `session.ts` — подпись/проверка токена HMAC-SHA256, имена и опции cookie, `resolveMode`;
- `server.ts` — `getServerSession()`, `requireDevSession()` для Route Handlers;
- `http.ts` — единый ответ `503 auth_not_configured` и ключ клиента для rate-limit;
- `rate-limit.ts` — in-memory лимит попыток входа.

**Граница и auth API**
- `src/proxy.ts` — защита страниц/API, редиректы по сессии и `cf_mode`, 401/403/503;
- `src/app/api/auth/login/route.ts`, `logout/route.ts`, `mode/route.ts`, `session/route.ts`.

**Фича `src/features/auth/`**
- `api/auth-client.ts`, `model/use-session.ts` (SWR), `ui/MiniProfile.tsx`, `ui/LoginScreen.tsx`.

**Фича `src/features/studio/`**
- `ui/StudioShell.tsx`, `ui/StudioDock.tsx`, `ui/common/*` (заголовок, карточки, `PillTabs`, `DemoBadge`);
- `ui/stats/*` (`StatsView`, `KpiRow`, `SpendSection`, `ReliabilitySection`, `QualitySection`, `InventorySection`, `ReservedSection`);
- `ui/posts/PostsView.tsx`, `ui/learning/LearningView.tsx`;
- `model/*.types.ts` + `mocks/stats.mock.ts`, `mocks/posts.mock.ts`, `mocks/learning.mock.ts` — всё удаляемое/заменяемое на следующих этапах;
- `lib/format.ts` — форматирование чисел (`ru-RU`).

**Маршруты (`src/app/`)**
- `page.tsx` (запасной редирект), `login/page.tsx`, `studio/layout.tsx`, `studio/page.tsx`, `studio/stats|posts|learning/page.tsx`, `dev/page.tsx`, `dev/compare/page.tsx` (старый `compare/page.tsx` удалён).
- `layout.tsx` — `title.template = "%s · ContentFactory"`, метаданные у каждого сегмента.

**Безопасность ответов**
- `next.config.ts` → `headers()`: `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`.

**Зависимости**: добавлен `swr` (≈4 КБ) для чтения `/api/auth/session` и синхронизации мини-профиля.

### Переменные окружения

```bash
USER_ACCESS_PASSWORD=<пароль роли user>
DEV_ACCESS_PASSWORD=<пароль роли dev>
SESSION_SECRET=<openssl rand -base64 32>
```

Без них веб-часть отвечает `503 auth_not_configured`, а `/login` показывает баннер о нехватке переменных.

---

## 8. Проверка Этапа 1

- `npx tsc --noEmit` — чисто (кроме pre-existing ошибок `scripts/probe-structure.ts`, не относящихся к этапу);
- `npx eslint` по всем новым/изменённым файлам — чисто;
- HTTP-проверки: `/` → `307 /login`; без сессии `/api/runs` → `401`; неверный пароль → `401`; 10 неудач → `429`;
- роль `user`: `/dev` → `307 /studio/stats`, `/api/runs` → `403`, `/api/auth/mode` → `403`;
- роль `dev`: `/` и `/login` → `307 /dev`; `/dev` и `/dev/compare` → `200`; переключение `cf_mode` меняет целевой редирект `/`;
- подделанная подпись cookie → `307 /login`; `logout` очищает `cf_session`;
- браузерная проверка (Chrome, 1280×800 и 390×844): `/login` → вход → все 3 вкладки User Studio (светлая и тёмная тема) → переключение Dev ⇄ Studio → выход.

---

## 9. Что остаётся за рамками Этапа 1

- Подключение вкладок к реальным данным: «Статистика» — Этап 2 (`/api/studio/stats`), «Посты» — Этап 3, «Самообучение» — Этап 5; моки из `src/features/studio/mocks/` при этом удаляются.
- Аккаунты/инвайт-коды в БД и аудит-лог (замена env-паролей без смены контракта cookie-сессии).
- CSP (сейчас не задаётся; при включении начинать с `Content-Security-Policy-Report-Only`).
