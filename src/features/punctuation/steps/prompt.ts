// Шаг 2: сборка сообщений для LLM-корректора (системный промпт из БД + нумерованные абзацы).
// При stateful-ретрае передаём обновлённый текст и только отклонённые правки с причинами (паттерн cleaner).
import type { ChatMessage } from "@/shared/lib/llm/types";
import { numberParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import type { PunctuationEdit } from "../types/punctuation.types";

export interface BuildPunctuationMessagesOptions {
  error?: string | null;
  rejectedEdits?: PunctuationEdit[];
}

function formatRejectedEdits(edits: PunctuationEdit[]): string {
  return edits
    .map((e, idx) => {
      const code = e.rejectReason ?? "rejected";
      const detail = e.rejectDetail ? ` — ${e.rejectDetail}` : "";
      return [
        `Правка ${idx + 1} [${e.paragraph} · ${e.category}] отклонена (${code}${detail}):`,
        `  find: ${JSON.stringify(e.find)}`,
        `  replace: ${JSON.stringify(e.replace)}`,
        `  reason: ${e.reason}`,
      ].join("\n");
    })
    .join("\n\n");
}

export function buildPunctuationMessages(
  workingText: string,
  systemPrompt: string,
  options: BuildPunctuationMessagesOptions = {},
): ChatMessage[] {
  const numbered = numberParagraphs(workingText);
  const { error, rejectedEdits } = options;

  let header: string;
  if (rejectedEdits && rejectedEdits.length > 0) {
    header = [
      `Прошлая попытка частично не прошла валидацию${error ? `: ${error}` : ""}.`,
      "Текст ниже УЖЕ обновлён всеми валидными правками прошлой попытки — они уже применены.",
      "СТРОГИЕ ПРАВИЛА ДЛЯ ЭТОЙ ПОПЫТКИ:",
      "1. Не повторяй и не отменяй ранее применённые правки.",
      "2. Исправь ТОЛЬКО перечисленные ниже отклонённые правки, сверяя каждый find символ-в-символ с обновлённым текстом ниже и устраняя причину отклонения.",
      "3. Если какая-то отклонённая правка была ложной (стиль/синоним) или уже не актуальна — пропусти её. Если не осталось ничего к исправлению, верни {\"edits\": []}.",
      "",
      "Отклонённые правки прошлой попытки:",
      formatRejectedEdits(rejectedEdits),
    ].join("\n");
  } else if (error?.trim()) {
    header = [
      `Предыдущая попытка отклонена по причине: ${error.trim()}.`,
      "Проверь текст ниже и верни СТРОГО валидный JSON-объект {\"edits\": [...]}. Если ошибок нет, верни {\"edits\": []}.",
    ].join("\n");
  } else {
    header = "Проверь следующий текст и верни только JSON с массивом edits.";
  }

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: `${header}\n\n${numbered}` },
  ];
}
