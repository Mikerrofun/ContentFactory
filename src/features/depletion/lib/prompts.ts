// На этой итерации промпты Depletion читаются напрямую с диска без обращения к ValidationFiles в БД.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DEPLETION_PROMPT_PATHS } from "../config/depletion.config";

async function readPromptFile(relativePath: string): Promise<string> {
  const fullPath = resolve(process.cwd(), relativePath);
  const content = await readFile(fullPath, "utf8");
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error(`Файл промпта Depletion пуст: ${relativePath}`);
  }
  return trimmed;
}

export function loadPostFactsPrompt(): Promise<string> {
  return readPromptFile(DEPLETION_PROMPT_PATHS.postFacts);
}

export function loadFactCheckerPrompt(): Promise<string> {
  return readPromptFile(DEPLETION_PROMPT_PATHS.factChecker);
}
