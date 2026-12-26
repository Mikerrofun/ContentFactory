// Утилита: чистка промпт-файлов перед записью в БД.
// Убирает артефакты DOCX→MD (\-\--, \*\*, \#, \" и т.п.), схлопывает пустые строки,
// режет хвостовые пробелы. Правит файлы на месте (in place).
// Запуск: npx tsx src/features/generation/BodyGeneration/scripts/clean-prompt-files.ts [files...]
import { readFileSync, writeFileSync } from "node:fs";

// Снимаем backslash перед markdown-пунктуацией.
const UNESCAPE = /\\([\\`*_{}\[\]()#+\-.!|~"'])/g;

function clean(raw: string): string {
  let t = raw;
  // Снимаем backslash перед markdown-пунктуацией в цикле (двойные \\_ → _ и т.п.).
  let prev: string;
  do {
    prev = t;
    t = t.replace(UNESCAPE, "$1");
  } while (t !== prev);
  t = t
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n");
  t = t.replace(/\n{3,}/g, "\n\n");
  return t.trim() + "\n";
}

const DEFAULT_FILES = [
  "docs/Info_ForGeneration/generation/core/VOICE.md",
  "docs/Info_ForGeneration/generation/core/GUARDRAILS.md",
  "docs/Info_ForGeneration/generation/core/STANDARD.md",
];

const files = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_FILES;

for (const file of files) {
  const before = readFileSync(file, "utf8");
  const after = clean(before);
  const count = (s: string) => (s.match(/\\[-*#]/g) ?? []).length;
  writeFileSync(file, after);
  console.log(`${file}: escapes ${count(before)} → ${count(after)}, lines ${before.split("\n").length} → ${after.split("\n").length}`);
}