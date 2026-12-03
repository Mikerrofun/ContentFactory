// Загрузка статических секций промпта из БД (PromptGenerationsFiles).
// Возвращает Map<name, text>.
import { prisma } from "@/db/prisma";

export async function loadPromptFiles(): Promise<Map<string, string>> {
  const rows = await prisma.promptGenerationsFiles.findMany({
    select: { name: true, text: true },
  });
  return new Map(rows.map((r) => [r.name, r.text]));
}