// Нормализация текста промпта, SHA-256 хэш и компактный unified diff для PromptRevision.
import { createHash } from "node:crypto";

export function normalizePromptText(raw: string): string {
  return raw.replace(/\r\n/g, "\n").trim();
}

export function hashPromptText(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

// Компактный построчный diff относительно baseVersion (LCS по строкам с fallback при больших файлах).
export function computeUnifiedDiff(prevText: string, nextText: string): string | null {
  if (prevText === nextText) return null;
  const a = prevText.split("\n");
  const b = nextText.split("\n");

  // Защита от квадратичной памяти на гигантских файлах.
  if (a.length * b.length > 250_000) {
    const removed = a.filter((l) => !b.includes(l)).map((l) => `-${l}`);
    const added = b.filter((l) => !a.includes(l)).map((l) => `+${l}`);
    return [...removed, ...added].join("\n") || null;
  }

  const m = a.length;
  const n = b.length;
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push(`-${a[i]}`);
      i += 1;
    } else {
      lines.push(`+${b[j]}`);
      j += 1;
    }
  }
  while (i < m) {
    lines.push(`-${a[i]}`);
    i += 1;
  }
  while (j < n) {
    lines.push(`+${b[j]}`);
    j += 1;
  }

  return lines.length > 0 ? lines.join("\n") : null;
}
