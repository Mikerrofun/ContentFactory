// Загрузка только активных статических секций BodyGeneration из БД (PromptGenerationsFiles).
// Возвращает Map<name, text>.
import { getGenerationFilesByNames } from "@/shared/lib/prompt-cache";
import { SECTION_SOURCES } from "../config/generation.config";

export async function loadPromptFiles(names?: string[]): Promise<Map<string, string>> {
  const targetNames = names ?? [...new Set(Object.values(SECTION_SOURCES).flat())];
  if (targetNames.length === 0) return new Map();
  const rows = await getGenerationFilesByNames(targetNames);
  return new Map(rows.map((r) => [r.name, r.text]));
}