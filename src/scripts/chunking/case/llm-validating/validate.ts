// Чистая валидация ответа модели для `case` (facts + fearClosed).
import { FACTS_MAX, FACTS_MIN, FEAR_VALUES } from "./config";
import type { CaseLLMAnswer, CaseValidation } from "./types";

const ALLOWED = new Set<number>(FEAR_VALUES);

export function validateCaseAnswer(answer: unknown): CaseValidation {
  if (typeof answer !== "object" || answer === null) return { ok: false, error: "ответ не объект" };
  const a = answer as Partial<CaseLLMAnswer>;

  const rawFacts = a.facts;
  if (!Array.isArray(rawFacts)) return { ok: false, error: "facts не массив" };
  const facts: string[] = [];
  for (const item of rawFacts) {
    if (typeof item !== "string" || item.trim().length === 0) return { ok: false, error: `facts: не непустая строка (${String(item)})` };
    facts.push(item.trim());
  }
  if (facts.length < FACTS_MIN || facts.length > FACTS_MAX) {
    return { ok: false, error: `facts: ${facts.length}, ожидалось ${FACTS_MIN}–${FACTS_MAX}` };
  }

  const raw = a.fearClosed;
  if (!Array.isArray(raw)) return { ok: false, error: "fearClosed не массив" };

  const out: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isInteger(item)) return { ok: false, error: `fearClosed: не число (${String(item)})` };
    if (!ALLOWED.has(item)) return { ok: false, error: `fearClosed: значение вне 1..7 (${item})` };
    if (!out.includes(item)) out.push(item);
  }
  out.sort((a, b) => a - b);
  return { ok: true, value: { facts, fearClosed: out } };
}