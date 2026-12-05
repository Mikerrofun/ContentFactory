// Генерация тела: loadSections → assemble → chat. Заголовок — отдельный шаг (../title).
import { PROMPT_VERSION } from "./config/models.config";
import { chatWithFallback } from "./lib/llm";
import { loadPromptFiles } from "./lib/prompt-files";
import { assemblePrompt, buildSections } from "./prompt/assemble";
import type { AssembledPrompt, BodyResult, GenerateBodyDeps, GenerationInput } from "./types/generation.types";

const defaultChat: NonNullable<GenerateBodyDeps["chat"]> = (messages) => chatWithFallback(messages);

export async function generateBody(input: GenerationInput, deps: GenerateBodyDeps = {}): Promise<BodyResult> {
  const loadSections = deps.loadSections ?? (async (i) => buildSections(await loadPromptFiles(), i));
  const assemble = deps.assemble ?? assemblePrompt;
  const chat = deps.chat ?? defaultChat;

  const prompt: AssembledPrompt = assemble(await loadSections(input));
  const llm = await chat([
    { role: "system", content: prompt.text },
    { role: "user", content: "Напиши пост." },
  ]);

  return { body: llm.text.trim(), model: llm.model, fallback: llm.fallback, prompt, promptVersion: PROMPT_VERSION };
}

export type { AssembledPrompt, BodyResult, GenerateBodyDeps, GenerationInput, GenerationResult, Pillar, PostType, PromptSection } from "./types/generation.types";