// Сборка сообщений аналитика: system = ValidationFiles.text целиком; user = шапка + текст с [Pn].
// Нумерация абзацев делает paragraphIndex надёжным: считать абзацы модель не должна.
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import { splitParagraphs } from "./metrics";
import type { AnalystInput } from "./types";

export function buildAnalystMessages(input: AnalystInput, systemText: string, lastError: string | null): ChatMessage[] {
  const paragraphs = splitParagraphs(input.text);
  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);
  if (input.title) header.push(`Предварительный заголовок: ${input.title}`);
  const body = paragraphs.map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");
  const user = [
    ...header,
    "",
    body,
    "",
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект по контракту паспорта, без metrics.`
      : "Составь паспорт текста одним строгим JSON-объектом по контракту (без metrics — его добавит код).",
  ].join("\n");
  return [
    { role: "system", content: systemText },
    { role: "user", content: user },
  ];
}
