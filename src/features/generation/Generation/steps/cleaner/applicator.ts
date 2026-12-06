// Применение SEARCH/REPLACE блоков к оригиналу + защита секции 01.
import type { ApplyResult, DiffBlock } from "./types";

const SECTION_CLOSE = "</section>";

// Диапазон [start, end) секции по id (или null, если секции нет).
export function sectionRange(text: string, id: string): { start: number; end: number } | null {
  const open = `<section id="${id}"`;
  const start = text.indexOf(open);
  if (start < 0) return null;
  const close = text.indexOf(SECTION_CLOSE, start);
  if (close < 0) return null;
  return { start, end: close + SECTION_CLOSE.length };
}

// Подстрока секции по id (или null).
export function extractSection(text: string, id: string): string | null {
  const r = sectionRange(text, id);
  return r ? text.slice(r.start, r.end) : null;
}

// Гибкий поиск по пробелам: пробельные последовательности в search → \s+.
// Возвращает индекс и фактическую длину совпадения в тексте.
function flexibleFind(text: string, search: string): { idx: number; length: number } | null {
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = escaped.replace(/\s+/g, "\\s+");
  const m = new RegExp(pattern).exec(text);
  return m ? { idx: m.index, length: m[0].length } : null;
}

export function applyDiffBlocks(original: string, blocks: DiffBlock[]): ApplyResult {
  let text = original;
  let rejected = 0;

  for (const block of blocks) {
    const exact = text.indexOf(block.search);
    const hit = exact >= 0 ? { idx: exact, length: block.search.length } : flexibleFind(text, block.search);

    if (!hit) {
      rejected += 1;
      continue;
    }

    // Защита секции 01: блок, попадающий в её диапазон, отклоняется.
    const s01 = sectionRange(text, "01");
    if (s01 && hit.idx >= s01.start && hit.idx < s01.end) {
      rejected += 1;
      continue;
    }

    text = text.slice(0, hit.idx) + block.replace + text.slice(hit.idx + hit.length);
  }

  return { text, rejected };
}