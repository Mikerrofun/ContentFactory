// Загрузка системного промпта этапа Punctuation из БД (PromptGenerationsFiles — единственный источник истины).
import { getGenerationFile } from "@/shared/lib/prompt-cache";

export const PUNCTUATION_PROMPT_FILE = "Punctuation_Prompt";

export async function loadPunctuationPrompt(): Promise<{ text: string; version: string }> {
  const row = await getGenerationFile(PUNCTUATION_PROMPT_FILE);
  if (!row) {
    throw new Error(`Промпт ${PUNCTUATION_PROMPT_FILE} не найден в БД (PromptGenerationsFiles)`);
  }
  return { text: row.text.trim(), version: row.fileVersion };
}
