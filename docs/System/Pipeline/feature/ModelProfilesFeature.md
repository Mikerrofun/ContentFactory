---

**Дата:** 21.12.2026
**Теги:** #features #pipeline #models

---

## 1. Зачем

Модели жили в двух реестрах (`model-registry.ts`, `claudehub-registry.ts`), профили прогона — ветками прямо в `llm.ts`, а карточка профиля в `RunLauncher.tsx` копировала цепочки и подписи руками. Правка одной цепочки требовала синхронных изменений в 3–4 местах, и UI расходился с фактическим роутингом.

Теперь все профили (`base`, `gemini`, `claudehub`) описаны в одном файле `src/config/model-profiles.ts`: модели, провайдеры, per-case (и per-slot для `drafts`) цепочки, потолки `max_tokens`, тарифы, транспорт и тексты карточки. `llm.ts` только читает конфиг, фронт получает карточку из производного манифеста.

## 2. Архитектура

```
src/config/model-profiles.ts      — единственный источник правды: данные + резолверы
├── base                          — модели с provider-маршрутами, 20 per-case цепочек
├── gemini / claudehub            — транспорт + частичная карта кейсов (только «свои» этапы)
└── резолверы                     — resolveProfileRoute / getProfileCaseChain / isModelProfile
        ↓ реэкспорт                                   ↓ импорт
model-registry.ts, claudehub-registry.ts          llm.ts → маршрут вызова
                                                  model-profiles-manifest.ts → RunLauncher.tsx
```

|Модуль / функция|Ответственность|Принимает → возвращает|Взаимодействия|
|---|---|---|---|
|`MODEL_PROFILES`|Декларация профилей: `models`, `cases`, `transport?`, `card`|—|Читают резолверы и манифест|
|`resolveProfileRoute`|Решение «профиль или база» для кейса|`ModelProfileId, ModelCase, slotLabel?` → `ResolvedProfileRoute \| null`|`MODEL_PROFILES`, `getProfileCaseChain`|
|`MODEL_REGISTRY` / `getCase`|Старый формат `primary/fallback/fallback2` для base|`ModelCase` → `CaseSpec`|Собирается из `BASE_CASES`, реэкспорт в `model-registry.ts`|
|`MODEL_PROFILE_MANIFEST`|Клиент-безопасная вью-модель карточек|— → `ModelProfileView[]`|Строится из `MODEL_PROFILES`, читает `RunLauncher.tsx`|

**Точка ветвления** — единственное место, где `llm.ts` знает о профилях:

```ts
// src/shared/lib/llm/llm.ts
const profileRoute = deps.primary ? null : resolveProfileRoute(getModelProfile(), modelCase, deps.slotLabel);
if (profileRoute) { /* цепочка профиля: свои baseUrl/ключ/reasoningEffort, без отката на OpenRouter */ }
/* база: getCase(modelCase) → primary → fallback → fallback2 */
```

- Профиль без `transport` (`base`) резолвится в `null` и идёт базовой веткой через `getCase()`.
- `clampProfileMaxTokens`: `max(requested ?? DEFAULT_MAX_TOKENS, minMaxTokens)` → `min(maxOutputTokens)`. `minMaxTokens` — нижний порог gemini (thinking делит лимит с текстом), `maxOutputTokens` — потолок вывода модели claudehub.
- `reasoningEffort` берётся из `transport.reasoningEffort.byCase[case] ?? default`.
- Цена: `usage.cost` ответа приоритетнее, иначе тариф модели × токены `usage`; нет ни того, ни другого — цена не считается.
- Манифест строит `chainGroups` по `MODEL_CASES` (одинаковые цепочки и слоты `drafts` схлопываются в одну строку), `tariffs` — уникальные модели с ценой; при `card.show: false` карточка = `null`.

**Границы.** `model-registry.ts` и `claudehub-registry.ts` — тонкие реэкспорты, старые импорты (chunking, retrieval-eval, validation, `provider-fallback`) не тронуты. `PROVIDER_MAX_TOKENS_CAP` переехал в конфиг профилей (`llm/config.ts` реэкспортирует). `ModelProfile` — алиас `ModelProfileId`. `POST /api/pipeline/run` валидирует профиль через `isModelProfile`.

## 3. Потоки данных

```
POST /api/pipeline/run { modelProfile }
    ↓ isModelProfile → "base" | "gemini" | "claudehub"
runWithModelProfile(profile, runPipeline)              // AsyncLocalStorage
    ↓ chatWithFallback(messages, { case, slotLabel })
resolveProfileRoute(getModelProfile(), case, slotLabel)
    ├── null  → getCase(case) → primary → fallback → fallback2 (провайдеры OpenRouter)
    └── route → chain (per-case / per-slot) → clamp maxTokens → buildChat(baseUrl, env-ключ, reasoningEffort)
                ↓ пустой/не-JSON ответ → следующая модель цепочки
                → resolveProfileCost → deps.onCost → { text, model, fallback, cost }

Карточка: MODEL_PROFILES → buildChainGroups / buildTariffs → MODEL_PROFILE_MANIFEST → RunLauncher
```

## 4. Граничные случаи

- Кейс не описан в профиле (`gemini`+`cleaner`, `claudehub`+`retrieve`, judge/чекеры вне карты) → `null` → OpenRouter base.
- Задан `deps.primary` (DI в тестах/скриптах) → профиль-маршрут отключается целиком.
- Нет ключа транспорта → `throw` с именем env-переменной; отката на OpenRouter нет (как и при падении всей цепочки — пробрасывается последняя ошибка).
- У `drafts` нет нужного слота в `slots` → берётся общий `entry.models`.

## 5. Промпты (правки по живым прогонам 21.12.2026)

- `sections.ts` (роль драфтов) — убран автор, добавлен запрет переносить ссылки и служебные техпометки источника (`(puzat.ru)`, `(страница кейса)`, таймкоды): модель тащила их в текст поста.
- `Generation_Cleaner_Prompt.md` — вырезать такие сноски, сохраняя факт.
- `Regeneration_Prompt.md` — в `deep` проверять оборванный контекст после вырезки; запрет служебных пометок и приписок «об этом не сказано»; запрет свежих клише взамен старых.
- `Markers/anti_markers.md` — новый раздел 6 с фразовыми клише из живых прогонов.
- `Validation_AI_Tells_Prompt.md` — новые примеры в М02/М04/М17 (финал-приглашение, фразовые подводки, пустые формулы).
- `Validation_Groundedness_Prompt.md` — правило 9: сверять фактическое соответствие бандлу всего текста, отдельно отмечать техпометки/ссылки в тексте.
