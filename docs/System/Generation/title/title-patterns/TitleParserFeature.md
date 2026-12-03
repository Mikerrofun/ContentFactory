# Отчёт: мини-парсер заголовков канала → title-examples

> Реализация плана `docs/System/Generation/title/PlanTitleParser.md`.
> Связка: парсер → `title-examples.md` → title-шаг генерации.

## Что сделано

Мини-парсер собирает заголовки постов канала `webpuzat` за N месяцев из
публичного веб-превью `t.me/s/` и пишет Markdown-список в
`docs/Info_ForGeneration/Skills/title-examples.md`. Без БД/LLM, идемпотентно
(перезапуск перезаписывает файл).

**Заголовок = первая непустая строка каждого поста** (без анализа форматирования).
Посты с фото не отличаются от текстовых — заголовок берём из первого поста
любого типа.

## Файлы

| Файл | Назначение |
|------|-----------|
| `src/features/generation/title/titpeParser/titpeParser.ts` | скрипт (CLI + сбор + фильтры + вывод) |
| `src/features/generation/title/titpeParser/titpeParser.types.ts` | типизация (`RawPost`, `TitleCandidate`, `ParserConfig`, `ParserStats`) |
| `src/features/generation/title/titpeParser/__tests__/titpeParser.test.ts` | тесты (без сети) |

## Запуск

```bash
npm run parse:titles                       # 6 месяцев, out по умолчанию
npm run parse:titles -- --months 6 --out docs/Info_ForGeneration/Skills/title-examples.md
npm run parse:titles -- --channel webpuzat --delay 1500
```

Флаги: `--months` (6), `--out`, `--channel` (webpuzat), `--delay` (мс, 1500).

## Метод

- Превью: `https://t.me/s/<channel>` — публично, без токена.
- Пагинация: `?before=<message_id>`, идём вглубь до даты > N месяцев.
- Задержка `--delay` мс между запросами (rate-limit).
- Парс HTML (regex, без новых зависимостей): посты — граница `data-post="channel/<id>"`,
  текст — `tgme_widget_message_text` (`<br>`→`\n`, снятие тегов, decode entities),
  дата — `<time datetime>`, ссылка — `t.me/channel/<id>`.

## Как определяется заголовок

1. Из блока поста берём `tgme_widget_message_text`.
2. `<br>`/`</p>` → `\n`, прочие теги снимаются, HTML-сущности раскодируются —
   это только очистка, форматирование (жирный/курс) не анализируется.
3. `firstLine` — первая непустая строка после split по `\n`.
4. Нормализуем пробелы → это и есть заголовок.

## Фильтры (§4)

1. Первая непустая строка; пропуск пустых и служебных (`http`/`@`/`#`).
2. Длина 10–120 символов.
3. Дедуп по нормализованному тексту (lower, без лишних пробелов).
4. Сортировка: свежие сверху (по дате).

> Детект фото убран: фото-посты не отличаются, заголовок берём из первого поста
> любого типа.

## Вывод

```markdown
# Примеры заголовков (webpuzat, посты, полгода)

- Заголовок 1
- Заголовок 2
```

## Решённые открытые вопросы (§8 плана)

1. **HTML-парсер** — regex по классам, без `cheerio`/`node-html-parser` (0 новых зависимостей).
2. **Дата/ссылка в markdown** — не кладём, только заголовки (как в §5 плана).
3. **Диапазон длины** — 10–120 символов.
4. **Путь скрипта** — `src/features/generation/title/titpeParser/titpeParser.ts` (вместо `src/scripts/telegram/`).

## Тесты

`node --import tsx --test src/features/generation/title/titpeParser/__tests__/*.test.ts`

Покрыто: распознавание постов/даты/первой строки; отбрасывание служебных;
дедуп; фильтр длины; сортировка; формат markdown. Без сети. 6/6 pass.

## Проверки

- `npx tsc --noEmit` — без ошибок.
- `npx eslint src/features/generation/title/titpeParser` — без замечаний.

## Замечания

- Скрипт сетевой: первый реальный прогон пишет `title-examples.md`. Разборы
  («почему работает») добавляет пользователь поверх списка.
- Лимит 200 страниц — предохранитель от бесконечного цикла; для 6 месяцев хватает с запасом.