// Изоморфная детерминированная утилита для микро-прохода пробелов и применения
// валидированных Span-Edit правок к базовому тексту.
// Не импортирует серверные зависимости — используется бэкендом и оффлайн-реконструкцией в /compare.

export interface ApplicablePunctuationEdit {
  paragraph: string; // "P1".."Pn" | "ALL"
  source: "rule" | "llm";
  category: "punctuation" | "orthography" | "typography";
  status: "applied" | "rejected";
  find: string;
  replace: string;
  reason: string;
  start?: number;
  end?: number;
  // Номер раунда stateful-ретрая (1..N), чтобы реконструкция применяла накопленные правки
  // строго в том же порядке, в котором они модифицировали текст в рантайме.
  round?: number;
}

export interface ApplicablePunctuationDiff {
  edits: ApplicablePunctuationEdit[];
}

export interface TypographyRuleResult {
  textAfterRules: string;
  ruleEdits: ApplicablePunctuationEdit[];
}

interface TextSpan {
  index: number; // 1-based
  label: string; // "P1".."Pn"
  start: number;
  end: number;
  text: string;
}

function findParagraphSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  const parts = text.split(/\n\s*\n/);
  let cursor = 0;
  let pIndex = 0;

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) {
      cursor += part.length;
      continue;
    }
    const found = text.indexOf(trimmed, cursor);
    if (found === -1) continue;
    pIndex += 1;
    const end = found + trimmed.length;
    spans.push({ index: pIndex, label: `P${pIndex}`, start: found, end, text: trimmed });
    cursor = end;
  }

  return spans;
}

function parseParagraphNumber(label: string): number | null {
  const match = label.trim().match(/^P(\d+)$/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return n >= 1 ? n : null;
}

function makeSnippet(line: string, matchStart: number, matchLen: number, replace: string): { find: string; replace: string } {
  const ctxStart = Math.max(0, matchStart - 10);
  const ctxEnd = Math.min(line.length, matchStart + matchLen + 10);
  const prefix = line.slice(ctxStart, matchStart);
  const match = line.slice(matchStart, matchStart + matchLen);
  const suffix = line.slice(matchStart + matchLen, ctxEnd);
  return {
    find: `${prefix}${match}${suffix}`,
    replace: `${prefix}${replace}${suffix}`,
  };
}

// Бесплатный строго идемпотентный микро-проход пробелов и пустых строк.
// Не трогает тире/дефисы, кавычки, е/ё и отступы списков.
export function applyTypographyRules(text: string): TypographyRuleResult {
  const ruleEdits: ApplicablePunctuationEdit[] = [];

  // 1. Хвостовые горизонтальные пробелы в конце каждой строки.
  let current = text.replace(/[ \t]+(?=\r?\n|$)/g, (match, offset: number) => {
    const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
    const snippetStart = Math.max(lineStart, offset - 12);
    const prefix = text.slice(snippetStart, offset);
    ruleEdits.push({
      paragraph: "ALL",
      source: "rule",
      category: "typography",
      status: "applied",
      find: `${prefix}${match}`,
      replace: prefix,
      reason: "Удалены хвостовые пробелы в конце строки",
    });
    return "";
  });

  // 2. 3+ переноса строки подряд → один пустой абзац (\n\n).
  current = current.replace(/\r?\n(?:[ \t]*\r?\n){2,}/g, (match) => {
    const hasCrlf = match.includes("\r\n");
    const replacement = hasCrlf ? "\r\n\r\n" : "\n\n";
    if (match === replacement) return match;
    ruleEdits.push({
      paragraph: "ALL",
      source: "rule",
      category: "typography",
      status: "applied",
      find: match,
      replace: replacement,
      reason: "Убраны лишние пустые строки подряд",
    });
    return replacement;
  });

  // 3. Внутри каждого абзаца: пробел перед знаком и множественные горизонтальные пробелы.
  const spans = findParagraphSpans(current);
  if (spans.length === 0) return { textAfterRules: current, ruleEdits };

  const rebuilt: string[] = [];
  let cursor = 0;

  for (const span of spans) {
    rebuilt.push(current.slice(cursor, span.start));
    const lines = span.text.split("\n");
    const fixedLines = lines.map((line) => {
      let nextLine = line;

      // Сначала убираем пробелы перед знаками препинания (не в начале строки).
      nextLine = nextLine.replace(/(?<=\S)[ \t]+([,.!?:;])/g, (match, punct: string, offset: number) => {
        const snippet = makeSnippet(nextLine, offset, match.length, punct);
        ruleEdits.push({
          paragraph: span.label,
          source: "rule",
          category: "typography",
          status: "applied",
          find: snippet.find,
          replace: snippet.replace,
          reason: `Убран пробел перед «${punct}»`,
        });
        return punct;
      });

      // Затем схлопываем множественные горизонтальные пробелы внутри строки (отступы в начале не трогаем).
      nextLine = nextLine.replace(/(?<=\S)[ \t]{2,}/g, (match, offset: number) => {
        const snippet = makeSnippet(nextLine, offset, match.length, " ");
        ruleEdits.push({
          paragraph: span.label,
          source: "rule",
          category: "typography",
          status: "applied",
          find: snippet.find,
          replace: snippet.replace,
          reason: "Лишние пробелы заменены на один",
        });
        return " ";
      });

      return nextLine;
    });

    rebuilt.push(fixedLines.join("\n"));
    cursor = span.end;
  }

  rebuilt.push(current.slice(cursor));
  return { textAfterRules: rebuilt.join(""), ruleEdits };
}

function resolveSpanInParagraph(
  paragraphText: string,
  edit: ApplicablePunctuationEdit,
): { start: number; end: number } | null {
  if (!edit.find) return null;

  if (
    typeof edit.start === "number" &&
    typeof edit.end === "number" &&
    edit.start >= 0 &&
    edit.end >= edit.start &&
    edit.end <= paragraphText.length &&
    paragraphText.slice(edit.start, edit.end) === edit.find
  ) {
    return { start: edit.start, end: edit.end };
  }

  const first = paragraphText.indexOf(edit.find);
  if (first === -1) return null;
  if (paragraphText.indexOf(edit.find, first + 1) !== -1) return null;
  return { start: first, end: first + edit.find.length };
}

function applySingleRoundEdits(
  workingText: string,
  roundEdits: ApplicablePunctuationEdit[],
): string {
  const spans = findParagraphSpans(workingText);
  const byParagraph = new Map<number, ApplicablePunctuationEdit[]>();
  for (const edit of roundEdits) {
    const pNum = parseParagraphNumber(edit.paragraph);
    if (!pNum || pNum > spans.length) continue;
    const list = byParagraph.get(pNum) ?? [];
    list.push(edit);
    byParagraph.set(pNum, list);
  }

  const rebuilt: string[] = [];
  let cursor = 0;

  for (const span of spans) {
    rebuilt.push(workingText.slice(cursor, span.start));
    const editsForParagraph = byParagraph.get(span.index);
    if (!editsForParagraph || editsForParagraph.length === 0) {
      rebuilt.push(span.text);
      cursor = span.end;
      continue;
    }

    const resolved: Array<{ start: number; end: number; replace: string }> = [];
    for (const edit of editsForParagraph) {
      const range = resolveSpanInParagraph(span.text, edit);
      if (!range) continue;
      resolved.push({ start: range.start, end: range.end, replace: edit.replace });
    }

    // Применяем с конца абзаца к началу, пропуская любые случайно пересекающиеся диапазоны.
    resolved.sort((a, b) => b.start - a.start);
    let nextParagraph = span.text;
    let lastStart = Number.POSITIVE_INFINITY;
    for (const item of resolved) {
      if (item.end > lastStart) continue;
      nextParagraph = `${nextParagraph.slice(0, item.start)}${item.replace}${nextParagraph.slice(item.end)}`;
      lastStart = item.start;
    }

    rebuilt.push(nextParagraph);
    cursor = span.end;
  }

  rebuilt.push(workingText.slice(cursor));
  return rebuilt.join("");
}

// Применяет валидированные applied-правки к базовому тексту.
// Раунды ретрая применяются последовательно (1 → N), а внутри каждого раунда и абзаца
// спаны сортируются по убыванию start и подставляются с конца к началу, чтобы смещения
// индексов предыдущих правок не сдвигали последующие.
export function applyPunctuationEdits(
  baseText: string,
  diff: ApplicablePunctuationDiff | null | undefined,
): string {
  const applied = (diff?.edits ?? []).filter((e) => e.status === "applied");
  if (applied.length === 0) return baseText;

  const hasRuleEdits = applied.some((e) => e.source === "rule");
  let workingText = hasRuleEdits ? applyTypographyRules(baseText).textAfterRules : baseText;

  const llmEdits = applied.filter((e) => e.source === "llm");
  if (llmEdits.length === 0) return workingText;

  const byRound = new Map<number, ApplicablePunctuationEdit[]>();
  for (const edit of llmEdits) {
    const round = typeof edit.round === "number" && edit.round >= 1 ? edit.round : 1;
    const list = byRound.get(round) ?? [];
    list.push(edit);
    byRound.set(round, list);
  }

  const sortedRounds = [...byRound.keys()].sort((a, b) => a - b);
  for (const round of sortedRounds) {
    workingText = applySingleRoundEdits(workingText, byRound.get(round)!);
  }

  return workingText;
}
