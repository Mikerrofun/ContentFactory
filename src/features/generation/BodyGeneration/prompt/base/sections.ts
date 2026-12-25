// Секции промпта: 00 ROLE (шаблон Body_Role_Prompt из БД), 01 BUNDLE, 09 OUTPUT (Body_Output_Prompt из БД).
// Статические секции (02–07) грузятся из БД и объединяются в assemble.
import type { GenerationInput, PromptSection } from "../../types/generation.types";
import { SECTION_HEADERS, SECTION_JOIN } from "../../config/generation.config";

export function roleSection(input: GenerationInput, template: string): PromptSection {
  const body = template
    .replaceAll("{{pillar}}", input.pillar)
    .replaceAll("{{description}}", input.description)
    .trim();
  return { id: "00", header: SECTION_HEADERS["00"], source: "role", body };
}

export function bundleSection(input: GenerationInput): PromptSection {
  const { bundle } = input;
  const anchor = bundle.anchor;
  // Якорь живёт ровно один раз — первым блоком внутри bundle.context (retrieval,
  // заголовок «ГЛАВНЫЙ ИСТОЧНИК»). Здесь его НЕ повторяем, иначе дубль в секции 01.
  const body = [
    anchor.profile.topic ? `Тема: ${anchor.profile.topic}` : "",
    "",
    "Фактура-бандл (доноры, факты, эталоны, морф-шаблоны, язык аудитории):",
    bundle.context,
    bundle.truncated ? "\n[бандл обрезан по бюджету]" : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { id: "01", header: SECTION_HEADERS["01"], source: "bundle", body };
}

export function outputSection(template: string): PromptSection {
  return {
    id: "09",
    header: SECTION_HEADERS["09"],
    source: "output",
    body: template.trim(),
  };
}

export function staticSection(id: string, sources: string[], bodies: string[]): PromptSection {
  const body = bodies.filter((b) => b && b.trim().length > 0).join(SECTION_JOIN);
  return { id, header: SECTION_HEADERS[id], source: sources.join("+"), body };
}
