// Изоморфный расчёт локального и общего вердикта чекеров валидации (без серверных зависимостей).
// Используется и бэкендом (Validation/steps/checkers/verdict.ts), и фронтендом (ValidationChecksBlock.tsx),
// чтобы пороги и правила вердикта не расходились между сервером и UI.

export type ValidationVerdict = "pass" | "warn" | "fail";

// Пороги вердикта кодом: fail < 0.35 <= warn < 0.75 <= pass.
// Порог fail = 0.35 безопасен для warn-only чекеров (voice_tone, structure):
// их минимальный пол в score.ts ровно 0.35, а проверка ниже строгая (< VERDICT_FAIL_BELOW).
export const VERDICT_FAIL_BELOW = 0.35;
export const VERDICT_WARN_BELOW = 0.75;

// Hard-чекеры: high-находка любого из них сразу даёт вердикт fail,
export const HARD_CHECKERS = ["groundedness", "compliance", "ai_tells"] as const;

const HARD_SET = new Set<string>(HARD_CHECKERS);

export interface CheckerVerdictInput {
  checkerId: string;
  score: number | null;
  issues?: ReadonlyArray<{ severity: string }>;
  error?: string | null;
}

export function computeSingleCheckerVerdict(check: CheckerVerdictInput): ValidationVerdict | null {
  if (check.error != null || check.score == null) return null;
  if (check.score < VERDICT_FAIL_BELOW) return "fail";
  if (HARD_SET.has(check.checkerId) && check.issues?.some((i) => i.severity === "high")) return "fail";
  if (check.score < VERDICT_WARN_BELOW) return "warn";
  return "pass";
}

// Общий вердикт по списку чекеров (худший среди всех: fail > warn > pass).
export function computeChecksVerdict(checks: ReadonlyArray<CheckerVerdictInput>): ValidationVerdict | null {
  if (checks.length === 0) return null;
  let hasWarn = false;
  for (const check of checks) {
    const v = computeSingleCheckerVerdict(check);
    if (v === null) return null;
    if (v === "fail") return "fail";
    if (v === "warn") hasWarn = true;
  }
  return hasWarn ? "warn" : "pass";
}
