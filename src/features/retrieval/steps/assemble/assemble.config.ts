// Заголовки/шаблоны секций контекста (рендер специй — компактно, по правилу типа).
import type { Role } from "../../types/retrieval.types";

export const SECTION_HEADERS: Record<Exclude<Role, "swipe">, string> = {
  anchor: "## Якорь (тема)",
  donor: "## Фактура-донор",
  case_proof: "## Кейс-доказательство",
  best: "## Эталон стиля (few-shot, копировать можно)",
  fact: "## Факты (number-guard)",
  audience: "## Язык аудитории",
};

export const SWIPE_HEADER = "## Морф-шаблон (образец структуры; НЕ копировать дословно)";