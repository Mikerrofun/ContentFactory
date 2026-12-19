// Сборка title-промпта: секции 00..05 → XML-блоки.
// 00 ROLE+правила, 01 ТЕЛО, 02 СКИЛЛ, 03 ПРИМЕРЫ, 04 СТАТИКА, 05 OUTPUT.
import {
  TITLE_MAX_CHARS,
  TITLE_SECTION_HEADERS,
  TITLE_SECTION_ORDER,
  TITLE_SECTION_SOURCES,
} from "../config/title.config";
import { SECTION_JOIN } from "../../BodyGeneration/config/generation.config";
import type { AssembledPrompt, PromptSection } from "../../BodyGeneration/types/generation.types";
import type { TitleInput } from "../types/title.types";

function roleSection(input: TitleInput): PromptSection {
  const body = [
    "Ты — автор Telegram-постов Романа Пузата. Придумай ОДИН заголовок к готовому посту.",
    "Аудитория — русскоязычные читатели 40–65. Говори как человек, который хорошо относится к аудитории, будто от себя.",
    "",
    "Жёсткие правила:",
    `- Заголовок ≤${TITLE_MAX_CHARS} символов, первая строка, без кавычек/нумерации.`,
    "Без кликбейта, гарантий, обещаний, искусственной срочности и дефицита.",
    "Без выдуманных фактов, цифр, доходностей и прогнозов — только то, что реально есть в посте.",
    "Без AI-паттернов («в современном мире», «раскройте силу», «не X, а Y») и штампов.",
    "Конкретика > абстракция: одна мысль → один крючок.",
    "0–2 эмодзи, только когда усиливают смысл.",
    "Приоритет правил: красные линии и запреты из секции 04 (GUARDRAILS) имеют высший приоритет над любыми стилистическими рекомендациями и примерами.",
    "",
    `Пиллар: ${input.pillar}${input.format ? `; формат ${input.format}` : ""}.`,
    input.topic ? `Тема: ${input.topic}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { id: "00", header: TITLE_SECTION_HEADERS["00"], source: "role", body };
}

function bodySection(input: TitleInput): PromptSection {
  return { id: "01", header: TITLE_SECTION_HEADERS["01"], source: "body", body: input.body };
}

function staticSection(id: string, sources: string[], files: Map<string, string>): PromptSection {
  const body = sources
    .map((s) => files.get(s) ?? "")
    .filter((b) => b && b.trim().length > 0)
    .join(SECTION_JOIN);
  return { id, header: TITLE_SECTION_HEADERS[id], source: sources.join("+"), body };
}

function outputSection(): PromptSection {
  return {
    id: "05",
    header: TITLE_SECTION_HEADERS["05"],
    source: "output",
    body: [
      "Верни ТОЛЬКО одну строку — готовый заголовок. Без кавычек, пояснений, оценок, нумерации и альтернатив.",
      "Не дублируй первую строку тела — заголовок должен вынести её или задать крючок.",
    ].join("\n"),
  };
}

export function buildTitleSections(input: TitleInput): PromptSection[] {
  const { files } = input;
  const byId: Record<string, PromptSection> = {
    "00": roleSection(input),
    "01": bodySection(input),
    "05": outputSection(),
  };

  for (const id of TITLE_SECTION_ORDER) {
    if (byId[id]) continue;
    const sources = TITLE_SECTION_SOURCES[id] ?? [];
    byId[id] = staticSection(id, sources, files);
  }

  return TITLE_SECTION_ORDER.map((id) => byId[id]);
}

function renderSection(s: PromptSection): string {
  return `<section id="${s.id}" source="${s.source}">\n${s.body}\n</section>`;
}

export function assembleTitlePrompt(sections: PromptSection[]): AssembledPrompt {
  return { sections, text: sections.map(renderSection).join("\n\n") };
}