// Чистая валидация ответа чекера: форма, не смысл (зеркало валидатора аналитика).
// Битые находки дропаются поштучно и считаются в droppedQuotes; ответ целиком отклоняется
// только при сломанной форме верха (не объект / issues не массив). Score модель не ставит.
import { SEVERITIES } from "../../config/validation.config";
import { parseParagraphLabel } from "../analyst/metrics";
import { buildQuoteIndex, resolveQuoteWithSpan, type QuoteIndex } from "../analyst/validate";
import type { CheckerIssue, LocatedCheckerIssue, Severity } from "./types";

export interface ValidatedCheckerPayload {
  issues: CheckerIssue[];
  located: LocatedCheckerIssue[];
}

export type CheckerValidation =
  | { ok: true; value: ValidatedCheckerPayload; droppedQuotes: number }
  | { ok: false; error: string; droppedQuotes: number };

const SEVERITY_SET = new Set<string>(SEVERITIES);

type Raw = Record<string, unknown>;

function isRecord(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function validateCheckerAnswer(
  raw: unknown,
  sourceText: string,
  claimIds: ReadonlySet<string>,
  quoteIndex?: QuoteIndex,
): CheckerValidation {
  const qIndex = quoteIndex ?? buildQuoteIndex(sourceText);
  let droppedQuotes = 0;
  const fail = (error: string): CheckerValidation => ({ ok: false, error, droppedQuotes });

  if (!isRecord(raw)) return fail("ответ чекера не является JSON-объектом");
  if (!Array.isArray(raw.issues)) return fail("issues должен быть массивом");

  const issues: CheckerIssue[] = [];
  const located: LocatedCheckerIssue[] = [];
  for (const item of raw.issues) {
    if (!isRecord(item)) { droppedQuotes += 1; continue; }
    const quote = asString(item.quote);
    const reason = asString(item.reason);
    const severity = asString(item.severity);
    if (!quote || !reason || !severity || !SEVERITY_SET.has(severity)) { droppedQuotes += 1; continue; }

    // Невалидный формат paragraph игнорируем (уходим в фолбэк по всему тексту), не дропая находку.
    const rawParagraph = typeof item.paragraph === "string" ? item.paragraph.trim() : null;
    const paragraphHint = parseParagraphLabel(rawParagraph) !== null ? rawParagraph : null;

    const resolved = resolveQuoteWithSpan(qIndex, sourceText, quote, paragraphHint);
    if (!resolved) { droppedQuotes += 1; continue; }

    // claimId, если указан, обязан существовать в реестре паспорта этого прогона:
    // ссылка на несуществующее утверждение недостоверна — находку дропаем целиком.
    let claimId: string | undefined;
    if (item.claimId !== undefined && item.claimId !== null) {
      const cid = asString(item.claimId);
      if (!cid || !claimIds.has(cid)) { droppedQuotes += 1; continue; }
      claimId = cid;
    }

    const baseIssue: CheckerIssue = {
      quote: resolved.quote,
      paragraph: resolved.paragraph,
      ...(claimId ? { claimId } : {}),
      reason,
      severity: severity as Severity,
    };
    issues.push(baseIssue);
    located.push({ ...baseIssue, span: { start: resolved.start, end: resolved.end } });
  }

  return { ok: true, value: { issues, located }, droppedQuotes };
}
