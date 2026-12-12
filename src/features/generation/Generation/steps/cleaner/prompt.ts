// Сборка сообщений cleaner-вызова (G2): микропромпт + EvalKit-контекст + только тело секции 01.
// При провале guard добавляем ошибку и прошлый diff (не применять повторно).
import type { BuildCleanerMessages, EvalContext } from "./types";

// Блок заключения EvalKit для cleaner: только метрики + reasoning (смысловая часть ответа eval).
function formatEvalContext(ctx: EvalContext): string {
  const m = ctx.metrics;
  const lines = [
    `coherence: ${m.coherence} (0–3, 3 = лучше)`,
    `coverage: ${m.coverage} (0–3, 3 = лучше)`,
    `legibility: ${m.legibility} (0–3, 3 = лучше)`,
    `noise: ${m.noise} (0–3, 3 = чище)`,
    `composite: ${m.composite.toFixed(2)} (среднее по шкалам)`,
    "",
    "Reasoning судьи по шкалам:",
    `coherence: ${ctx.reasoning.coherence}`,
    `coverage: ${ctx.reasoning.coverage}`,
    `legibility: ${ctx.reasoning.legibility}`,
    `noise: ${ctx.reasoning.noise}`,
  ];
  return lines.join("\n");
}

export const buildCleanerMessages: BuildCleanerMessages = ({
  anchorContext,
  bundleBody,
  evalContext,
  cleanerPrompt,
  error,
  lastDiff,
}) => {
  const retry = error
    ? `Прошлая попытка не прошла guard: ${error}.\nПрошлый diff (не применять повторно, перепроверь бандл и дай новый):\n${lastDiff ?? ""}\nВерни только новые SEARCH/REPLACE блоки. NO_CHANGES запрещён, если reasoning ниже указывает дубли/мусор.`
    : "Очисти этот бандл и верни только SEARCH/REPLACE блоки. NO_CHANGES запрещён, если reasoning ниже указывает дубли, near-dup, мусор, off-topic или рекламу — в этом случае режь конкретные повторы из reasoning.";

  const parts = [
    retry,
    "",
    "Заключение EvalKit по бандлу:",
    formatEvalContext(evalContext),
  ];

  if (anchorContext?.trim()) {
    parts.push(
      "",
      "Якорь (главный источник — ТОЛЬКО КОНТЕКСТ, РЕДАКТИРОВАТЬ ЗАПРЕЩЕНО):",
      anchorContext.trim(),
    );
  }

  parts.push(
    "",
    "Бандл фактуры (чистить можно ТОЛЬКО этот блок):",
    bundleBody,
  );

  return [
    { role: "system", content: cleanerPrompt },
    { role: "user", content: parts.join("\n") },
  ];
};
