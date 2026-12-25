// Сборка сообщений system + user для этапа перегенерации.
// Все правила режимов (surgical/deep) и правило работы с якорем живут в одном Regeneration_Prompt в БД.
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import { numberParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import type { PreparedRegenerationInput } from "../types/regeneration.types";

export function buildRegenerationMessages(
  prepared: PreparedRegenerationInput,
  systemPrompt: string,
  guardrails: string,
  lastError: string | null = null,
): ChatMessage[] {
  const system = `${systemPrompt.trim()}\n\n---\n\n${guardrails.trim()}`;

  const parts: string[] = [
    "## Метаданные поста и режим редактуры",
    `- Пиллар: ${prepared.pillar}`,
    `- Тема: ${prepared.topic ?? "не указана"}`,
    `- Формат: ${prepared.format ?? "не указан"}`,
    `- Режим редактуры: ${prepared.mode}`,
  ];

  if (prepared.bestExamples.length > 0) {
    parts.push(
      "",
      "## Примеры живости речи (только для ориентира стиля, факты и сюжет отсюда не брать)",
      ...prepared.bestExamples.flatMap((ex, idx) => [
        `### Эталон ${idx + 1} (${ex.id}${ex.pillar ? `, ${ex.pillar}` : ""})`,
        ex.text,
        "",
      ]),
    );
  }

  if (prepared.contextKind === "full" && prepared.contextText) {
    parts.push(
      "",
      "## Полный бандл (источник истины по фактам, цифрам и условиям)",
      prepared.contextText,
    );
  } else if (prepared.contextKind === "anchor" && prepared.contextText) {
    parts.push(
      "",
      "## Якорь поста (режим surgical без groundedness; остальные факты из поста не трогать)",
      prepared.contextText,
    );
  }

  const issuesPayload = prepared.issues.map((issue) => ({
    paragraph: issue.paragraph,
    quote: issue.quote,
    checkers: issue.checkers,
    severity: issue.severity,
    agreedByBoth: issue.agreedByBoth,
    reason: issue.reason,
  }));

  parts.push(
    "",
    "## Исходный пост",
    numberParagraphs(prepared.oldText),
    "",
    "## Замечания валидации (сверху вниз по абзацам)",
    JSON.stringify(issuesPayload, null, 2),
  );

  if (lastError) {
    parts.push(
      "",
      "## Ошибка предыдущей попытки (исправь её в новом ответе)",
      lastError,
    );
  }

  return [
    { role: "system", content: system },
    { role: "user", content: parts.join("\n") },
  ];
}
