---

**Дата:** 25.12.2026
**Теги:** #features #frontend #auth #session #frontend-split #studio #dev-workbench

---

# Фича: разделение фронтенда на Dev Workbench и User Studio + вход по паролям `.env`

## 1. Зачем

До этого фронтенд был одним контуром без входа: любой, кто открывал `/`, попадал в дашборд отладки пайплайна (SSE-лаунчер, 10 шагов, `/compare`, запуск/удаление прогонов). Не было ни ролей, ни разделения «технического» и «пользовательского» интерфейсов, ни запоминания того, где пользователь был в прошлый раз.

Фича (Этап 1 из `docs/System/Learning/plan/LearningPlan.md`, план — `docs/System/Learning/plan/01-FrontendSplitAndAuth/FrontendSplitAndAuthPlan.md`, коммит `2cf7fae`) делает следующее:

- делит один Next.js-проект на два контура: **Dev Workbench** (`/dev`, `/dev/compare`) и **User Studio** (`/studio/stats`, `/studio/posts`, `/studio/learning`);
- закрывает оба контура паролями из `.env` (роли `user` и `dev`), без БД и без JWT;
- выдаёт подписанную HttpOnly cookie-сессию `cf_session` на 30 дней и запоминает последний режим в cookie `cf_mode` (тоже 30 дней);
- на `/` делает серверный редирект через `src/proxy.ts`: нет сессии → `/login`, есть → `/dev` (если `cf_mode=dev` и роль `dev`) или `/studio/stats`;
- добавляет User Studio с единым стилем «Editorial Studio»: тонкая шапка с мини-профилем и `ThemeToggle`, нижняя скруглённая панель-свитчер из 3 вкладок; вкладки на этом этапе — статические мок-каркасы без обращений к БД/API.

## 2. Где/что уже было

Новая генерация и новый дизайн не писались — переиспользовано всё, что уже работало:

- **Дизайн-система «Editorial Studio»** (`src/app/globals.css` — токены в `:root` и `@theme inline`, `src/app/layout.tsx` — шрифты Inter + Spectral, `THEME_INIT_SCRIPT`, тема `localStorage["cf.theme"]`) — общая для обоих контуров и `/login`, не менялась.
- **`ThemeToggle`** жил в `src/features/pipeline-run/ui/common/ThemeToggle.tsx`; перенесён в `src/shared/components/ThemeToggle.tsx` (импорт в `Dashboard` и `CompareView` обновлён), чтобы не было кросс-импортов между фичами.
- **Дашборд пайплайна** (`src/features/pipeline-run/`: `Dashboard`, `RunLauncher`, `RunGrid`, `StepBlock`, блоки шагов, снапшот, стор `cf.pipeline-run.v1`) — логика и SSE-контракт не тронуты; дашборд переехал на `/dev`, сравнение — на `/dev/compare`, старый `src/app/compare/page.tsx` удалён. В `ComparePicker` ссылки `/compare?...` заменены на `/dev/compare?...`, в `CompareView` — `href="/"` на `href="/dev"`; в шапку `Dashboard` добавлены `MiniProfile contour="dev"` и подпись «· Dev Workbench».
- **Зависимость `swr`** (≈4 КБ) добавлена в `package.json` для чтения `/api/auth/session` в мини-профиле.
- **`next.config.ts`** дополнен блоком `headers()` с security-заголовками (см. §3.6).

## 3. Реализация

### 3.1. Auth-ядро — `src/shared/lib/auth/`

| Файл | Ответственность |
|---|---|
| `types.ts` | Клиент-безопасные типы (без серверных импортов): `AuthRole = "user" \| "dev"`, `AuthMode = AuthRole`, `SessionPayload { role, exp }`, `AuthSession { role, mode }`. |
| `config.ts` | Единственное место чтения и валидации `USER_ACCESS_PASSWORD`, `DEV_ACCESS_PASSWORD`, `SESSION_SECRET`. `getAuthConfig()` кэширует конфиг и бросает `AuthConfigError`, если переменная пустая, `SESSION_SECRET` короче 32 символов или оба пароля совпадают. `resolveRole(password, config)` сравнивает пароль с обоими через SHA-256-дайджесты и `timingSafeEqual`, без раннего выхода. Намеренно не подключено к `src/config/env.ts`, чтобы CLI-скрипты (`chunk`, `retrieve`, `generate`, `bot` и др.) работали без веб-паролей. |
| `session.ts` | `SESSION_COOKIE = "cf_session"`, `MODE_COOKIE = "cf_mode"`, `AUTH_COOKIE_MAX_AGE = 2_592_000` (30 дней). `createSessionToken(role, secret)` → `base64url(JSON{role, exp}).base64url(HMAC-SHA256(payload, SESSION_SECRET))`, где `exp = nowSec + 2_592_000`. `verifySessionToken(token, secret)` проверяет ровно одну точку-разделитель, подпись (`timingSafeEqual`), роль (`user`/`dev`) и срок. `resolveMode(rawMode, role)` возвращает `"dev"` только если `cf_mode === "dev"` **и** роль `dev`, иначе `"user"`. `authCookieOptions(httpOnly)` — `httpOnly`, `secure: true`, `path: "/"`, `maxAge: 30 дней`, `sameSite: "lax"` в production и `"none"` в development (превью открывается в iframe). |
| `server.ts` | `getServerSession()` — читает cookie через `next/headers` и проверяет токен; `requireDevSession()` — возвращает готовый `Response` (`401` без сессии, `403` для роли `user`, `503 { code: "auth_not_configured" }` при `AuthConfigError`) или `null`, если доступ разрешён. |
| `http.ts` | `authConfigErrorResponse(error)` — единый `503 { error, code: "auth_not_configured" }`; `getClientKey(request)` — IP из `x-forwarded-for` (первый адрес) или `x-real-ip` для rate-limit. |
| `rate-limit.ts` | In-memory лимитер входа: окно 10 минут, максимум 10 попыток на ключ (IP); `consumeLoginAttempt(key)` расходует попытку, `resetLoginAttempts(key)` вызывается после успешного входа. Живёт в памяти процесса (без БД). |

### 3.2. Граница авторизации — `src/proxy.ts`

Next.js 16 `proxy()` (бывший `middleware.ts`, Node.js runtime — поэтому `process.env` и `node:crypto` доступны напрямую). Матчер исключает `_next`, `__nextjs`, `favicon.ico` и статику.

```text
Любой запрос
├── /api/auth/login, /api/auth/logout → пропускаем всегда (OPEN_AUTH_API)
├── getAuthConfig() бросает AuthConfigError:
│     ├── /api/*        → 503 { code: "auth_not_configured" }
│     ├── /login        → пропускаем (форма сама покажет баннер)
│     └── остальные     → redirect /login?error=config
├── Нет / невалидная сессия (подпись, роль, exp):
│     ├── /login        → пропускаем
│     ├── /api/*        → 401 «Требуется вход»
│     └── страницы      → redirect /login
└── Сессия валидна (роль user | dev):
      ├── / или /login → redirect по cf_mode: dev → /dev, иначе /studio/stats
      ├── роль user → /dev* → redirect /studio/stats
      │                Dev API (/api/pipeline, /api/runs, /api/anchors, /api/validation,
      │                /api/regeneration, /api/punctuation, /api/compare, /api/summarize) → 403
      └── роль dev → доступ в оба контура
```

`/api/auth/session` и `/api/auth/mode` не входят в `OPEN_AUTH_API`: без сессии их отсекает proxy (`401`), а с сессией они сами проверяют её через `getServerSession()`.

### 3.3. Auth API — `src/app/api/auth/*`

| Роут | Что делает |
|---|---|
| `POST /api/auth/login` | rate-limit по IP (`429` при 10 попытках за 10 минут); тело `{ password }` — строка длиной 1..512 (`400` иначе); `resolveRole` → неверный пароль `401`; при успехе сбрасывает счётчик попыток, ставит `cf_session` (HttpOnly, 30 дней) и `cf_mode` (= роль), возвращает `{ role, mode, redirectTo }` (`/dev` или `/studio/stats`). |
| `POST /api/auth/logout` | Очищает `cf_session` (`value: ""`, `maxAge: 0`); `cf_mode` не трогает — dev после повторного входа вернётся в свой последний контур. Возвращает `{ ok: true, redirectTo: "/login" }`. |
| `POST /api/auth/mode` | Только роль `dev` (`401` без сессии, `403` для `user`); валидирует `mode ∈ {"user", "dev"}` (`400` иначе); ставит `cf_mode`; возвращает `{ mode, redirectTo }`. |
| `GET /api/auth/session` | Для мини-профиля: `{ authenticated: true, role, mode }` или `401 { authenticated: false }`; при нехватке env — `503 auth_not_configured`. |

**Двойная защита API (defense-in-depth).** Все Dev Route Handlers дополнительно вызывают `requireDevSession()` первой строкой: `api/pipeline/run`, `api/runs`, `api/runs/[id]`, `api/anchors`, `api/validation`, `api/regeneration`, `api/punctuation`, `api/compare`, `api/summarize`. Даже если запрос как-то минует `proxy.ts`, роут сам ответит `401`/`403`/`503`.

### 3.4. Фича `src/features/auth/`

| Файл | Ответственность |
|---|---|
| `api/auth-client.ts` | `fetchSession()` (`cache: "no-store"`, `401` → `{ authenticated: false }`), `loginRequest(password)`, `logoutRequest()`, `setModeRequest(mode)`; текст ошибки читается из поля `error` ответа с запасным вариантом. |
| `model/use-session.ts` | `SESSION_KEY = "/api/auth/session"`; `useSession()` — `useSWR(SESSION_KEY, fetchSession, { shouldRetryOnError: false })`. |
| `ui/LoginScreen.tsx` | Экран входа: один пароль, роль определяет сервер; переключатель «показать/скрыть пароль» (`aria-pressed`), `autoComplete="current-password"`, `aria-invalid` и `aria-describedby` на ошибке, `role="alert"`, `ThemeToggle` в углу. При `?error=config` (или пропе `configError`) показывает баннер с именами недостающих переменных. После входа синхронно обновляет SWR-кэш (`mutate(SESSION_KEY, { authenticated: true, role, mode }, { revalidate: false })`), затем `router.replace(redirectTo)` + `router.refresh()`. |
| `ui/MiniProfile.tsx` | Компактный профиль для обоих контуров (`contour: "studio" \| "dev"`): метка роли («Dev · Полный доступ» / «User · Редакция»), для роли `dev` — кнопка переключения «В Studio» / «В Dev» (`POST /api/auth/mode` → `mutate()` → `router.push(redirectTo)` + `router.refresh()`), кнопка «Выйти» (`POST /api/auth/logout` → `router.replace("/login")` + `router.refresh()`). Кнопки помечены `data-snapshot-hide`, ошибки — локальным `role="alert"`. |

### 3.5. User Studio — `src/features/studio/` и маршруты `src/app/studio/*`

- `ui/StudioShell.tsx` — оболочка: sticky-шапка (`ContentFactory · Studio`, `ThemeToggle`, `MiniProfile contour="studio"`), `<main class="mx-auto max-w-6xl">`, `<StudioDock />`, обёртка `<MotionConfig reducedMotion="user">`.
- `ui/StudioDock.tsx` — фиксированная нижняя скруглённая панель-свитчер с 3 вкладками: «Посты» (`/studio/posts`), «Статистика» (`/studio/stats`), «Самообучение» (`/studio/learning`); активная вкладка — `aria-current="page"` + motion-пилюля (`layoutId="studio-dock-active"`), отступ под `env(safe-area-inset-bottom)`; на мобильном иконка над подписью, на `sm+` — в строку.
- `src/app/studio/layout.tsx` — метаданные «User Studio» + `StudioShell`; `src/app/studio/page.tsx` → `redirect("/studio/stats")`; страницы `stats`, `posts`, `learning` рендерят соответствующие view.
- Вкладки (все — на статических моках, каждая с бейджем «Демо-данные», ни одного запроса к БД/API):
  - **Статистика** (`StatsView`): `KpiRow`, `SpendSection` (динамика расходов и разбивка по шагам), `ReliabilitySection` (надёжность/падения по шагам), `QualitySection` (валидация, чекеры, топ-проблемы, углы DraftJudge, качество Eval, таблица профилей), `InventorySection` (запас чанков по типам/пилларам), `ReservedSection` (слоты под Этапы 3 и 5); переключатель периода `7 дней / 30 дней / 90 дней` (`PillTabs`) меняет срез мока (`getStatsMock(period)`).
  - **Посты** (`PostsView`): недельный выпуск 7 слотов × 3 варианта, статусы (`На ревью` / `Утверждён` / `Генерируется`), пиллар, угол/профиль/оценка судьи у варианта, архив выпусков с HED.
  - **Самообучение** (`LearningView`): колонки правил «Активные правила» / «Кандидаты» (`support ≥ 3`, `conflict = 0`) / «Вето / откат», предложения по правке промптов с диффом и локальными demo-кнопками «Согласовать / Отклонить / Вернуть», история версий промптов и журнал эпизодов.
- Изолированное удаляемое: `mocks/stats.mock.ts`, `mocks/posts.mock.ts`, `mocks/learning.mock.ts`, `model/stats.types.ts`, `model/posts.types.ts`, `model/learning.types.ts`. Общие: `ui/common/*` (`StudioPageHeader`, `StudioCard` + `SectionTitle`/`StudioCardHeader`, `PillTabs`, `DemoBadge`), `lib/format.ts` (форматирование чисел `ru-RU`), публичные экспорты — `src/features/studio/index.ts`.

### 3.6. Маршруты, метаданные и заголовки безопасности

- `src/app/dev/page.tsx` — `<Dashboard />` (метаданные «Dev Workbench»), `src/app/dev/compare/page.tsx` — `CompareView` в `Suspense` (метаданные «Сравнение прогонов»).
- `src/app/page.tsx` — запасной `redirect("/login")`, если `proxy.ts` не сработал.
- `src/app/login/page.tsx` — `LoginScreen` в `Suspense` (требуется из-за `useSearchParams`), метаданные «Вход».
- `src/app/layout.tsx` — `title.template = "%s · ContentFactory"`, `description` про User Studio и Dev Workbench.
- `next.config.ts` → `headers()` на `/(.*)`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=63072000`, `X-Frame-Options: SAMEORIGIN` (приложение с авторизованным UI; превью v0 снимает framing-заголовки, поэтому iframe не страдает), `Permissions-Policy: camera=(), microphone=(), geolocation=()`.

### 3.7. Переменные окружения

```bash
USER_ACCESS_PASSWORD=<пароль роли user>
DEV_ACCESS_PASSWORD=<пароль роли dev>
SESSION_SECRET=<случайная строка ≥ 32 символов, например openssl rand -base64 32>
```

- `SESSION_SECRET` — не «session string» в cookie, а **ключ HMAC-SHA256** для подписи токена `cf_session`; клиенту он не передаётся и в cookie не хранится.
- Сама строка сессии — значение cookie `cf_session`: `base64url({"role","exp"}) + "." + base64url(HMAC-SHA256)`; её нельзя подделать без `SESSION_SECRET`, а срок и роль проверяются при каждом запросе.
- Без переменных веб-часть отвечает `503 { code: "auth_not_configured" }`, `/login` показывает баннер о нехватке переменных, остальные страницы редиректят на `/login?error=config`.

## 4. UI

- **`/login`** — двухколоночный экран в стиле «Editorial Studio»: слева манифест «Редакционный конвейер в одном окне» и две карточки-описания контуров (User Studio — посты/статистика/самообучение; Dev Workbench — прогоны, 11 шагов и сравнение), справа карточка «Вход в кабинет» с одним полем пароля (иконка глаза для показа пароля, автофокус), баннер конфигурации, кнопка «Войти»/«Проверяю…», сноска «Сессия хранится 30 дней в защищённой HttpOnly-cookie». `ThemeToggle` — в правом верхнем углу. На узких экранах колонки складываются в одну.
- **User Studio** — тонкая sticky-шапка (лого-плашка с `Feather`, «ContentFactory · Studio», `ThemeToggle`, `MiniProfile`), контент `max-w-6xl`, снизу плавающая панель-свитчер из 3 вкладок (одинаково удобна на телефоне и на десктопе). Все 3 вкладки помечены бейджем «Демо-данные».
- **Dev Workbench** (`/dev`, `/dev/compare`) — прежний дашборд и сравнение; в шапке добавлен `MiniProfile` с кнопкой «В Studio» (только для роли `dev`) и тот же `ThemeToggle` из `src/shared/components/`.
- **Мини-профиль** — метка роли со статус-точкой (primary для `dev`, `ink-3` для `user`), кнопка смены контура (иконка `ArrowLeftRight`, подпись на `md+`), иконка выхода `LogOut`; на телефоне подпись роли скрыта.

## 5. Поток данных

```text
1) Вход
   /login → POST /api/auth/login { password }
     → getAuthConfig() + consumeLoginAttempt(IP) + resolveRole(password)
     → Set-Cookie cf_session (HttpOnly, HMAC, 30 дней) + cf_mode = role (30 дней)
     → { role, mode, redirectTo } → mutate(SESSION_KEY) → router.replace(/dev | /studio/stats)

2) Каждый запрос (страница или API)
   src/proxy.ts
     └─ verifySessionToken(cookie cf_session) → { role, exp }
        ├─ нет сессии: /api/* → 401 JSON; страницы → /login
        ├─ / или /login: cf_mode + роль → /dev (dev) или /studio/stats
        ├─ роль user × /dev* → /studio/stats; × Dev API → 403
        └─ иначе → следующий handler (Dev API дополнительно вызывает requireDevSession())

3) Мини-профиль
   useSession() (SWR) → GET /api/auth/session → { authenticated, role, mode }
   dev: «В Studio»/«В Dev» → POST /api/auth/mode { mode } → Set-Cookie cf_mode
        → { mode, redirectTo } → router.push + router.refresh
   «Выйти» → POST /api/auth/logout → cf_session очищена (cf_mode остаётся)
        → router.replace("/login") + router.refresh

4) Вкладки User Studio
   SSR-страницы /studio/{stats,posts,learning} → view на локальных моках (0 сетевых запросов данных)
```

## 6. Почему так, а не иначе

- **Без БД и JWT.** Cookie `payload.HMAC-SHA256` — самодостаточная подписанная сессия: не нужны таблицы аккаунтов, сессии в БД и внешние библиотеки; `HttpOnly` защищает от чтения из JS, подпись — от подделки роли/срока.
- **Валидация env только в `src/shared/lib/auth/config.ts`.** Глобальный `src/config/env.ts` используется CLI-скриптами; вынос веб-паролей туда сломал бы `chunk`/`retrieve`/`generate`/`bot` без веб-переменных.
- **`src/proxy.ts` вместо `middleware.ts`.** В Next.js 16 это актуальное имя; Node.js runtime позволяет читать `process.env` и проверять HMAC прямо на границе.
- **Двойная защита.** Proxy даёт быстрый редирект/401/403 на границе, `requireDevSession()` в каждом Dev-роуте страхует от обхода и от прямых вызовов.
- **`SameSite=None; Secure` в development.** Превью v0 открывается в iframe (кросс-сайтовый контекст) — без этого cookie не отправлялась бы; в production используется `Lax`.
- **`cf_mode` переживает logout.** Dev после выхода и повторного входа возвращается в свой последний контур; роль `user` не может получить режим `dev`, даже если cookie `cf_mode` подменена (`resolveMode` проверяет роль).
- **Моки изолированы в `mocks/` и `model/`.** На Этапах 2/3/5 их можно удалить и подключить реальные данные (`/api/studio/stats` и т.д.), не трогая оболочку, док и навигацию.
- **In-memory rate-limit.** Достаточен против перебора пароля на одном инстансе; ограничения (сброс при рестарте, отдельный счётчик на инстанс) осознанны — аккаунты в БД и аудит-лог отложены на следующие этапы.
- **`X-Frame-Options: SAMEORIGIN`.** Приложение содержит авторизованный UI; превью v0 снимает framing-заголовки, поэтому разработка не страдает.

## 7. Проверка

- `npx tsc --noEmit` — чисто; `npx eslint` по новым/изменённым файлам — чисто.
- HTTP: `/` без сессии → `307 /login`; `/api/runs` без сессии → `401`; неверный пароль → `401`; 10 попыток → `429`; роль `user`: `/dev` → `307 /studio/stats`, Dev API → `403`, `/api/auth/mode` → `403`; роль `dev`: `/` и `/login` → `307 /dev`, `/dev` и `/dev/compare` → `200`, смена `cf_mode` меняет целевой редирект `/`; подделанная подпись cookie → `307 /login`; `logout` очищает `cf_session`.
- Браузер (Chrome, 1280×800 и 390×844, светлая и тёмная темы): `/login` → вход → 3 вкладки User Studio → переключение Dev ⇄ Studio → выход. Видео-превью с QA-чек-листом приложено к сообщению Этапа 1.
- Без переменных окружения вход не «открывается по умолчанию»: страницы ведут на `/login?error=config`, API отвечает `503`.

## 8. Что дальше

- Этап 2 (`02-Statistics`): вкладка «Статистика» подключается к реальным данным (`/api/studio/stats`), `mocks/stats.mock.ts` удаляется.
- Этап 3 (`03-Depletion`): учёт износа чанков (`depletion`) и `ChunkDepletionLedger`.
- Этап 4 (`04-Cron`): недельный крон-конвейер 7×3 (`ReviewSet` + `PipelineRun`).
- Этап 5 (`05-EditorialWorkspace`): «Посты» — живой недельный выпуск, слепое сравнение, редактор.
- Этап 6 (`06-SelfLearningEngine`): «Самообучение» — движок правил/предложений/эпизодов.
- Аккаунты и инвайт-коды в БД, аудит-лог входов и CSP (пока не задаётся; при включении — начинать с `Content-Security-Policy-Report-Only`).
