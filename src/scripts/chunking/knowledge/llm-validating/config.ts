// Промпт и допустимые значения для `knowledge` (facts / topic / pillars). Справочник тем — целиком.
import type { ChatMessage } from "../../lib/llm";
import { KNOWLEDGE_TOPICS } from "../config";

export { TOPIC_REFERENCE_PATH } from "../config";
export { KNOWLEDGE_LLM_PROMPT_VERSION } from "../config";

export const FACTS_MIN = 5;
export const FACTS_MAX = 5;

// 4 пиллара (PILLARS.md). У knowledge их 1–3 (multi-label); все 4 практически невозможны.
export const KNOWLEDGE_PILLARS = ["PROOF", "METHOD", "TRUST", "HUMAN"] as const;
export const PILLARS_MIN = 1;
export const PILLARS_MAX = 3;

export const KNOWLEDGE_SYSTEM_PROMPT = [
  "Ты — аналитик контента. Извлекаешь атомарные факты, тему и пиллары из текста.",
  "Отвечай СТРОГО одним JSON-объектом, без markdown и пояснений.",
  `Формат: {"facts": [строки], "topic": "тема" | null, "pillars": ["PILLAR", ...]}.`,
  `facts — ${FACTS_MIN}–${FACTS_MAX} атомарных фактов (каждый — одна законченная мысль, без воды).`,
  "topic — ровно одна тема из справочника ниже; null, если текст не подходит ни к одной теме.",
  `pillars — ${PILLARS_MIN}–${PILLARS_MAX} наиболее подходящих пиллара из: ${KNOWLEDGE_PILLARS.join(", ")}.`,
  "Пиши только реально присущие тексту пиллары; не ставь все 4 сразу.",
  "Не выдумывай темы/пиллары вне справочников и не дублируй факты.",
].join("\n");

export function buildKnowledgeMessages(text: string, reference: string): ChatMessage[] {
  const user = [
    "Справочник тем/ниш (whitelist для topic):",
    reference,
    "",
    `Пиллары (whitelist для pillars): ${KNOWLEDGE_PILLARS.join(", ")}`,
    "",
    "Текст:",
    text,
    "",
    `Извлеки ${FACTS_MIN}–${FACTS_MAX} фактов, одну тему (или null) и ${PILLARS_MIN}–${PILLARS_MAX} пиллара.`,
  ].join("\n");
  return [
    { role: "system", content: KNOWLEDGE_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

// Множества допустимых значений для валидации.
export const ALLOWED_TOPICS: ReadonlySet<string> = new Set(KNOWLEDGE_TOPICS);
export const ALLOWED_PILLARS: ReadonlySet<string> = new Set(KNOWLEDGE_PILLARS);