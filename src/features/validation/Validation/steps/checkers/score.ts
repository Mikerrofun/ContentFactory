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

// Строгий профиль ai_tells (решение владельца 16.12.2026): ИИ-паттерны штрафуются сильнее,
// чем остальные чекеры. low -0.12, medium стартует с 0.65, нижний предел ниже 0.3 (системные
// паттерны дают fail), high -> [0.00, 0.59].
function computeAiTellsScore(high: number, medium: number, low: number): number {
  if (high > 0) {
    const raw = 0.5 - 0.15 * (high - 1) - 0.05 * medium - 0.03 * low;
    return clamp(round2(raw), 0.0, 0.59);
  }
  if (medium > 0) {
    const raw = 0.65 - 0.1 * (medium - 1) - 0.06 * low;
    return clamp(round2(raw), 0.2, 0.65);
  }
  return Math.max(0.4, round2(1.0 - 0.12 * low));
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

  if (checkerId === "ai_tells") return computeAiTellsScore(highCount, mediumCount, lowCount);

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
