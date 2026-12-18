// Сборка user-сообщения compliance: шапка + пост с [Pn] + компактный паспорт БЕЗ бандла.
// System собирает раннер (base субагентов + полный GUARDRAILS + этот промт); здесь только user.
import { formatParagraphTag, numberParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { ComplianceInput } from "./types";

export function buildComplianceMessages(input: ComplianceInput, lastError: string | null): ChatMessage[] {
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
  const suspicious = (input.passport.suspicious ?? [])
    .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
    .join("\n");
  // При пустом suspicious[] секцию целиком не выводим, чтобы не создавать негативный прайминг.
  const suspiciousSection = suspicious
    ? ["Подозрительные места (suspicious):", suspicious, ""]
    : [];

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
    ...suspiciousSection,
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, issues[]} по контракту чекера.`
      : 'Проверь формулировки поста по красным линиям и верни один строгий JSON-объект {checkerId: "compliance", issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
