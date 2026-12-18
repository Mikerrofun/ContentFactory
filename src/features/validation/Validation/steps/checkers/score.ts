// Детерминированный расчёт итогового score чекера по валидированному списку issues[].
// Модели больше не выставляют score: это исключает рассинхронизацию с droppedQuotes
// и калибровку чисел между разными моделями.
import { HARD_CHECKERS } from "../../config/validation.config";
import type { CheckerIssue } from "./types";

const HARD_SET = new Set<string>(HARD_CHECKERS);

// Единый шаг штрафа в ветке low-only для всех 5 чекеров и полы по профилям:
// при VERDICT_WARN_BELOW = 0.75 1–3 low остаются в pass (0.92/0.84/0.76),
// а 4 low дают 0.68 < 0.75 -> warn (пол обычных чекеров снижен с 0.75 до 0.50).
const LOW_ONLY_STEP = 0.08;
const DEFAULT_LOW_ONLY_FLOOR = 0.5;
const AI_TELLS_LOW_ONLY_FLOOR = 0.4;
const DEFAULT_MEDIUM_FLOOR = 0.35;
const AI_TELLS_MEDIUM_FLOOR = 0.2;

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

// Калиброванный профиль ai_tells:
// - high (консенсус medium+medium или явный M20) -> [0.00, 0.59] (fail);
// - уже 1 реальный medium -> 0.65 (< 0.75, warn, уходит Редактору), шаг -0.10, -0.04 за low, пол 0.20;
// - только low -> единый шаг -0.08, пол 0.40: 1–3 low в pass (>= 0.75), 4+ low -> warn.
function computeAiTellsScore(high: number, medium: number, low: number): number {
  if (high > 0) {
    const raw = 0.5 - 0.15 * (high - 1) - 0.05 * medium - 0.03 * low;
    return clamp(round2(raw), 0.0, 0.59);
  }
  if (medium > 0) {
    const raw = 0.65 - 0.1 * (medium - 1) - 0.04 * low;
    return clamp(round2(raw), AI_TELLS_MEDIUM_FLOOR, 0.65);
  }
  return Math.max(AI_TELLS_LOW_ONLY_FLOOR, round2(1.0 - LOW_ONLY_STEP * low));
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

  // Для warn-only чекеров случайный high трактуем как medium; пол ровно 0.35 безопасен при строгом < 0.35.
  // Старт 0.68 гарантирует, что уже 1 реальный medium даёт score < 0.75 -> warn (попадает к Редактору).
  const effectiveMedium = mediumCount + (isHard ? 0 : highCount);
  if (effectiveMedium > 0) {
    const raw = 0.68 - 0.08 * (effectiveMedium - 1) - 0.02 * lowCount;
    return clamp(round2(raw), DEFAULT_MEDIUM_FLOOR, 0.68);
  }

  // Только low -> [0.50, 0.92]: 1–3 low в pass, 4+ low -> warn.
  return Math.max(DEFAULT_LOW_ONLY_FLOOR, round2(1.0 - LOW_ONLY_STEP * lowCount));
}
