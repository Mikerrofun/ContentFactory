// Загрузка промпт-файлов title-шага из БД (PromptGenerationsFiles) → Map<name, text>.
import { getGenerationFilesByNames } from "@/shared/lib/prompt-cache";
import { TITLE_FILE_NAMES } from "../config/title.config";
import type { PromptFileRef } from "../../BodyGeneration/types/generation.types";

export async function loadTitleFiles(): Promise<Map<string, string>> {
  const rows = await getGenerationFilesByNames(TITLE_FILE_NAMES);
  return new Map(rows.map((r) => [r.name, r.text]));
}

// Ссылки на title-файлы (имя + версия), что реально есть в БД — для вывода.
export async function loadTitleFileRefs(): Promise<PromptFileRef[]> {
  const rows = await getGenerationFilesByNames(TITLE_FILE_NAMES);
  return rows.map((r) => ({ name: r.name, version: r.fileVersion }));
}