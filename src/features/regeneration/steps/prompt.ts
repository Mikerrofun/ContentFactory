// Сборка сообщений system + user для этапа перегенерации.
// Все правила режимов (surgical/deep), приоритетов и формата <fixes> + <regenerated_post>
// живут в одном Regeneration_Prompt в БД.
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import { numberParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import { REGENERATION_PRIORITY_CHECKERS } from "../config/regeneration.config";
import type { PreparedRegenerationInput, PreparedRegenerationIssue } from "../types/regeneration.types";

const PRIORITY_CHECKERS_SET = new Set<string>(REGENERATION_PRIORITY_CHECKERS);

function formatPrioritySummary(issues: readonly PreparedRegenerationIssue[]): string[] {
  const priorityIssues = issues.filter(
    (issue) =>
      (issue.severity === "high" || issue.severity === "medium") &&
      issue.checkers.some((c) => PRIORITY_CHECKERS_SET.has(c)),
  );
  if (priorityIssues.length === 0) return [];

  return [
    "",
    "## Сводка обязательных замечаний (high / medium: groundedness, compliance, ai_tells)",
    "Каждое замечание ниже обязательно к устранению по сути причины; они важнее сохранения завязки и сюжетной рамки.",
    ...priorityIssues.map((issue) => {
      const claimPart = issue.claimId
        ? ` | claim=${issue.claimId}${issue.claimType ? ` (${issue.claimType})` : ""}`
        : "";
      return `- ${issue.id} | ${issue.paragraph} | ${issue.severity} | ${issue.checkers.join(", ")}${claimPart}`;
    }),
  ];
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
    `- Режим редактуры: ${prepared.mode}`,
    ...formatPrioritySummary(prepared.issues),
    "",
    "## Исходный пост",
    numberParagraphs(prepared.oldText),
  ];

  const issuesPayload = prepared.issues.map((issue) => {
    const item: Record<string, unknown> = {
      id: issue.id,
      paragraph: issue.paragraph,
      quote: issue.quote,
      checkers: issue.checkers,
      severity: issue.severity,
      agreedByBoth: issue.agreedByBoth,
      reason: issue.reason,
    };
    if (issue.claimId) item.claimId = issue.claimId;
    if (issue.claimType) item.claimType = issue.claimType;
    if (issue.claimText) item.claimText = issue.claimText;
    return item;
  });

  parts.push(
    "",
    "## Замечания валидации (сверху вниз по абзацам)",
    JSON.stringify(issuesPayload, null, 2),
  );

  if (prepared.judgeSpecificNotes.length > 0 || prepared.judgeGeneralNotes.length > 0) {
    parts.push(
      "",
      "## Заметки судьи по победителю (WinnerProblemsSummury — минимальный приоритет, ниже voice_tone)",
      "Судья оценивал драфт без бандла фактов: менять факты, цифры, даты и условия по этим заметкам запрещено.",
    );
    if (prepared.judgeSpecificNotes.length > 0) {
      parts.push(
        "",
        "### Конкретные места (J1..Jn)",
        JSON.stringify(prepared.judgeSpecificNotes, null, 2),
      );
    }
    if (prepared.judgeGeneralNotes.length > 0) {
      parts.push(
        "",
        "### Общие замечания и напутствия",
        ...prepared.judgeGeneralNotes.map((note) => `- ${note}`),
      );
    }
  }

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
