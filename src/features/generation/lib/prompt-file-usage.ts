// Сбор использованных промпт-файлов тела (имя + версия) для события assembled (G1).
// Файлы заголовка (title-skill, title-examples) сюда не входят — они отображаются на шаге title.
import { prisma } from "@/db/prisma";
import { SECTION_SOURCES } from "../BodyGeneration/config/generation.config";
import type { PromptFileRef } from "../BodyGeneration/types/generation.types";

export function configuredPromptFileNames(): string[] {
  return [...new Set(Object.values(SECTION_SOURCES).flat())];
}

export async function loadUsedPromptFiles(names: string[]): Promise<PromptFileRef[]> {
  if (names.length === 0) return [];
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: names } },
    select: { name: true, fileVersion: true },
  });
  return rows.map((r) => ({ name: r.name, version: r.fileVersion }));
}

export async function collectUsedPromptFiles(): Promise<PromptFileRef[]> {
  return loadUsedPromptFiles(configuredPromptFileNames());
}