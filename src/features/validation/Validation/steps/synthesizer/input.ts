// Пре-группировка и сортировка входящих замечаний 5 чекеров для синтезатора.
// Замечания привязываются к абзацам [P1]..[Pn] и сортируются по близости в тексте,
// чтобы дубли (как внутри x2-прогона, так и между чекерами) шли строго подряд.
import {
  buildParagraphSpans,
  numberParagraphs,
  parseParagraphLabel,
  type ParagraphSpan,
} from "../analyst/metrics";
import type { CheckerEntry } from "../checkers/types";
import type { PreparedSynthesizerIssue } from "./types";

const CHECKER_ORDER = ["groundedness", "compliance", "voice_tone", "ai_tells", "structure"];

function locateQuote(
  text: string,
  spans: ParagraphSpan[],
  quote: string,
  paragraphHint?: string,
): { paragraphIndex: number; paragraph: string; charStart: number } {
  if (spans.length === 0) return { paragraphIndex: 1, paragraph: "P1", charStart: 0 };

  // В первую очередь ищем внутри указанного чекером абзаца, чтобы повторяющиеся фразы
  // из разных абзацев не сваливались в первый абзац текста.
  const hintedNum = parseParagraphLabel(paragraphHint);
  if (hintedNum !== null && hintedNum >= 1 && hintedNum <= spans.length) {
    const pSpan = spans[hintedNum - 1];
    const slice = text.slice(pSpan.start, pSpan.end);
    let inPara = slice.indexOf(quote);
    if (inPara === -1) {
      inPara = slice.toLowerCase().indexOf(quote.toLowerCase());
    }
    if (inPara !== -1) {
      return {
        paragraphIndex: pSpan.index,
        paragraph: pSpan.label,
        charStart: pSpan.start + inPara,
      };
    }
  }

  let charStart = text.indexOf(quote);
  if (charStart === -1) {
    charStart = text.toLowerCase().indexOf(quote.toLowerCase());
  }
  if (charStart === -1) {
    if (hintedNum !== null && hintedNum >= 1 && hintedNum <= spans.length) {
      const pSpan = spans[hintedNum - 1];
      return { paragraphIndex: hintedNum, paragraph: pSpan.label, charStart: pSpan.start };
    }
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
  const spans = buildParagraphSpans(text);

  // Собираем замечания в фиксированном порядке чекеров.
  const orderedChecks = [...checks].sort(
    (a, b) => checkerOrderIndex(a.checkerId) - checkerOrderIndex(b.checkerId),
  );

  const rawItems: Array<Omit<PreparedSynthesizerIssue, "id">> = [];
  for (const entry of orderedChecks) {
    for (const issue of entry.issues) {
      const loc = locateQuote(text, spans, issue.quote, issue.paragraph);
      rawItems.push({
        paragraph: loc.paragraph,
        paragraphIndex: loc.paragraphIndex,
        charStart: loc.charStart,
        checkerId: entry.checkerId,
        severity: issue.severity,
        agreedByBoth: Boolean(issue.agreedByBoth),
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
  const numberedText = numberParagraphs(text);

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
