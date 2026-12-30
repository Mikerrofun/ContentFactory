// Чтение промптов Depletion из ValidationFiles (БД) через run-scoped кэш AsyncLocalStorage.
// Без тихого fallback на диск: отсутствие или пустота записи в БД — явная ошибка.
import { getValidationFilesMap } from "@/shared/lib/prompt-cache";
import { DEPLETION_PROMPT_NAMES } from "../config/depletion.config";

async function readValidationPrompt(name: string): Promise<string> {
  const map = await getValidationFilesMap();
  const row = map.get(name);
  const trimmed = row?.text?.trim() ?? "";
  if (!trimmed) {
    throw new Error(`Промпт Depletion "${name}" отсутствует или пуст в таблице ValidationFiles`);
  }
  return trimmed;
}

export function loadPostFactsPrompt(): Promise<string> {
  return readValidationPrompt(DEPLETION_PROMPT_NAMES.postFacts);
}

export function loadFactCheckerPrompt(): Promise<string> {
  return readValidationPrompt(DEPLETION_PROMPT_NAMES.factChecker);
}
