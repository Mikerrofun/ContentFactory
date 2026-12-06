// Парсер SEARCH/REPLACE блоков (формат Aider) из сырого ответа cleaner.
import type { DiffBlock } from "./types";

const SEARCH = "<<<<<<< SEARCH";
const DIVIDER = "=======";
const REPLACE = ">>>>>>> REPLACE";

export function parseDiffBlocks(raw: string): DiffBlock[] {
  const lines = raw.split(/\r?\n/);
  const blocks: DiffBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (lines[i].trim() !== SEARCH) {
      i += 1;
      continue;
    }

    const searchLines: string[] = [];
    i += 1;
    while (i < lines.length && lines[i].trim() !== DIVIDER) {
      searchLines.push(lines[i]);
      i += 1;
    }
    if (i >= lines.length) break; // нет разделителя — битый блок
    i += 1; // пропускаем =======

    const replaceLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== REPLACE) {
      replaceLines.push(lines[i]);
      i += 1;
    }
    if (i >= lines.length) break; // нет закрытия — битый блок
    i += 1; // пропускаем >>>>>>> REPLACE

    const search = searchLines.join("\n");
    if (search.length === 0) continue; // пустой SEARCH — игнорируем
    blocks.push({ search, replace: replaceLines.join("\n") });
  }

  return blocks;
}