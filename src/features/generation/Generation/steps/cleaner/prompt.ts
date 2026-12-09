// Сборка сообщений cleaner-вызова (G2): микропромпт + полный assembled-промпт.
// При провале guard добавляем ошибку и прошлый diff (не применять повторно).
import type { BuildCleanerMessages } from "./types";

export const buildCleanerMessages: BuildCleanerMessages = ({ assembled, cleanerPrompt, error, lastDiff }) => {
  const retry = error
    ? `Прошлая попытка не прошла guard: ${error}.\nПрошлый diff (не применять повторно, перепроверь промпт и дай новый):\n${lastDiff ?? ""}\nВерни только новые SEARCH/REPLACE блоки.`
    : "Очисти этот промпт и верни только SEARCH/REPLACE блоки (или NO_CHANGES, если чистить нечего).";

  return [
    { role: "system", content: cleanerPrompt },
    { role: "user", content: `${retry}\n\nСобранный промпт:\n${assembled}` },
  ];
};
