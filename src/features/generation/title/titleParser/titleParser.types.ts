// Типы мини-парсера заголовков канала → title-examples.
// Связка: парсер → title-examples.md → title-шаг генерации.

// Один пост из веб-превью t.me/s/ (сырой, до фильтров).
export interface RawPost {
  id: string; // message_id из data-post="webpuzat/<id>"
  url: string; // https://t.me/webpuzat/<id>
  date: string | null; // ISO-дата из <time datetime>
  text: string; // сырой текст .tgme_widget_message_text
}

// Заголовок-кандидат после фильтров §4.
export interface TitleCandidate {
  title: string; // первая строка, нормализованная
  id: string;
  url: string;
  date: string | null;
}

// Конфиг запуска (CLI-флаги).
export interface ParserConfig {
  months: number; // горизонт сбора, --months (по умолчанию 6)
  out: string; // путь вывода markdown, --out
  channel: string; // канал без @, по умолчанию webpuzat
  delayMs: number; // задержка между запросами, --delay
}

// Сводка прогона для отчёта/лога.
export interface ParserStats {
  pages: number; // сколько страниц t.me/s/ скачано
  posts: number; // всего постов распознано
  emptyOrService: number; // отброшено: пустые/служебные (http/@/#)
  outOfRange: number; // отброшено: длина вне 10–120
  duplicates: number; // отброшено: дубли
  kept: number; // осталось заголовков
}