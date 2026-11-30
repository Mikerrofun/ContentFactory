// Чистая валидация ответа модели для `knowledge` (facts / topic / pillars).
import { ALLOWED_PILLARS, ALLOWED_TOPICS, FACTS_MAX, FACTS_MIN, PILLARS_MAX, PILLARS_MIN } from "./config";
import type { KnowledgeLLMAnswer, KnowledgeValidation } from "./types";

export function validateKnowledgeAnswer(answer: unknown): KnowledgeValidation {
  if (typeof answer !== "object" || answer === null) return { ok: false, error: "ответ не объект" };
  // Вход недоверенный (JSON модели) → unknown; ниже сужаем к ожидаемой схеме.
  const a = answer as Partial<KnowledgeLLMAnswer>;

  const rawFacts = a.facts;
  if (!Array.isArray(rawFacts)) return { ok: false, error: "facts не массив" };
  const facts: string[] = [];
  for (const item of rawFacts) {
    if (typeof item !== "string" || item.trim().length === 0) return { ok: false, error: `facts: не непустая строка (${String(item)})` };
    facts.push(item.trim());
  }
  if (facts.length < FACTS_MIN || facts.length > FACTS_MAX) {
    return { ok: false, error: `facts: ${facts.length}, ожидалось ${FACTS_MIN}–${FACTS_MAX}` };
  }

  const rawTopic = a.topic;
  let topic: string | null = null;
  if (rawTopic !== null && rawTopic !== undefined) {
    if (typeof rawTopic !== "string" || !ALLOWED_TOPICS.has(rawTopic)) {
      return { ok: false, error: `topic вне справочника (${String(rawTopic)})` };
    }
    topic = rawTopic;
  }

  const rawPillars = a.pillars;
  if (!Array.isArray(rawPillars)) return { ok: false, error: "pillars не массив" };
  const pillars: string[] = [];
  for (const item of rawPillars) {
    if (typeof item !== "string" || !ALLOWED_PILLARS.has(item)) {
      return { ok: false, error: `pillars: недопустимый пиллар (${String(item)})` };
    }
    if (!pillars.includes(item)) pillars.push(item);
  }
  if (pillars.length < PILLARS_MIN || pillars.length > PILLARS_MAX) {
    return { ok: false, error: `pillars: ${pillars.length}, ожидалось ${PILLARS_MIN}–${PILLARS_MAX}` };
  }

  return { ok: true, value: { facts, topic, pillars } };
}