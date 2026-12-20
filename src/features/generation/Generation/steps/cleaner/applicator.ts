// Применение SEARCH/REPLACE блоков к оригиналу.
import type { ApplyResult, DiffBlock } from "./types";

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
  const applied: DiffBlock[] = [];
  const rejectedBlocks: DiffBlock[] = [];

  for (const block of blocks) {
    const exact = text.indexOf(block.search);
    const hit = exact >= 0 ? { idx: exact, length: block.search.length } : flexibleFind(text, block.search);

    if (!hit) {
      rejected += 1;
      rejectedBlocks.push(block);
      continue;
    }

    text = text.slice(0, hit.idx) + block.replace + text.slice(hit.idx + hit.length);
    applied.push(block);
  }

  return { text, rejected, applied, rejectedBlocks };
}
