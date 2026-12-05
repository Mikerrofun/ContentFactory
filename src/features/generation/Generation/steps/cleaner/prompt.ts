// Сборка сообщений cleaner-вызова (G2). Микропромпт чистильщика + собранный промпт.
import type { BuildCleanerMessages } from "./types";

export const buildCleanerMessages: BuildCleanerMessages = ({ assembled, cleanerPrompt, error }) => [
  { role: "system", content: cleanerPrompt },
  {
    role: "user",
    content: error
      ? `Прошлая попытка невалидна: ${error}\nВерни только очищенный промпт, без обёрток и отчётов.\n\nСобранный промпт:\n${assembled}`
      : `Очисти этот промпт и верни только результат:\n\n${assembled}`,
  },
];