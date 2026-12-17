// Сборка user-сообщения groundedness: шапка + пост с [Pn] + компактный паспорт + бандл.
// System собирает раннер (base субагентов + этот промт); здесь только user.
import { formatParagraphTag, numberParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { GroundednessInput } from "./types";

export function buildGroundednessMessages(input: GroundednessInput, lastError: string | null): ChatMessage[] {
  const body = numberParagraphs(input.text);

  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);

  const claims = input.passport.claims
    .map((c) => `${c.id} [${c.type}] ${formatParagraphTag(c.paragraphIndex)} «${c.quote}» — ${c.text}`)
    .join("\n");
  const numbers = input.passport.numbers
    .map((n) => `${n.kind} ${formatParagraphTag(n.paragraphIndex)} «${n.value}» — «${n.quote}»`)
    .join("\n");

  const user = [
    ...header,
    "",
    "ТЕКСТ ПОСТА:",
    body,
    "",
    "ПАСПОРТ (разбор аналитика; при расхождении с текстом верить тексту поста):",
    `Сводка: ${input.passport.summary}`,
    "",
    "Утверждения (claims):",
    claims || "(реестр пуст)",
    "",
    "Числа (numbers):",
    numbers || "(реестр пуст)",
    "",
    "БАНДЛ (единственный источник подтверждения сведений поста):",
    input.bundleContext,
    "",
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, issues[]} по контракту чекера.`
      : 'Сверь каждое утверждение с бандлом и верни один строгий JSON-объект {checkerId: "groundedness", issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
