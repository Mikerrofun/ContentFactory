// Заголовки/шаблоны секций контекста (рендер специй — компактно, по правилу типа).
import type { Role } from "../../types/retrieval.types";

export const SECTION_HEADERS: Record<Role, string> = {
  anchor: "## ГЛАВНЫЙ ИСТОЧНИК — Якорь. Пост раскрывает якорь; всё ниже — вспомогательная фактура, не тема",
  donor: "## Фактура-донор",
  best: "## Эталон стиля (few-shot, копировать стиль и структуру, не содержание)",
  fact: "## Факты (number-guard)",
  swipe: "## Морф-шаблон (образец структуры; НЕ копировать дословно)",
  audience: "## Язык аудитории",
};

export const SWIPE_HEADER = SECTION_HEADERS.swipe;