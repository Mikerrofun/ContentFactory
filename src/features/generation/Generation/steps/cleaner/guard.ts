// Guard cleaner (G2): проверка потерь длины/цифр и неизменности секции 01.
import { CLEANER_MAX_DIGIT_DROP, CLEANER_MAX_LEN_DROP } from "../../config/generation.config";
import { extractSection } from "./applicator";
import type { GuardResult } from "./types";

const digits = (s: string): number => (s.match(/\d/g) ?? []).length;
const pct = (x: number): string => `${Math.round(x * 100)}%`;

export function checkGuard(original: string, cleaned: string, rejected: number, total: number): GuardResult {
  // Нет применённых правок (все блоки отклонены) и длина не изменилась → это «нет правок».
  if (total > 0 && rejected === total && cleaned.length === original.length) {
    return { ok: true };
  }

  const origLen = original.length;
  if (origLen > 0) {
    const lenDrop = (origLen - cleaned.length) / origLen;
    if (lenDrop > CLEANER_MAX_LEN_DROP) {
      return { ok: false, reason: `слишком сильная обрезка: потеряно ${pct(lenDrop)} длины` };
    }
  }

  const origDigits = digits(original);
  if (origDigits > 0) {
    const digDrop = (origDigits - digits(cleaned)) / origDigits;
    if (digDrop > CLEANER_MAX_DIGIT_DROP) {
      return { ok: false, reason: `потеряно ${pct(digDrop)} цифр/фактов` };
    }
  }

  if (extractSection(original, "01") !== extractSection(cleaned, "01")) {
    return { ok: false, reason: "секция 01 (факты retrieve) изменена" };
  }

  return { ok: true };
}