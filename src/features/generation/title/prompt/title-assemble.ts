// Сборка title-промпта: секции 00..05 → XML-блоки.
// 00 ROLE+правила (Title_Role_Prompt из БД), 01 ТЕЛО, 02 СКИЛЛ, 03 ПРИМЕРЫ, 04 СТАТИКА, 05 OUTPUT (Title_Output_Prompt из БД).
import { parseBasePromptSections } from "@/features/prompts";
import {
  TITLE_BASE_PROMPT_FILE,
  TITLE_MAX_CHARS,
  TITLE_SECTION_HEADERS,
  TITLE_SECTION_ORDER,
  TITLE_SECTION_SOURCES,
} from "../config/title.config";
import { SECTION_JOIN } from "../../BodyGeneration/config/generation.config";
import type { AssembledPrompt, PromptSection } from "../../BodyGeneration/types/generation.types";
import type { TitleInput } from "../types/title.types";

function roleSection(input: TitleInput, template: string): PromptSection {
  const formatPart = input.format ? `; формат ${input.format}.` : ".";
  const topicLine = input.topic ? `Тема: ${input.topic}.` : "";
  const body = template
    .replaceAll("{{maxChars}}", String(TITLE_MAX_CHARS))
    .replaceAll("{{pillar}}", input.pillar)
    .replaceAll("{{format}}", formatPart)
    .replaceAll("{{topic}}", topicLine)
    .trim();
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

function outputSection(template: string): PromptSection {
  return {
    id: "05",
    header: TITLE_SECTION_HEADERS["05"],
    source: "output",
    body: template.trim(),
  };
}

export function buildTitleSections(input: TitleInput): PromptSection[] {
  const { files } = input;
  const basePrompt = parseBasePromptSections(files.get(TITLE_BASE_PROMPT_FILE) ?? "");
  const byId: Record<string, PromptSection> = {
    "00": roleSection(input, basePrompt.role),
    "01": bodySection(input),
    "05": outputSection(basePrompt.output),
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
