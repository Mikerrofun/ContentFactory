// Сборка сообщений cleaner-вызова (G2): микропромпт + полный assembled-промпт.
// При провале guard добавляем ошибку и прошлый diff (не применять повторно).
// Заключение eval (если передано) — отдельным блоком: cleaner видит, что можно чистить.
import type { BuildCleanerMessages, EvalContext } from "./types";

// Форматирует заключение eval в текст для промпта (или null, если данных нет).
export function formatEvalContext(evalResult: EvalContext | null | undefined): string | null {
  if (!evalResult?.metrics) return null;
  const { metrics, reasoning } = evalResult;
  const line = (name: string, value: number, note?: string) => `- ${name}: ${value}/3${note ? ` — ${note}` : ""}`;
  return [
    "Заключение eval по бандлу (оценка фактуры-секции 01 отдельным судьёй; 0–3, больше = лучше):",
    line("noise (чистота, 3 = чище)", metrics.noise, reasoning?.noise),
    line("coherence", metrics.coherence, reasoning?.coherence),
    line("coverage", metrics.coverage, reasoning?.coverage),
    line("legibility", metrics.legibility, reasoning?.legibility),
    "Где судья видит шум/дубли/near-dup (низкий noise) — чисти смелее; где coverage высокий — фактуру не режь.",
  ].join("\n");
}

export const buildCleanerMessages: BuildCleanerMessages = ({ assembled, cleanerPrompt, error, lastDiff, evalContext }) => {
  const retry = error
    ? `Прошлая попытка не прошла guard: ${error}.\nПрошлый diff (не применять повторно, перепроверь промпт и дай новый):\n${lastDiff ?? ""}\nВерни только новые SEARCH/REPLACE блоки.`
    : "Очисти этот промпт и верни только SEARCH/REPLACE блоки (или NO_CHANGES, если чистить нечего).";

  const evalBlock = evalContext ? `\n\n${evalContext}` : "";

  return [
    { role: "system", content: cleanerPrompt },
    { role: "user", content: `${retry}${evalBlock}\n\nСобранный промпт:\n${assembled}` },
  ];
};
