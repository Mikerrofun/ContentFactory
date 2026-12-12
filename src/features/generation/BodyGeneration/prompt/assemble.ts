// Ассемблер: секции → порядок SECTION_ORDER → XML-блоки. Без подсчёта токенов и обрезки.
import { SECTION_CLOSE, sectionOpenTag } from "@/shared/config/prompt-format.config";
import {
  SECTION_ORDER,
  SECTION_SOURCES,
} from "../config/generation.config";
import type { AssembledPrompt, GenerationInput, PromptSection } from "../types/generation.types";
import {
  bundleSection,
  fewShotSection,
  outputSection,
  roleSection,
  staticSection,
} from "./base/sections";

export function buildSections(files: Map<string, string>, input: GenerationInput): PromptSection[] {
  const byId: Record<string, PromptSection> = {
    "00": roleSection(input),
    "01": bundleSection(input),
    "08": fewShotSection(),
    "09": outputSection(),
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