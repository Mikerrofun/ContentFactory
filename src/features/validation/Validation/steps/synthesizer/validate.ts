// Строгая программная проверка ответа синтезатора с Loss-Check (100% покрытие без потерь).
// Любое нарушение контракта отклоняется и уходит на программный retry с точным текстом ошибки.
import { HARD_CHECKERS, SAFETY_CHECKERS, SEVERITIES } from "../../config/validation.config";
import { buildQuoteIndex, resolveQuoteWithSpan, type QuoteIndex } from "../analyst/validate";
import type { Severity } from "../checkers/types";
import type { PreparedSynthesizerIssue, SynthesizedDropped, SynthesizedIssue } from "./types";

export interface ValidatedSynthesizerPayload {
  issues: SynthesizedIssue[];
  dropped: SynthesizedDropped[];
}

export type SynthesizerValidation =
  | { ok: true; value: ValidatedSynthesizerPayload }
  | { ok: false; error: string };

const SEVERITY_SET = new Set<string>(SEVERITIES);
const HARD_SET = new Set<string>(HARD_CHECKERS);
const SAFETY_SET = new Set<string>(SAFETY_CHECKERS);
const SEVERITY_RANK: Record<Severity, number> = { low: 1, medium: 2, high: 3 };

type Raw = Record<string, unknown>;

function isRecord(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNonEmptyString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export function validateSynthesizerAnswer(
  raw: unknown,
  sourceText: string,
  paragraphCount: number,
  inputItems: PreparedSynthesizerIssue[],
  quoteIndex?: QuoteIndex,
): SynthesizerValidation {
  const fail = (error: string): SynthesizerValidation => ({ ok: false, error });

  if (!isRecord(raw)) return fail("ответ синтезатора не является JSON-объектом");
  if (!Array.isArray(raw.issues) || !Array.isArray(raw.dropped)) {
    return fail("ответ синтезатора должен содержать массивы issues и dropped");
  }

  const qIndex = quoteIndex ?? buildQuoteIndex(sourceText);
  const inputById = new Map<string, PreparedSynthesizerIssue>();
  for (const item of inputItems) inputById.set(item.id, item);

  const seenInIssues = new Set<string>();
  const seenInDropped = new Set<string>();
  const groundednessDropped: string[] = [];
  const issues: SynthesizedIssue[] = [];
  const dropped: SynthesizedDropped[] = [];

  for (let i = 0; i < raw.issues.length; i += 1) {
    const item = raw.issues[i];
    const prefix = `issues[${i}]`;
    if (!isRecord(item)) return fail(`${prefix}: элемент должен быть объектом`);

    const paragraph = asNonEmptyString(item.paragraph);
    if (!paragraph) return fail(`${prefix}: отсутствует paragraph`);
    const pMatch = paragraph.match(/^P(\d+)$/);
    if (!pMatch) return fail(`${prefix}: paragraph "${paragraph}" должен иметь формат P<число>`);
    const pNum = parseInt(pMatch[1], 10);
    if (paragraphCount > 0 && (pNum < 1 || pNum > paragraphCount)) {
      return fail(`${prefix}: paragraph "${paragraph}" выходит за пределы 1..${paragraphCount}`);
    }

    const rawQuote = typeof item.quote === "string" ? item.quote : "";
    if (!rawQuote.trim()) return fail(`${prefix}: отсутствует quote`);
    const resolved = resolveQuoteWithSpan(qIndex, sourceText, rawQuote, paragraph);
    if (!resolved) {
      return fail(`${prefix}: quote не найдена дословно в тексте поста ("${rawQuote.slice(0, 60)}")`);
    }

    if (!Array.isArray(item.sourceIds) || item.sourceIds.length === 0) {
      return fail(`${prefix}: sourceIds должен быть непустым массивом`);
    }
    const sourceIds: string[] = [];
    const sourceIdSet = new Set<string>();
    for (const sidRaw of item.sourceIds) {
      const sid = asNonEmptyString(sidRaw);
      if (!sid) return fail(`${prefix}: пустой элемент в sourceIds`);
      if (!inputById.has(sid)) return fail(`${prefix}: неизвестный sourceId "${sid}"`);
      if (sourceIdSet.has(sid)) return fail(`${prefix}: дубликат sourceId "${sid}" в одном пункте`);
      if (seenInIssues.has(sid)) return fail(`${prefix}: sourceId "${sid}" уже использован в другом пункте issues`);
      sourceIdSet.add(sid);
      seenInIssues.add(sid);
      sourceIds.push(sid);
    }

    const sourceEntries = sourceIds.map((id) => inputById.get(id)!);
    const expectedCheckers = new Set(sourceEntries.map((e) => e.checkerId));

    if (!Array.isArray(item.checkers) || item.checkers.length === 0) {
      return fail(`${prefix}: checkers должен быть непустым массивом`);
    }
    const checkers: string[] = [];
    const checkerSet = new Set<string>();
    for (const chRaw of item.checkers) {
      const ch = asNonEmptyString(chRaw);
      if (!ch) return fail(`${prefix}: пустой элемент в checkers`);
      if (checkerSet.has(ch)) return fail(`${prefix}: дубликат checker "${ch}" в checkers`);
      checkerSet.add(ch);
      checkers.push(ch);
    }
    if (!setsEqual(checkerSet, expectedCheckers)) {
      return fail(
        `${prefix}: checkers [${checkers.join(", ")}] не совпадает с чекерами из sourceIds [${[...expectedCheckers].join(", ")}]`,
      );
    }

    const severityRaw = asNonEmptyString(item.severity);
    if (!severityRaw || !SEVERITY_SET.has(severityRaw)) {
      return fail(`${prefix}: недопустимый severity "${String(item.severity)}"`);
    }
    const severity = severityRaw as Severity;
    // Запрет на понижение severity действует только для Safety-чекеров (groundedness, compliance);
    // для чисто стилевых замечаний (voice_tone, ai_tells, structure) синтезатору разрешено понижать severity.
    const safetyEntries = sourceEntries.filter((e) => SAFETY_SET.has(e.checkerId));
    if (safetyEntries.length > 0) {
      const maxSafetyRank = Math.max(...safetyEntries.map((e) => SEVERITY_RANK[e.severity]));
      if (SEVERITY_RANK[severity] < maxSafetyRank) {
        return fail(`${prefix}: severity "${severity}" занижен относительно входных замечаний groundedness/compliance из sourceIds`);
      }
    }
    const hasHardChecker = checkers.some((ch) => HARD_SET.has(ch));
    if (severity === "high" && !hasHardChecker) {
      return fail(`${prefix}: severity "high" запрещён без hard-чекеров (groundedness/compliance/ai_tells)`);
    }

    let claimId: string | undefined;
    if (item.claimId !== undefined && item.claimId !== null) {
      const cid = asNonEmptyString(item.claimId);
      if (!cid) return fail(`${prefix}: claimId не может быть пустой строкой`);
      const allowedClaims = new Set(sourceEntries.map((e) => e.claimId).filter(Boolean));
      if (!allowedClaims.has(cid)) {
        return fail(`${prefix}: claimId "${cid}" отсутствует среди входных замечаний из sourceIds`);
      }
      claimId = cid;
    }

    const reason = asNonEmptyString(item.reason);
    if (!reason) return fail(`${prefix}: отсутствует содержательный reason`);

    const agreedByBoth =
      sourceEntries.some((e) => e.agreedByBoth === true) || checkers.length >= 2;

    issues.push({
      paragraph: resolved.paragraph,
      quote: resolved.quote,
      ...(claimId ? { claimId } : {}),
      checkers,
      severity,
      agreedByBoth,
      sourceIds,
      reason,
    });
  }

  for (let i = 0; i < raw.dropped.length; i += 1) {
    const item = raw.dropped[i];
    const prefix = `dropped[${i}]`;
    if (!isRecord(item)) return fail(`${prefix}: элемент должен быть объектом`);

    const sourceId = asNonEmptyString(item.sourceId);
    if (!sourceId) return fail(`${prefix}: отсутствует sourceId`);
    const src = inputById.get(sourceId);
    if (!src) return fail(`${prefix}: неизвестный sourceId "${sourceId}"`);
    if (seenInDropped.has(sourceId)) return fail(`${prefix}: дубликат sourceId "${sourceId}" в dropped`);
    if (seenInIssues.has(sourceId)) {
      return fail(`${prefix}: sourceId "${sourceId}" не может одновременно находиться и в issues, и в dropped`);
    }

    if (src.checkerId === "groundedness") {
      groundednessDropped.push(sourceId);
    }

    const reason = asNonEmptyString(item.reason);
    if (!reason) return fail(`${prefix}: отсутствует reason для отсева "${sourceId}"`);

    seenInDropped.add(sourceId);
    dropped.push({
      sourceId,
      checkerId: src.checkerId,
      quote: src.quote,
      reason,
    });
  }

  if (groundednessDropped.length > 0) {
    return fail(
      `Замечания groundedness запрещено переносить в dropped (у синтезатора нет бандла): [${groundednessDropped.join(", ")}]`,
    );
  }

  // Loss-Check: ни один входной ID не должен быть потерян.
  const missingIds = inputItems
    .map((item) => item.id)
    .filter((id) => !seenInIssues.has(id) && !seenInDropped.has(id));
  if (missingIds.length > 0) {
    return fail(
      `Потеряны замечания: [${missingIds.join(", ")}]. Включи каждое из них в issues (отдельным пунктом или через sourceIds при слиянии) либо явно обоснуй в dropped`,
    );
  }

  return { ok: true, value: { issues, dropped } };
}
