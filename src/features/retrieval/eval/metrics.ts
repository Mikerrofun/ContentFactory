// Метрики eval: composite = среднее 4 шкал (без весов). Чистые функции.
import type { EvalMetrics, JudgeScores } from "./types";

export function composite(scores: JudgeScores): number {
  const vals = [scores.coherence, scores.coverage, scores.legibility, scores.noise];
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function toMetrics(scores: JudgeScores): EvalMetrics {
  return { ...scores, composite: composite(scores) };
}

// Компактный вывод 5 метрик в консоль/отчёт.
export function formatMetrics(m: EvalMetrics): string {
  return (
    `coherence=${m.coherence} coverage=${m.coverage} legibility=${m.legibility} ` +
    `noise=${m.noise} composite=${m.composite.toFixed(2)}`
  );
}