// Загрузка словарей маркеров из БД (PromptGenerationsFiles — единственный источник истины).
// Используется в рантайме (regeneration) и в офлайн-скриптах чанкинга/валидации.
import { prisma } from "../../db/prisma";

export const MARKER_DB_NAMES = {
  fear: "fear_markers",
  bio: "biomarkers",
  emotional: "emotional_markers",
  anti: "anti_markers",
} as const;

export type MarkerDictKey = keyof typeof MARKER_DB_NAMES;
export type LoadedMarkerDicts = Record<MarkerDictKey, string>;

export async function loadPromptFileTextFromDb(name: string): Promise<string> {
  const row = await prisma.promptGenerationsFiles.findUnique({
    where: { name },
    select: { text: true },
  });
  if (!row) {
    throw new Error(`Промпт-файл ${name} не найден в БД (PromptGenerationsFiles)`);
  }
  return row.text;
}

export async function loadMarkerDictsFromDb(): Promise<LoadedMarkerDicts> {
  const names = Object.values(MARKER_DB_NAMES);
  const rows = await prisma.promptGenerationsFiles.findMany({
    where: { name: { in: names } },
    select: { name: true, text: true },
  });
  const byName = new Map(rows.map((r) => [r.name, r.text]));
  const missing = names.filter((n) => !byName.has(n));
  if (missing.length > 0) {
    throw new Error(`В БД (PromptGenerationsFiles) отсутствуют словари маркеров: ${missing.join(", ")}`);
  }
  return {
    fear: byName.get(MARKER_DB_NAMES.fear)!,
    bio: byName.get(MARKER_DB_NAMES.bio)!,
    emotional: byName.get(MARKER_DB_NAMES.emotional)!,
    anti: byName.get(MARKER_DB_NAMES.anti)!,
  };
}
