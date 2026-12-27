// Детерминированный кодовый fallback синтезатора (SynthesizerAgentPlan §4.3).
// Если LLM после всех ретраев/фолбэков не выдала валидный JSON, шаг валидации
// не падает: замечания объединяются по нормализованной цитате без потерь (degraded: true).
import { SYNTHESIZER_CHECKER_PRIORITY } from "../../config/validation.config";
import type { Severity } from "../checkers/types";
import type { PreparedSynthesizerIssue, SynthesizedIssue, ValidationSummary } from "./types";

const SEVERITY_RANK: Record<Severity, number> = { low: 1, medium: 2, high: 3 };

function normalizeQuoteKey(quote: string): string {
  return quote.replace(/\s+/g, " ").trim().toLowerCase();
}

function priorityIndex(checkerId: string): number {
  const idx = (SYNTHESIZER_CHECKER_PRIORITY as readonly string[]).indexOf(checkerId);
  return idx === -1 ? SYNTHESIZER_CHECKER_PRIORITY.length : idx;
}

export function buildFallbackSummary(
  items: PreparedSynthesizerIssue[],
  meta: {
    round: number;
    model: string | null;
    cost: number;
    promptVersion: string | null;
    attempts: number;
    error: string;
  },
): ValidationSummary {
  // Группируем по нормализованной цитате: закрывает и дубли (quote, checkerId),
  // и совпадение точной quote между разными чекерами.
  const groups = new Map<string, PreparedSynthesizerIssue[]>();
  for (const item of items) {
    const key = normalizeQuoteKey(item.quote);
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }

  const issues: SynthesizedIssue[] = [];
  for (const bucket of groups.values()) {
    // Элементы уже отсортированы по (paragraphIndex, charStart); первый задаёт локацию и цитату.
    const sortedByPriority = [...bucket].sort(
      (a, b) => priorityIndex(a.checkerId) - priorityIndex(b.checkerId),
    );
    const first = bucket[0];
    const checkers = [...new Set(sortedByPriority.map((x) => x.checkerId))];
    const sourceIds = bucket.map((x) => x.id);
    const claimId = sortedByPriority.find((x) => x.claimId)?.claimId;

    let maxSeverity: Severity = "low";
    for (const x of bucket) {
      if (SEVERITY_RANK[x.severity] > SEVERITY_RANK[maxSeverity]) maxSeverity = x.severity;
    }

    const uniqueReasons: string[] = [];
    const seenReasons = new Set<string>();
    for (const x of sortedByPriority) {
      const trimmed = x.reason.trim();
      if (trimmed && !seenReasons.has(trimmed)) {
        seenReasons.add(trimmed);
        uniqueReasons.push(trimmed);
      }
    }

    const agreedByBoth =
      bucket.some((x) => x.agreedByBoth === true) || checkers.length >= 2;

    issues.push({
      paragraph: first.paragraph,
      quote: first.quote,
      ...(claimId ? { claimId } : {}),
      checkers,
      severity: maxSeverity,
      agreedByBoth,
      sourceIds,
      reason: uniqueReasons.join("\n"),
    });
  }

  return {
    round: meta.round,
    inputCount: items.length,
    issues,
    dropped: [],
    degraded: true,
    error: meta.error,
    model: meta.model,
    cost: meta.cost,
    goodCost: 0,
    promptVersion: meta.promptVersion,
    attempts: meta.attempts,
  };
}
