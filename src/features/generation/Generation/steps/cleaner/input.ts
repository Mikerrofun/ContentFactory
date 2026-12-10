// Загрузка входов cleaner (G2): promptDraft из БД + микропромпт чистильщика.
import { prisma } from "@/db/prisma";
import { CLEANER_PROMPT_FILE } from "../../config/generation.config";

// Теги секции 01 — каноничный рендер `renderSection` (BodyGeneration/prompt/assemble.ts).
const SECTION_01_OPEN = '<section id="01" source="bundle">';
const SECTION_01_CLOSE = "</section>";

// Чистая функция: assembled → тело секции 01 дословно (между `\n` после открывающего тега
// и `\n` перед закрывающим). Нет секции/пустое тело → явная ошибка (не no-op).
// Детерминированно: берётся ПЕРВОЕ закрытие `</section>` после открытия 01; если данные
// бандла сами содержат `</section>`, тело обрежется на нём — это поведение зафиксировано,
// секция 01 собирается кодом из чанков и такие теги в данные не кладутся.
export function extractBundleSectionBody(assembled: string): string {
  const openIdx = assembled.indexOf(SECTION_01_OPEN);
  if (openIdx < 0) throw new Error("cleaner: секция 01 не найдена в promptDraft");
  const bodyStart = openIdx + SECTION_01_OPEN.length;
  const closeIdx = assembled.indexOf(SECTION_01_CLOSE, bodyStart);
  if (closeIdx < 0) throw new Error("cleaner: секция 01 не закрыта в promptDraft");

  let body = assembled.slice(bodyStart, closeIdx);
  if (body.startsWith("\n")) body = body.slice(1);
  if (body.endsWith("\n")) body = body.slice(0, -1);
  if (!body.trim()) throw new Error("cleaner: тело секции 01 пустое в promptDraft");
  return body;
}

// Обратная операция: очищенное тело 01 вставляется в исходный promptDraft на место старой 01.
// Вне секции 01 текст остаётся байт-в-байт.
export function spliceBundleSectionBody(assembled: string, newBody: string): string {
  const openIdx = assembled.indexOf(SECTION_01_OPEN);
  if (openIdx < 0) throw new Error("cleaner: секция 01 не найдена в promptDraft при пересборке");
  const bodyStart = openIdx + SECTION_01_OPEN.length;
  const closeIdx = assembled.indexOf(SECTION_01_CLOSE, bodyStart);
  if (closeIdx < 0) throw new Error("cleaner: секция 01 не закрыта в promptDraft при пересборке");
  return `${assembled.slice(0, bodyStart)}\n${newBody}\n${assembled.slice(closeIdx)}`;
}

export async function loadPromptDraft(generatedPostId: string): Promise<string> {
  const row = await prisma.generatedPost.findUnique({
    where: { id: generatedPostId },
    select: { promptDraft: true },
  });
  if (!row?.promptDraft) throw new Error(`GeneratedPost ${generatedPostId} не содержит promptDraft`);
  return row.promptDraft;
}

export async function loadCleanerPrompt(): Promise<{ text: string; version: string }> {
  const row = await prisma.promptGenerationsFiles.findUnique({
    where: { name: CLEANER_PROMPT_FILE },
    select: { text: true, fileVersion: true },
  });
  if (!row) throw new Error(`Промпт-файл ${CLEANER_PROMPT_FILE} не найден в БД`);
  return { text: row.text, version: row.fileVersion };
}