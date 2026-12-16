// Пре-группировка и сортировка входящих замечаний 5 чекеров для синтезатора.
// Замечания привязываются к абзацам [P1]..[Pn] и сортируются по близости в тексте,
// чтобы дубли (как внутри x2-прогона, так и между чекерами) шли строго подряд.
import { splitParagraphs } from "../analyst/metrics";
import type { CheckerEntry } from "../checkers/types";
import type { PreparedSynthesizerIssue } from "./types";

const CHECKER_ORDER = ["groundedness", "compliance", "voice_tone", "ai_tells", "structure"];

interface ParagraphSpan {
  index: number; // 1-based
  label: string; // "P1".."Pn"
  start: number;
  end: number;
}

function buildParagraphSpans(text: string, paragraphs: string[]): ParagraphSpan[] {
  const spans: ParagraphSpan[] = [];
  let cursor = 0;
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i];
    const found = text.indexOf(p, cursor);
    const start = found !== -1 ? found : cursor;
    const end = start + p.length;
    spans.push({ index: i + 1, label: `P${i + 1}`, start, end });
    if (found !== -1) cursor = end;
  }
  return spans;
}

function locateQuote(
  text: string,
  spans: ParagraphSpan[],
  quote: string,
): { paragraphIndex: number; paragraph: string; charStart: number } {
  if (spans.length === 0) return { paragraphIndex: 1, paragraph: "P1", charStart: 0 };

  let charStart = text.indexOf(quote);
  if (charStart === -1) {
    charStart = text.toLowerCase().indexOf(quote.toLowerCase());
  }
  if (charStart === -1) {
    return { paragraphIndex: 1, paragraph: "P1", charStart: 0 };
  }

  // Если цитата охватывает границу абзацев, берём первый абзац, в котором она начинается.
  const hit = spans.find((s) => charStart < s.end) ?? spans[spans.length - 1];
  return { paragraphIndex: hit.index, paragraph: hit.label, charStart };
}

function checkerOrderIndex(checkerId: string): number {
  const idx = CHECKER_ORDER.indexOf(checkerId);
  return idx === -1 ? CHECKER_ORDER.length : idx;
}

export function prepareSynthesizerInput(text: string, checks: CheckerEntry[]): PreparedSynthesizerIssue[] {
  const paragraphs = splitParagraphs(text);
  const spans = buildParagraphSpans(text, paragraphs);

  // Собираем замечания в фиксированном порядке чекеров.
  const orderedChecks = [...checks].sort(
    (a, b) => checkerOrderIndex(a.checkerId) - checkerOrderIndex(b.checkerId),
  );

  const rawItems: Array<Omit<PreparedSynthesizerIssue, "id">> = [];
  for (const entry of orderedChecks) {
    for (const issue of entry.issues) {
      const loc = locateQuote(text, spans, issue.quote);
      rawItems.push({
        paragraph: loc.paragraph,
        paragraphIndex: loc.paragraphIndex,
        charStart: loc.charStart,
        checkerId: entry.checkerId,
        severity: issue.severity,
        ...(issue.claimId ? { claimId: issue.claimId } : {}),
        quote: issue.quote,
        reason: issue.reason,
      });
    }
  }

  // Сортировка по близости в тексте: (paragraphIndex ASC, charStart ASC, claimId ASC, checkerId ASC).
  rawItems.sort((a, b) => {
    if (a.paragraphIndex !== b.paragraphIndex) return a.paragraphIndex - b.paragraphIndex;
    if (a.charStart !== b.charStart) return a.charStart - b.charStart;
    const claimCmp = (a.claimId ?? "").localeCompare(b.claimId ?? "");
    if (claimCmp !== 0) return claimCmp;
    return a.checkerId.localeCompare(b.checkerId);
  });

  return rawItems.map((item, idx) => ({
    id: `I${idx + 1}`,
    ...item,
  }));
}

export function buildSynthesizerUserMessage(
  text: string,
  items: PreparedSynthesizerIssue[],
  lastError: string | null,
): string {
  const paragraphs = splitParagraphs(text);
  const numberedText = paragraphs.map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");

  const payload = items.map((item) => ({
    id: item.id,
    paragraph: item.paragraph,
    checkerId: item.checkerId,
    severity: item.severity,
    ...(item.claimId ? { claimId: item.claimId } : {}),
    quote: item.quote,
    reason: item.reason,
  }));

  const parts = [
    "## Текст поста",
    numberedText,
    "",
    "## Список входящих замечаний (inputIssues)",
    JSON.stringify(payload, null, 2),
  ];

  if (lastError) {
    parts.push(
      "",
      `## Ошибка предыдущей попытки (исправь её в новом ответе)\n${lastError}`,
    );
  }

  return parts.join("\n");
}
