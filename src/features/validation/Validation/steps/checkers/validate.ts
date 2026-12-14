// Чистая валидация ответа чекера: форма, не смысл (зеркало валидатора аналитика).
// Битые находки дропаются поштучно и считаются в droppedQuotes; ответ целиком отклоняется
// только при сломанной форме верха (не объект / score вне [0,1] / issues не массив).
// Длину reason кодом не гейтим — 4–6+ предложений это контракт base-промта субагентов.
import { SEVERITIES } from "../../config/validation.config";
import { buildQuoteIndex, resolveQuote, type QuoteIndex } from "../analyst/validate";
import type { CheckerConclusion, CheckerIssue, Severity } from "./types";

export type CheckerValidation =
  | { ok: true; value: CheckerConclusion; droppedQuotes: number }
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

  const score = raw.score;
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    return fail("score должен быть числом в [0, 1]");
  }
  if (!Array.isArray(raw.issues)) return fail("issues должен быть массивом");

  const issues: CheckerIssue[] = [];
  for (const item of raw.issues) {
    if (!isRecord(item)) { droppedQuotes += 1; continue; }
    const quote = asString(item.quote);
    const reason = asString(item.reason);
    const severity = asString(item.severity);
    if (!quote || !reason || !severity || !SEVERITY_SET.has(severity)) { droppedQuotes += 1; continue; }
    const resolvedQuote = resolveQuote(qIndex, sourceText, quote);
    if (!resolvedQuote) { droppedQuotes += 1; continue; }
    // claimId, если указан, обязан существовать в реестре паспорта этого прогона:
    // ссылка на несуществующее утверждение недостоверна — находку дропаем целиком.
    let claimId: string | undefined;
    if (item.claimId !== undefined && item.claimId !== null) {
      const cid = asString(item.claimId);
      if (!cid || !claimIds.has(cid)) { droppedQuotes += 1; continue; }
      claimId = cid;
    }
    issues.push({ quote: resolvedQuote, ...(claimId ? { claimId } : {}), reason, severity: severity as Severity });
  }

  return { ok: true, value: { score, issues }, droppedQuotes };
}
