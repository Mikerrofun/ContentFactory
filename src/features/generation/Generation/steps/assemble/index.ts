// G1. assemble: buildSections → assemblePrompt (обёртка над BodyGeneration/prompt).
import { loadPromptFiles } from "../../../BodyGeneration/lib/prompt-files";
import { assemblePrompt, buildSections } from "../../../BodyGeneration/prompt/assemble";
import type { GenerationInput } from "../../../BodyGeneration/types/generation.types";

export interface AssembleDeps {
  loadFiles?: () => Promise<Map<string, string>>;
  build?: typeof buildSections;
  assemble?: typeof assemblePrompt;
}

export async function assembleStep(input: GenerationInput, deps: AssembleDeps = {}): Promise<string> {
  const loadFiles = deps.loadFiles ?? loadPromptFiles;
  const build = deps.build ?? buildSections;
  const assemble = deps.assemble ?? assemblePrompt;

  const files = await loadFiles();
  const sections = build(files, input);
  return assemble(sections).text;
}