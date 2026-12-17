// Кодовые метрики паспорта (§3.5): детерминированно из сырого текста, без LLM.
// Модель блок /metrics/ не пишет (если пришлёт — оркестратор заменяет целиком кодовым).
// Счётчики маркеров — distinct labels детектора (кап 20/ключ, MAX_MARKERS_PER_KEY).
import { LONG_SENTENCE_WORDS } from "../../config/validation.config";
import { detectMarkers, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { PassportMetrics } from "./types";

// Разбивка на абзацы по пустым строкам — та же, что использует prompt ([P1], [P2], ...).
export function splitParagraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

export interface ParagraphSpan {
  index: number; // 1-based
  label: string; // "P1".."Pn"
  start: number;
  end: number;
}

// Строит карту символьных границ абзацев [start, end) в исходном тексте.
export function buildParagraphSpans(text: string, paragraphs: string[] = splitParagraphs(text)): ParagraphSpan[] {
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

// Нумерует абзацы текста как [P1] ... \n\n [P2] ...
export function numberParagraphs(text: string): string {
  return splitParagraphs(text).map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");
}

// Форматирует 0-based paragraphIndex из паспорта аналитика в 1-based тег [P1]..[Pn].
export function formatParagraphTag(zeroBasedIndex: number): string {
  return `[P${zeroBasedIndex + 1}]`;
}

// Форматирует массив 0-based paragraphIndexes в 1-based список [P1, P3].
export function formatParagraphTags(zeroBasedIndexes: readonly number[]): string {
  return `[${zeroBasedIndexes.map((i) => `P${i + 1}`).join(", ")}]`;
}

// Разбирает метку абзаца "P1".."Pn" в 1-based номер или возвращает null при невалидном формате.
export function parseParagraphLabel(label: string | null | undefined): number | null {
  if (!label) return null;
  const match = label.trim().match(/^P(\d+)$/);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  return num >= 1 ? num : null;
}

function splitSentences(text: string): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return [];
  return (flat.match(/[^.!?…]+[.!?…]+/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

function wordCount(sentence: string): number {
  return sentence.split(/\s+/).filter(Boolean).length;
}

// Число длинных тире (—) на 1000 символов текста.
export function computePassportMetrics(text: string, rules: MarkerRule[]): PassportMetrics {
  const paragraphs = splitParagraphs(text);
  const sentences = splitSentences(text);
  const words = sentences.map(wordCount);
  const totalWords = words.reduce((a, b) => a + b, 0);
  const longCount = words.filter((n) => n > LONG_SENTENCE_WORDS).length;
  const markers = detectMarkers(text, rules);
  const dashCount = (text.match(/—/g) ?? []).length;
  return {
    textLen: text.length,
    paragraphCount: paragraphs.length,
    paragraphs: paragraphs.map((p) => ({ chars: p.length })),
    avgSentenceWords: sentences.length ? totalWords / sentences.length : 0,
    longSentenceShare: sentences.length ? longCount / sentences.length : 0,
    antiCount: markers.anti.length,
    bioCount: markers.bio.length,
    emotionalCount: markers.emotional.length,
    fearClosedCount: markers.fear.length,
    fearClosed: markers.fear,
    dashDensity: text.length ? (dashCount * 1000) / text.length : 0,
  };
}
