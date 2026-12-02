// Оркестратор generation: loadSections → assemble → chat (тело) → generateTitle → GenerationResult.
// Вход — BundleResult из retrieval. DI для тестов (мок без БД/сети).
import { PROMPT_VERSION } from "./config/models.config";
import { chatWithFallback } from "./lib/llm";
import { generateTitle } from "./lib/title";
import { loadPromptFiles } from "./lib/prompt-files";
import { assemblePrompt, buildSections } from "./prompt/assemble";
import type {
  AssembledPrompt,
  GenerateDeps,
  GenerationInput,
  GenerationResult,
  PromptSection,
} from "./types/generation.types";

async function defaultLoadSections(input: GenerationInput): Promise<PromptSection[]> {
  return buildSections(await loadPromptFiles(), input);
}

const defaultChat: NonNullable<GenerateDeps["chat"]> = (messages) => chatWithFallback(messages);

export async function generatePost(input: GenerationInput, deps: GenerateDeps = {}): Promise<GenerationResult> {
  const loadSections = deps.loadSections ?? defaultLoadSections;
  const assemble = deps.assemble ?? assemblePrompt;
  const chat = deps.chat ?? defaultChat;
  const makeTitle = deps.generateTitle ?? generateTitle;

  const sections = await loadSections(input);
  const prompt: AssembledPrompt = assemble(sections);
  const llm = await chat([
    { role: "system", content: prompt.text },
    { role: "user", content: "Напиши пост." },
  ]);

  // Заголовок — отдельным шагом (TitleSpec); body без дублирующей первой строки.
  const { title, body } = await makeTitle(
    { topic: input.bundle.anchor.profile.topic, pillar: input.pillar, type: input.type, format: input.format ?? null, body: llm.text.trim(), bundle: input.bundle },
    chat,
  );

  return {
    title,
    body,
    type: input.type,
    pillar: input.pillar,
    format: input.format ?? null,
    model: llm.model,
    fallback: llm.fallback,
    promptVersion: PROMPT_VERSION,
    ...(input.trace ? { prompt } : {}),
  };
}

export type {
  AssembledPrompt,
  GenerateDeps,
  GenerationInput,
  GenerationResult,
  Pillar,
  PostType,
  PromptSection,
} from "./types/generation.types";