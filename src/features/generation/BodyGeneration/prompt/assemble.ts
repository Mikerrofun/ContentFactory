// Ассемблер: секции → порядок SECTION_ORDER → XML-блоки. Без подсчёта токенов и обрезки.
import { SECTION_CLOSE, sectionOpenTag } from "@/shared/config/prompt-format.config";
import { parseBasePromptSections } from "@/features/prompts";
import {
  BODY_BASE_PROMPT_FILE,
  SECTION_ORDER,
  SECTION_SOURCES,
} from "../config/generation.config";
import type { AssembledPrompt, GenerationInput, PromptSection } from "../types/generation.types";
import {
  bundleSection,
  outputSection,
  roleSection,
  staticSection,
} from "./base/sections";

export function buildSections(files: Map<string, string>, input: GenerationInput): PromptSection[] {
  const basePrompt = parseBasePromptSections(files.get(BODY_BASE_PROMPT_FILE) ?? "");
  const byId: Record<string, PromptSection> = {
    "00": roleSection(input, basePrompt.role),
    "01": bundleSection(input),
    "09": outputSection(basePrompt.output),
  };

  for (const id of SECTION_ORDER) {
    if (byId[id]) continue;
    const sources = SECTION_SOURCES[id] ?? [];
    byId[id] = staticSection(id, sources, sources.map((s) => files.get(s) ?? ""));
  }

  return SECTION_ORDER.map((id) => byId[id]);
}

function renderSection(s: PromptSection): string {
  return `${sectionOpenTag(s.id, s.source)}\n${s.body}\n${SECTION_CLOSE}`;
}

export function assemblePrompt(sections: PromptSection[]): AssembledPrompt {
  const rendered = sections.map(renderSection);
  return { sections, text: rendered.join("\n\n") };
}