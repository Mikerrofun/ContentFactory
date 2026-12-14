// Loader промпта аналитика: только ValidationFiles.text -> system, fileVersion -> promptVersion.
// Локальный .md нужен лишь сиду; рантайм файл не читает, фолбэка в коде нет.
import { ANALYST_PROMPT_FILE } from "../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";

export async function loadAnalystPrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(ANALYST_PROMPT_FILE);
}
