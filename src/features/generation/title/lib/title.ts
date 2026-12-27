// Шаг генерации заголовка: отдельный LLM-вызов после тела.
// Промпт: тело → скилл → примеры → статика. ≤60, 3 попытки с ошибкой агенту.
// После исчерпания попыток — честный throw (прогон падает, аварийного фоллбэка нет).
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { TITLE_MAX_CHARS } from "../config/title.config";
import { assembleTitlePrompt, buildTitleSections } from "../prompt/title-assemble";
import type { ChatMessage } from "../../BodyGeneration/lib/chat-types";
import type { GenerateTitleFn, TitleInput } from "../types/title.types";

// Валидация: непустой + длина ≤60. Любая невалидность → ошибка агенту.
export function validateTitle(raw: string): string | null {
  const clean = raw.trim();
  if (clean.length === 0) return "Заголовок пустой. Верни непустую строку.";
  if (Array.from(clean).length > TITLE_MAX_CHARS) {
    return `Заголовок длиннее ${TITLE_MAX_CHARS} символов. Сократи до ${TITLE_MAX_CHARS}.`;
  }
  return null;
}

function buildMessages(input: TitleInput, error: string | null): ChatMessage[] {
  const prompt = assembleTitlePrompt(buildTitleSections(input));
  return [
    { role: "system", content: prompt.text },
    {
      role: "user",
      content: error
        ? `Прошлая попытка невалидна: ${error}\nИсправь и верни только строку заголовка.`
        : "Придумай заголовок к посту.",
    },
  ];
}

export const generateTitle: GenerateTitleFn = async (input, chat) => {
  let lastError: string | null = null;
  let totalCost = 0;
  let usedFallback = false;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const llm = await chat(buildMessages(input, lastError));
    totalCost += llm.cost ?? 0;
    if (llm.fallback) usedFallback = true;
    lastError = validateTitle(llm.text);
    if (!lastError) {
      return {
        title: llm.text.trim(),
        model: llm.model,
        fallback: usedFallback,
        files: input.fileRefs ?? [],
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        attempts: attempt,
      };
    }
  }

  throw new Error(`title: не удалось получить валидный заголовок за ${RETRY_DEFAULTS.validateAttempts} попыток`);
};