// Сборка сообщений system + user для этапа перегенерации.
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import { numberParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import type { PreparedRegenerationInput, RegenerationMode } from "../types/regeneration.types";

function modeInstruction(mode: RegenerationMode): string {
  if (mode === "deep") {
    return [
      "Режим редактуры: `deep` (глубокая правка).",
      "У поста системные или тяжёлые проблемы: сохраняя главную мысль, угол подачи и все проверенные факты из бандла, ты можешь существенно перестраивать переходы, связки и проблемные блоки по тексту, чтобы пост снова читался цельно и живо.",
    ].join("\n");
  }
  return [
    "Режим редактуры: `surgical` (бережная точечная правка).",
    "Правь проблемные абзацы и при необходимости целиком подправляй ближайшие соседние абзацы ради органичной сшивки стыков, не переписывая остальные чистые части поста.",
  ].join("\n");
}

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
    "",
    modeInstruction(prepared.mode),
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
      "## Якорь поста (основа структуры; факты из других чанков бандла в посте не трогать)",
      "Ниже дан только якорь поста. Остальные факты, цифры и детали, которые уже присутствуют в исходном посте, взяты из других чанков бандла по этому якорю и проверены — менять и удалять их запрещено.",
      "",
      prepared.contextText,
    );
  }

  const issuesPayload = prepared.issues.map((issue) => ({
    paragraph: issue.paragraph,
    quote: issue.quote,
    ...(issue.claimId ? { claimId: issue.claimId } : {}),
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
