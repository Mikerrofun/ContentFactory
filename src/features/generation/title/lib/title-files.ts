// Загрузка промпт-файлов title-шага из БД (PromptGenerationsFiles) → Map<name, text>.
import { prisma } from "@/db/prisma";
import { TITLE_FILE_NAMES } from "../config/title.config";
import type { PromptFileRef } from "../../BodyGeneration/types/generation.types";

export async function loadTitleFiles(): Promise<Map<string, string>> {
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: TITLE_FILE_NAMES } },
    select: { name: true, text: true },
  });
  return new Map(rows.map((r) => [r.name, r.text]));
}

// Ссылки на title-файлы (имя + версия), что реально есть в БД — для вывода.
export async function loadTitleFileRefs(): Promise<PromptFileRef[]> {
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: TITLE_FILE_NAMES } },
    select: { name: true, fileVersion: true },
  });
  return rows.map((r) => ({ name: r.name, version: r.fileVersion }));
}