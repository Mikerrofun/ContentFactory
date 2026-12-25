// Единый реестр всех промпт-файлов (БД ⇄ локальные .md бэкапы) и правил их валидации.
import type { PromptFileDefinition, PromptRegistry } from "../types/prompt-revision.types";

const GENERATION_ENTRIES: ReadonlyArray<{ name: string; path: string }> = [
  { name: "PILLARS", path: "docs/Facts:Case:Best/PILLARS.md" },
  { name: "VOICE", path: "docs/Facts:Case:Best/VOICE.md" },
  { name: "GUARDRAILS", path: "docs/Facts:Case:Best/GUARDRAILS.md" },
  { name: "STANDARD", path: "docs/Facts:Case:Best/STANDARD.md" },
  { name: "LESSONS", path: "docs/Info_ForGeneration/LESSONS.md" },
  { name: "STYLE_TRANSLATION", path: "docs/Info_ForGeneration/STYLE_TRANSLATION.md" },
  { name: "VOICE_FINGERPRINT", path: "docs/Info_ForGeneration/VOICE_FINGERPRINT.md" },
  { name: "anti_markers", path: "docs/Info_ForGeneration/Markers/anti_markers.md" },
  { name: "biomarkers", path: "docs/Info_ForGeneration/Markers/biomarkers.md" },
  { name: "emotional_markers", path: "docs/Info_ForGeneration/Markers/emotional_markers.md" },
  { name: "fear_markers", path: "docs/Info_ForGeneration/Markers/fear_markers.md" },
  { name: "humanizer", path: "docs/Info_ForGeneration/Skills/SKILL.md" },
  { name: "copy-writing", path: "docs/Info_ForGeneration/Skills/copy-writing-principles.md" },
  { name: "title-examples", path: "docs/Info_ForGeneration/title-examples.md" },
  { name: "title-skill", path: "docs/Info_ForGeneration/Skills/SKILL(Title_generation).md" },
  { name: "Generation_Judge_Rules", path: "docs/Info_ForGeneration/Generation_Judge_Rules.md" },
  { name: "Generation_Cleaner_Prompt", path: "docs/Info_ForGeneration/Generation_Cleaner_Prompt.md" },
  { name: "Regeneration_Prompt", path: "docs/Info_ForGeneration/Regeneration_Prompt.md" },
  { name: "Punctuation_Prompt", path: "docs/Info_ForGeneration/Punctuation_Prompt.md" },
  // Вынесенные из TypeScript базовые промпты контура генерации (объединены в 1 файл на шаг)
  { name: "Body_Base_Prompt", path: "docs/Info_ForGeneration/Body_Base_Prompt.md" },
  { name: "Draft_Angles", path: "docs/Info_ForGeneration/Draft_Angles.md" },
  { name: "Judge_Base_Prompt", path: "docs/Info_ForGeneration/Judge_Base_Prompt.md" },
  { name: "Title_Base_Prompt", path: "docs/Info_ForGeneration/Title_Base_Prompt.md" },
];

const VALIDATION_ENTRIES: ReadonlyArray<{ name: string; path: string }> = [
  { name: "Validation_SubAgents_Base_Prompt", path: "docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md" },
  { name: "Validation_Analyst_Prompt", path: "docs/Info_ForGeneration/Validation_Analyst_Prompt.md" },
  { name: "Validation_Groundedness_Prompt", path: "docs/Info_ForGeneration/Validation_Groundedness_Prompt.md" },
  { name: "Validation_Compliance_Prompt", path: "docs/Info_ForGeneration/Validation_Compliance_Prompt.md" },
  { name: "Validation_Voice_Tone_Prompt", path: "docs/Info_ForGeneration/Validation_Voice_Tone_Prompt.md" },
  { name: "Validation_AI_Tells_Prompt", path: "docs/Info_ForGeneration/Validation_AI_Tells_Prompt.md" },
  { name: "Validation_Structure_Prompt", path: "docs/Info_ForGeneration/Validation_Structure_Prompt.md" },
  { name: "Validation_Synthesizer_Prompt", path: "docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md" },
  // Вынесенный из TypeScript промпт EvalKit (BeforeLearning §3.1)
  { name: "Eval_Judge_Prompt", path: "docs/Info_ForGeneration/Eval_Judge_Prompt.md" },
];

export const GENERATION_PROMPT_FILES: readonly PromptFileDefinition[] = GENERATION_ENTRIES.map((e, i) => ({
  registry: "generation",
  name: e.name,
  path: e.path,
  order: i + 1,
}));

export const VALIDATION_PROMPT_FILES: readonly PromptFileDefinition[] = VALIDATION_ENTRIES.map((e, i) => ({
  registry: "validation",
  name: e.name,
  path: e.path,
  order: i + 1,
}));

export const ALL_PROMPT_FILES: readonly PromptFileDefinition[] = [
  ...GENERATION_PROMPT_FILES,
  ...VALIDATION_PROMPT_FILES,
];

export function getPromptFileDefinitions(registry: PromptRegistry): readonly PromptFileDefinition[] {
  return registry === "generation" ? GENERATION_PROMPT_FILES : VALIDATION_PROMPT_FILES;
}

// Обязательные плейсхолдеры шаблонных промптов (проверяются перед записью ревизии).
export const REQUIRED_PLACEHOLDERS: Readonly<Record<string, readonly string[]>> = {
  Body_Base_Prompt: ["{{pillar}}", "{{description}}"],
  Title_Base_Prompt: ["{{maxChars}}", "{{pillar}}", "{{format}}", "{{topic}}"],
  Eval_Judge_Prompt: ["{{promptVersion}}"],
};

export const MARKER_PROMPT_NAMES: Readonly<Record<string, "fear" | "bio" | "emotional" | "anti">> = {
  fear_markers: "fear",
  biomarkers: "bio",
  emotional_markers: "emotional",
  anti_markers: "anti",
};
