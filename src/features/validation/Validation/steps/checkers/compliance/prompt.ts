// Сборка user-сообщения compliance: шапка + пост с [Pn] + компактный паспорт БЕЗ бандла.
// System собирает раннер (base субагентов + полный GUARDRAILS + этот промт); здесь только user.
import { splitParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { ComplianceInput } from "./types";

export function buildComplianceMessages(input: ComplianceInput, lastError: string | null): ChatMessage[] {
  const paragraphs = splitParagraphs(input.text);
  const body = paragraphs.map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");

  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);

  const claims = input.passport.claims
    .map((c) => `${c.id} [${c.type}] «${c.quote}» — ${c.text}`)
    .join("\n");
  const numbers = input.passport.numbers
    .map((n) => `${n.kind} «${n.value}» — «${n.quote}»`)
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
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, score, issues[]} по контракту чекера.`
      : 'Проверь формулировки поста по красным линиям и верни один строгий JSON-объект {checkerId: "compliance", score, issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
