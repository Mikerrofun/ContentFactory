// Загрузка входов cleaner (G2): promptDraft из БД + микропромпт чистильщика.
import { prisma } from "@/db/prisma";
import { extractSectionBody, spliceSectionBody, splitAnchorFromBundle } from "@/shared/lib/prompt-sections";
import { CLEANER_PROMPT_FILE } from "../../config/generation.config";
import type { SplitBundleBody } from "./types";

const BUNDLE_SECTION_ID = "01";

export function extractBundleSectionBody(assembled: string): string {
  return extractSectionBody(assembled, BUNDLE_SECTION_ID);
}

export function splitBundleBody(bundleBody: string): SplitBundleBody {
  return splitAnchorFromBundle(bundleBody);
}

export function spliceBundleSectionBody(assembled: string, newBody: string): string {
  return spliceSectionBody(assembled, BUNDLE_SECTION_ID, newBody);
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