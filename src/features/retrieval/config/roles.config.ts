// Роли и их приоритет (меньше — главнее).
// Статика (best/swipe/fact) выше исчерпываемого case; knowledge-донор — субстанция, высоко.
import type { Role } from "../types/retrieval.types";

export const ROLE_PRIORITY: Record<Role, number> = {
  anchor: 0,
  donor: 1, // knowledge-сосед (фактура)
  best: 2, // золотой пост (статика)
  fact: 3, // number-guard (статика)
  swipe: 4, // морф-шаблон (статика)
  case_proof: 5, // case-доказательство (исчерпываемое)
  audience: 6, // язык аудитории
};

// Порядок секций в контексте.
export const ROLE_ORDER: Role[] = [
  "anchor",
  "donor",
  "best",
  "fact",
  "swipe",
  "case_proof",
  "audience",
];