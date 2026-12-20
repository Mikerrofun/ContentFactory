// Детерминированный кодовый diff перегенерации (oldText -> regeneratedText) + дельта анти-маркеров.
import { splitParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import { detectMarkers, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { ParagraphDiffItem, RegenerationDiff, UsedPromptFile } from "../types/regeneration.types";

type RawOp = { type: "equal"; text: string } | { type: "remove"; text: string } | { type: "add"; text: string };

// LCS по абзацам: вставка или удаление абзаца не превращает весь хвост поста в ложные modified.
function diffParagraphLists(oldParas: string[], newParas: string[]): ParagraphDiffItem[] {
  const m = oldParas.length;
  const n = newParas.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (oldParas[i] === newParas[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldParas[i] === newParas[j]) {
      ops.push({ type: "equal", text: oldParas[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "remove", text: oldParas[i] });
      i += 1;
    } else {
      ops.push({ type: "add", text: newParas[j] });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "remove", text: oldParas[i] });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "add", text: newParas[j] });
    j += 1;
  }

  // Схлопываем соседние серии remove + add попарно в modified.
  const items: ParagraphDiffItem[] = [];
  let cursor = 0;
  while (cursor < ops.length) {
    const op = ops[cursor];
    if (op.type === "equal") {
      items.push({ index: items.length + 1, status: "unchanged", before: op.text, after: op.text });
      cursor += 1;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (cursor < ops.length && ops[cursor].type !== "equal") {
      if (ops[cursor].type === "remove") removed.push(ops[cursor].text);
      else added.push(ops[cursor].text);
      cursor += 1;
    }
    const paired = Math.min(removed.length, added.length);
    for (let k = 0; k < paired; k += 1) {
      items.push({ index: items.length + 1, status: "modified", before: removed[k], after: added[k] });
    }
    for (let k = paired; k < removed.length; k += 1) {
      items.push({ index: items.length + 1, status: "removed", before: removed[k], after: null });
    }
    for (let k = paired; k < added.length; k += 1) {
      items.push({ index: items.length + 1, status: "added", before: null, after: added[k] });
    }
  }

  return items;
}

function tokenizeWords(text: string): string[] {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

// LCS-длина по словам с O(min(m, n)) памятью для честной оценки доли изменённого текста.
function computeWordEditRatio(oldText: string, newText: string): number {
  const oldWords = tokenizeWords(oldText);
  const newWords = tokenizeWords(newText);
  const denom = Math.max(oldWords.length, newWords.length);
  if (denom === 0) return 0;

  const [rows, cols] = oldWords.length >= newWords.length ? [oldWords, newWords] : [newWords, oldWords];
  let prev = new Uint32Array(cols.length + 1);
  let curr = new Uint32Array(cols.length + 1);
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = 0; j < cols.length; j += 1) {
      if (rows[i] === cols[j]) {
        curr[j + 1] = prev[j] + 1;
      } else {
        curr[j + 1] = prev[j + 1] >= curr[j] ? prev[j + 1] : curr[j];
      }
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }

  const common = prev[cols.length];
  return Number(((denom - common) / denom).toFixed(4));
}

export function computeRegenerationDiff(params: {
  oldText: string;
  regeneratedText: string;
  markerRules: MarkerRule[];
  usedFiles: UsedPromptFile[];
}): RegenerationDiff {
  const oldParas = splitParagraphs(params.oldText);
  const newParas = splitParagraphs(params.regeneratedText);
  const paragraphs = diffParagraphLists(oldParas, newParas);

  const changedParagraphs = paragraphs.filter((p) => p.status !== "unchanged").length;
  const totalParagraphs = paragraphs.length;
  const editRatio = totalParagraphs > 0 ? Number((changedParagraphs / totalParagraphs).toFixed(4)) : 0;
  const wordEditRatio = computeWordEditRatio(params.oldText, params.regeneratedText);

  const antiCountBefore = detectMarkers(params.oldText, params.markerRules).anti.length;
  const antiCountAfter = detectMarkers(params.regeneratedText, params.markerRules).anti.length;

  return {
    paragraphs,
    changedParagraphs,
    totalParagraphs,
    editRatio,
    wordEditRatio,
    lenBefore: params.oldText.length,
    lenAfter: params.regeneratedText.length,
    antiCountBefore,
    antiCountAfter,
    usedFiles: params.usedFiles,
  };
}
