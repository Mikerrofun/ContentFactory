// Вердикт считает код, а не модель (ValidationPlan §3.1): score и severity уцелевших
// заключений после валидации формы. Пороги стартовые, калибруются в Shadow.
import { HARD_CHECKERS, VERDICT_FAIL_BELOW, VERDICT_WARN_BELOW } from "../../config/validation.config";
import type { CheckerEntry } from "./types";

export type ValidationVerdict = "pass" | "warn" | "fail";

const HARD_SET = new Set<string>(HARD_CHECKERS);

// Вердикт по ЖИВЫМ заключениям. Пустой вход — null (чекеров ещё нет); упавшее заключение
// (score null / error) сюда попадать не должно: оркестратор в этом случае бросает,
// а не считает вердикт по пустотам. Защитная проверка ниже — на случай будущей цепочки:
// если хоть одно заключение упало, вердикт не выносим (null), а не маскируем пропуск.
export function computeVerdict(checks: CheckerEntry[]): ValidationVerdict | null {
  if (checks.length === 0) return null;
  if (checks.some((c) => c.error !== null || c.score === null)) return null;
  const live = checks;
  for (const c of live) {
    const score = c.score as number;
    if (score < VERDICT_FAIL_BELOW) return "fail";
    if (HARD_SET.has(c.checkerId) && c.issues.some((i) => i.severity === "high")) return "fail";
  }
  for (const c of live) {
    const score = c.score as number;
    if (score < VERDICT_WARN_BELOW) return "warn";
    if (c.issues.some((i) => i.severity === "medium")) return "warn";
  }
  return "pass";
}

// Локальный вердикт одного чекера (для карточки чекера и отчёта).
export function computeCheckerVerdict(check: CheckerEntry): ValidationVerdict | null {
  return computeVerdict([check]);
}
