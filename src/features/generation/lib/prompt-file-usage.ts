// Сбор использованных промпт-файлов (имя + версия) для записи в PromptFileUsage.
// Только ссылки и версии — без текста. Файл считается использованным, если он
// сконфигурирован (SECTION_SOURCES / TITLE_SECTION_SOURCES) и присутствует в БД.
import { prisma } from "@/db/prisma";
import { SECTION_SOURCES } from "../BodyGeneration/config/generation.config";
import { TITLE_FILE_NAMES } from "../title/config/title.config";
import type { PromptFileRef } from "../BodyGeneration/types/generation.types";

// Имена всех промпт-файлов, которые потенциально используются (body + title).
export function configuredPromptFileNames(): string[] {
  const body = Object.values(SECTION_SOURCES).flat();
  return [...new Set([...body, ...TITLE_FILE_NAMES])];
}

// Для заданных имён возвращает {name, version} тех, что реально есть в БД.
export async function loadUsedPromptFiles(names: string[]): Promise<PromptFileRef[]> {
  if (names.length === 0) return [];
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: names } },
    select: { name: true, fileVersion: true },
  });
  return rows.map((r) => ({ name: r.name, version: r.fileVersion }));
}

// Все использованные файлы прогона (body + title), что есть в БД.
export async function collectUsedPromptFiles(): Promise<PromptFileRef[]> {
  return loadUsedPromptFiles(configuredPromptFileNames());
}