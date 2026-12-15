// Loader специфичного промта structure: только ValidationFiles.text -> system.
// Локальный .md нужен лишь сиду; рантайм файл не читает, фолбэка в коде нет.
// Общий base-промт субагентов прибавляет раннер (см. steps/checkers/run-checker.ts).
import { STRUCTURE_PROMPT_FILE } from "../../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";

export async function loadStructurePrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(STRUCTURE_PROMPT_FILE);
}
