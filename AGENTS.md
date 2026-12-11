<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

## Project Documentation Structure

### **ВСЕГДА НАЧИНАЙ С PROJECTMAP**

**Самое важное правило:** Перед началом любой работы смотри на `projectMap.md` — это карта всей проектной документации. Там ты найдешь структуру документов, ссылки на нужные разделы и сможешь быстро определить, какие документы тебе понадобятся для реализации задачи.

### Структура документации

Документация делится на **3 типа**, каждый отвечает за свой аспект:

1. **`features/`** — описание функциональности
   - Новые фичи, компоненты, API endpoints
   - User stories, требования, спецификации
   - Примеры использования

2. **`plan/`** — планирование и архитектура
   - Архитектурные решения
   - Технические планы
   - Roadmap и этапы разработки

3. **`refactoring/`** — рефакторинг и улучшения
   - Технический долг
   - Оптимизация существующего кода
   - Миграции и обновления

### Workflow

1. **Открой `projectMap.md`** и найди нужный раздел
2. **Прочитай соответствующие документы** из `features/`, `plan/` или `refactoring/`
3. **Используй информацию из документов** как основу для реализации
4. **Поддерживай документацию актуальной** — обновляй после изменений
5. **При создании новых фич/планов/рефакторингов** добавляй их в соответствующую папку и обновляй `projectMap.md`

### Принципы работы

- **Документация — источник истины:** Код может устареть, документы показывают актуальное состояние и планы
- **Не дублируй информацию:** Если что-то уже описано в документах, ссылайся на них
- **Обновляй projectMap:** При добавлении новых документов сразу вноси их в карту проекта
