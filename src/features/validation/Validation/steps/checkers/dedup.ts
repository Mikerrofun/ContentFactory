// Span-Overlap дедупликация x2-ансамбля и ступенчатая агрегация severity чекеров.
import {
  AI_TELLS_M20_PATTERN,
  ENSEMBLE_OVERLAP_CONTAINMENT_MIN,
  ENSEMBLE_OVERLAP_IOU_MIN,
  FULL_SAFETY_SINGLE_CHECKERS,
  HIGH_ONLY_SAFETY_SINGLE_CHECKERS,
  SAFETY_CHECKERS,
  WARN_ONLY_CHECKERS,
} from "../../config/validation.config";
import type { CheckerIssue, LocatedCheckerIssue, Severity } from "./types";

const SAFETY_SET = new Set<string>(SAFETY_CHECKERS);
const FULL_SAFETY_SINGLE_SET = new Set<string>(FULL_SAFETY_SINGLE_CHECKERS);
const HIGH_ONLY_SAFETY_SINGLE_SET = new Set<string>(HIGH_ONLY_SAFETY_SINGLE_CHECKERS);
const WARN_ONLY_SET = new Set<string>(WARN_ONLY_CHECKERS);
const SEVERITY_RANK: Record<Severity, number> = { low: 1, medium: 2, high: 3 };

function normalizeReasonKey(reason: string): string {
  return reason.replace(/\s+/g, " ").trim().toLowerCase();
}

function maxSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

function capToMedium(sev: Severity): Severity {
  return sev === "high" ? "medium" : sev;
}

function isM20Issue(checkerId: string, reason: string): boolean {
  return checkerId === "ai_tells" && AI_TELLS_M20_PATTERN.test(reason);
}

// Убираем точные дубли внутри одного слота (один и тот же span + одинаковый reason),
// не склеивая разные механизмы в одной цитате одного слота.
function dedupWithinSlot(issues: LocatedCheckerIssue[]): LocatedCheckerIssue[] {
  const result: LocatedCheckerIssue[] = [];
  const byKey = new Map<string, number>();

  for (const item of issues) {
    const key = `${item.span.start}:${item.span.end}:${normalizeReasonKey(item.reason)}`;
    const existingIdx = byKey.get(key);
    if (existingIdx === undefined) {
      byKey.set(key, result.length);
      result.push(item);
    } else {
      const prev = result[existingIdx];
      result[existingIdx] = {
        ...prev,
        claimId: prev.claimId ?? item.claimId,
        severity: maxSeverity(prev.severity, item.severity),
      };
    }
  }
  return result;
}

function mergeReasons(reasonA: string, reasonB: string): string {
  const a = reasonA.trim();
  const b = reasonB.trim();
  if (normalizeReasonKey(a) === normalizeReasonKey(b)) return a;
  return `${a}\n\n[Модель B]: ${b}`;
}

// Агрегация severity для одиночной находки x2-ансамбля (agreedByBoth: false):
// - full Safety-Union (groundedness): severity сохраняется как есть;
// - High-Only Safety-Union (compliance): одиночный high сохраняется, medium/low -> low;
// - ai_tells: явный M20 с high сохраняется как high; все остальные маркеры понижаются до low.
function aggregateSingleSeverity(checkerId: string, item: LocatedCheckerIssue): Severity {
  if (FULL_SAFETY_SINGLE_SET.has(checkerId)) return item.severity;
  if (HIGH_ONLY_SAFETY_SINGLE_SET.has(checkerId)) {
    return item.severity === "high" ? "high" : "low";
  }
  if (checkerId === "ai_tells" && isM20Issue(checkerId, item.reason) && item.severity === "high") {
    return "high";
  }
  return "low";
}

// Агрегация severity для согласованной пары x2-ансамбля (agreedByBoth: true):
// - Safety-Union (groundedness, compliance): max(sevA, sevB).
// - ai_tells: явный M20 с high -> high; для М01–М19: low+low -> low (без надувания),
//   low+medium -> medium, medium+medium -> high (fail).
// - warn-only (voice_tone, structure): low+low -> low, low+medium -> medium, medium+medium -> medium (high запрещён).
function aggregatePairSeverity(
  checkerId: string,
  a: LocatedCheckerIssue,
  b: LocatedCheckerIssue,
): Severity {
  if (SAFETY_SET.has(checkerId)) {
    return maxSeverity(a.severity, b.severity);
  }
  if (checkerId === "ai_tells") {
    if (
      (isM20Issue(checkerId, a.reason) && a.severity === "high") ||
      (isM20Issue(checkerId, b.reason) && b.severity === "high")
    ) {
      return "high";
    }
    const effA = capToMedium(a.severity);
    const effB = capToMedium(b.severity);
    if (effA === "medium" && effB === "medium") return "high";
    if (effA === "medium" || effB === "medium") return "medium";
    return "low";
  }
  if (WARN_ONLY_SET.has(checkerId)) {
    const effA = capToMedium(a.severity);
    const effB = capToMedium(b.severity);
    return maxSeverity(effA, effB);
  }
  return maxSeverity(capToMedium(a.severity), capToMedium(b.severity));
}

function stripSpan(item: LocatedCheckerIssue): CheckerIssue {
  return {
    quote: item.quote,
    ...(item.paragraph ? { paragraph: item.paragraph } : {}),
    ...(item.claimId ? { claimId: item.claimId } : {}),
    reason: item.reason,
    severity: item.severity,
    ...(item.agreedByBoth !== undefined ? { agreedByBoth: item.agreedByBoth } : {}),
  };
}

interface OverlapCandidate {
  i: number;
  j: number;
  overlapLen: number;
  containment: number;
  iou: number;
}

// Span-Overlap дедупликация между Слотом A и Слотом B (жадный 1-к-1 матчинг от большего перекрытия к меньшему).
export function mergeEnsembleIssues(
  checkerId: string,
  sourceText: string,
  slotA: LocatedCheckerIssue[],
  slotB: LocatedCheckerIssue[],
): CheckerIssue[] {
  const cleanA = dedupWithinSlot(slotA);
  const cleanB = dedupWithinSlot(slotB);

  const candidates: OverlapCandidate[] = [];
  for (let i = 0; i < cleanA.length; i += 1) {
    const a = cleanA[i];
    const lenA = a.span.end - a.span.start;
    if (lenA <= 0) continue;
    for (let j = 0; j < cleanB.length; j += 1) {
      const b = cleanB[j];
      const lenB = b.span.end - b.span.start;
      if (lenB <= 0) continue;
      const overlapLen = Math.min(a.span.end, b.span.end) - Math.max(a.span.start, b.span.start);
      if (overlapLen <= 0) continue;
      const unionLen = Math.max(a.span.end, b.span.end) - Math.min(a.span.start, b.span.start);
      const containment = overlapLen / Math.min(lenA, lenB);
      const iou = overlapLen / unionLen;
      if (
        containment >= ENSEMBLE_OVERLAP_CONTAINMENT_MIN ||
        iou >= ENSEMBLE_OVERLAP_IOU_MIN
      ) {
        candidates.push({ i, j, overlapLen, containment, iou });
      }
    }
  }

  candidates.sort((x, y) => {
    if (y.overlapLen !== x.overlapLen) return y.overlapLen - x.overlapLen;
    if (y.containment !== x.containment) return y.containment - x.containment;
    if (y.iou !== x.iou) return y.iou - x.iou;
    if (x.i !== y.i) return x.i - y.i;
    return x.j - y.j;
  });

  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const merged: LocatedCheckerIssue[] = [];

  for (const cand of candidates) {
    if (usedA.has(cand.i) || usedB.has(cand.j)) continue;
    usedA.add(cand.i);
    usedB.add(cand.j);

    const a = cleanA[cand.i];
    const b = cleanB[cand.j];
    const start = Math.min(a.span.start, b.span.start);
    const end = Math.max(a.span.end, b.span.end);
    // Поскольку интервалы пересекаются, срез [min(start), max(end)] гарантированно дословная подстрока оригинала.
    const quote = sourceText.slice(start, end);
    const paragraph =
      a.span.start <= b.span.start
        ? (a.paragraph ?? b.paragraph)
        : (b.paragraph ?? a.paragraph);

    merged.push({
      quote,
      ...(paragraph ? { paragraph } : {}),
      ...(a.claimId ?? b.claimId ? { claimId: a.claimId ?? b.claimId } : {}),
      reason: mergeReasons(a.reason, b.reason),
      severity: aggregatePairSeverity(checkerId, a, b),
      agreedByBoth: true,
      span: { start, end },
    });
  }

  for (let i = 0; i < cleanA.length; i += 1) {
    if (usedA.has(i)) continue;
    const item = cleanA[i];
    merged.push({
      ...item,
      severity: aggregateSingleSeverity(checkerId, item),
      agreedByBoth: false,
    });
  }

  for (let j = 0; j < cleanB.length; j += 1) {
    if (usedB.has(j)) continue;
    const item = cleanB[j];
    merged.push({
      ...item,
      severity: aggregateSingleSeverity(checkerId, item),
      agreedByBoth: false,
    });
  }

  merged.sort((x, y) => x.span.start - y.span.start || x.span.end - y.span.end);
  return merged.map(stripSpan);
}
