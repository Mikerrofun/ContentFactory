// Загрузка только активных статических секций BodyGeneration из БД (PromptGenerationsFiles).
// Возвращает Map<name, text>.
import { prisma } from "@/db/prisma";
import { SECTION_SOURCES } from "../config/generation.config";

export async function loadPromptFiles(names?: string[]): Promise<Map<string, string>> {
  const targetNames = names ?? [...new Set(Object.values(SECTION_SOURCES).flat())];
  if (targetNames.length === 0) return new Map();
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: targetNames } },
    select: { name: true, text: true },
  });
  return new Map(rows.map((r) => [r.name, r.text]));
}