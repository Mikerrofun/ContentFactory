// Детерминированный расчёт итогового score чекера по валидированному списку issues[].
// Модели больше не выставляют score: это исключает рассинхронизацию с droppedQuotes
// и калибровку чисел между разными моделями.
import { HARD_CHECKERS } from "../../config/validation.config";
import type { CheckerIssue } from "./types";

const HARD_SET = new Set<string>(HARD_CHECKERS);

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function computeCheckerScore(checkerId: string, issues: CheckerIssue[]): number {
  if (issues.length === 0) return 1.0;

  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  for (const issue of issues) {
    if (issue.severity === "high") highCount += 1;
    else if (issue.severity === "medium") mediumCount += 1;
    else lowCount += 1;
  }

  const isHard = HARD_SET.has(checkerId);

  // Есть high у hard-чекеров -> [0.00, 0.59]
  if (isHard && highCount > 0) {
    const raw = 0.55 - 0.15 * (highCount - 1) - 0.05 * mediumCount - 0.01 * lowCount;
    return clamp(round2(raw), 0.0, 0.59);
  }

  // Для warn-only чекеров случайный high трактуем как medium, чтобы не уводить их в fail < 0.30.
  const effectiveMedium = mediumCount + (isHard ? 0 : highCount);
  if (effectiveMedium > 0) {
    const raw = 0.74 - 0.08 * (effectiveMedium - 1) - 0.02 * lowCount;
    return clamp(round2(raw), 0.35, 0.74);
  }

  // Только low -> [0.75, 0.95]
  return Math.max(0.75, round2(1.0 - 0.05 * lowCount));
}
