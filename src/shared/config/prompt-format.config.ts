// Единый стандарт разметки промпта (секции 00..09, маркеры якоря, заголовки блоков [ID]).
// Используется в retrieval (assemble), BodyGeneration (assemble) и Generation (cleaner/guard).

export const ANCHOR_MARKERS = {
  start: "=== НАЧАЛО ЯКОРЯ ===",
  end: "=== КОНЕЦ ЯКОРЯ ===",
} as const;

export const SECTION_CLOSE = "</section>";

// Заголовки блоков ролей бандла привязаны к [ID] («## Фактура-донор [CASE_0008]»),
// чтобы обычные markdown-подзаголовки внутри текста не считались границей нового блока.
export const BLOCK_HEADER_ID_REGEX = /^## .+\[[A-Z]+[-_]\d+\]\s*$/gm;

export function sectionOpenTag(id: string, source: string): string {
  return `<section id="${id}" source="${source}">`;
}

// Префикс открывающего тега секции для поиска без привязки к значению source.
export function sectionOpenPrefix(id: string): string {
  return `<section id="${id}"`;
}
