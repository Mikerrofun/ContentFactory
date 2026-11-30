// Промпт и допустимые значения для `case.fearClosed`. Справочник — целиком.
import type { ChatMessage } from "../../lib/llm";

export const FEAR_REFERENCE_PATH = "docs/Info_ForGeneration/Markers/fear_markers.md";

// 7 страхов аудитории (см. llmContent.md §1).
export const FEAR_VALUES = [1, 2, 3, 4, 5, 6, 7] as const;

// Ровно 5 атомарных фактов (как у knowledge).
export const FACTS_MIN = 5;
export const FACTS_MAX = 5;

export const CASE_SYSTEM_PROMPT = [
  "Ты — аналитик контента. Извлекаешь атомарные факты и определяешь, какие страхи аудитории закрывает кейс.",
  "Отвечай СТРОГО одним JSON-объектом, без markdown и пояснений.",
  "Формат: {\"facts\": [строки], \"fearClosed\": [номера страхов 1..7]}.",
  `facts — ${FACTS_MIN}–${FACTS_MAX} атомарных фактов (каждый — одна законченная мысль, без воды и дублей).`,
  "fearClosed — номера страхов 1..7; пустой массив [] — если кейс не закрывает ни один страх.",
  "Не выдумывай факты вне текста и номера страхов вне 1..7.",
].join("\n");

export function buildCaseMessages(text: string, reference: string): ChatMessage[] {
  const user = [
    "Справочник «Маркеры закрытия страхов» (используй его как критерии):",
    reference,
    "",
    "Кейс:",
    text,
    "",
    `Извлеки ${FACTS_MIN}–${FACTS_MAX} фактов и верни номера страхов 1..7 (без дублей).`,
  ].join("\n");
  return [
    { role: "system", content: CASE_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}