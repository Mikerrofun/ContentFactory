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
