// Сборка сообщений cleaner-вызова (G2): микропромпт + EvalKit-контекст + только тело секции 01.
// При провале guard добавляем ошибку и прошлый diff (не применять повторно).
import type { BuildCleanerMessages, DiffBlock, EvalContext } from "./types";

function formatRejectedBlocks(blocks: DiffBlock[]): string {
  return blocks
    .map(
      (b, idx) =>
        `Блок ${idx + 1} (не совпал):\n<<<<<<< SEARCH\n${b.search}\n=======\n${b.replace}\n>>>>>>> REPLACE`,
    )
    .join("\n\n");
}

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
  rejectedBlocks,
}) => {
  let retry: string;
  if (error && rejectedBlocks && rejectedBlocks.length > 0) {
    retry = [
      `Прошлая попытка частично не прошла guard: ${error}.`,
      "Бандл фактуры ниже УЖЕ обновлён предыдущими валидными правками — они уже применены.",
      "СТРОГИЕ ПРАВИЛА ДЛЯ ЭТОЙ ПОПЫТКИ:",
      "1. Не возвращай, не повторяй и не отменяй ранее сделанные правки — их уже нет в исходном виде в бандле ниже.",
      "2. Не правь чистые абзацы, не относящиеся к несовпавшим блокам ниже, если не видишь явного оставшегося дубля/мусора.",
      "3. Исправь ТОЛЬКО несовпавшие SEARCH/REPLACE блоки ниже, сверяя каждый SEARCH символ-в-символ с обновлённым бандлом фактуры.",
      "4. Если проблемный фрагмент из несовпавшего блока в обновлённом бандле уже отсутствует или стал уникальным — НЕ придумывай ему замену и просто пропусти его.",
      "5. Не дублируй один и тот же SEARCH несколько раз.",
      "",
      "Несовпавшие блоки прошлой попытки (исправь только их):",
      formatRejectedBlocks(rejectedBlocks),
    ].join("\n");
  } else if (error) {
    retry = `Прошлая попытка не прошла guard: ${error}.\nПрошлый diff (не применять повторно, перепроверь бандл и дай новый):\n${lastDiff ?? ""}\nВерни только новые SEARCH/REPLACE блоки. NO_CHANGES запрещён, если reasoning ниже указывает дубли/мусор.`;
  } else {
    retry = "Очисти этот бандл и верни только SEARCH/REPLACE блоки. NO_CHANGES запрещён, если reasoning ниже указывает дубли, near-dup, мусор, off-topic или рекламу — в этом случае режь конкретные повторы из reasoning.";
  }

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
