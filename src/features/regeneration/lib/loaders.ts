// Загрузчики данных для этапа перегенерации из БД (единственный источник истины).
import { prisma } from "@/db/prisma";
import { loadMarkerDictsFromDb } from "@/shared/lib/marker-dicts";
import { getCachedMarkerRules, getGenerationFile } from "@/shared/lib/prompt-cache";
import { loadGuardrails } from "@/features/validation/Validation/steps/checkers/compliance/input";
import { BODY_MARKER_RE } from "@/scripts/chunking/best/config";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { normalizeWinnerProblemsSummary } from "@/features/generation/Generation/steps/judge/winner-summary";
import { REGENERATION_PROMPT_FILE, REGENERATOR_BEST_EXAMPLE_IDS } from "../config/regeneration.config";
import type { BestExample, WinnerProblemsSummary } from "../types/regeneration.types";

export { loadGuardrails };

export async function loadRegenerationPrompt(): Promise<{ text: string; version: string }> {
  const row = await getGenerationFile(REGENERATION_PROMPT_FILE);
  if (!row) {
    throw new Error(`Промпт ${REGENERATION_PROMPT_FILE} не найден в БД (PromptGenerationsFiles)`);
  }
  return { text: row.text, version: row.fileVersion };
}

function stripBestHeader(chunkText: string): string {
  const lines = chunkText.split("\n");
  const idx = lines.findIndex((l) => BODY_MARKER_RE.test(l.trim()));
  if (idx === -1) return chunkText.trim();
  return lines.slice(idx + 1).join("\n").trim();
}

function pickPillarLabel(raw: unknown): string | null {
  if (Array.isArray(raw)) {
    const first = raw.find((v): v is string => typeof v === "string" && v.trim().length > 0);
    return first ?? null;
  }
  return typeof raw === "string" && raw.trim().length > 0 ? raw : null;
}

// Загрузка 3 эталонных постов BEST из БД в фиксированном порядке конфига.
export async function loadBestExamples(
  ids: readonly string[] = REGENERATOR_BEST_EXAMPLE_IDS,
): Promise<BestExample[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.chunk.findMany({
    where: { type: "best", id: { in: [...ids] } },
    select: { id: true, text: true, pillar: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const result: BestExample[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      missing.push(id);
      continue;
    }
    const text = stripBestHeader(row.text);
    if (!text) {
      missing.push(id);
      continue;
    }
    result.push({ id: row.id, text, pillar: pickPillarLabel(row.pillar) });
  }
  if (missing.length > 0) {
    console.warn(`[regeneration] не найдены или пусты BEST-эталоны: ${missing.join(", ")}`);
  }
  return result;
}

export async function loadRegenerationMarkerRules(): Promise<MarkerRule[]> {
  return getCachedMarkerRules(async () => {
    const dicts = await loadMarkerDictsFromDb();
    return buildMarkerRules(dicts);
  });
}

export async function loadWinnerProblemsSummary(
  generatedPostId: string,
): Promise<WinnerProblemsSummary | null> {
  const row = await prisma.draftJudge.findUnique({
    where: { generatedPostId },
    select: { WinnerProblemsSummury: true },
  });
  const normalized = normalizeWinnerProblemsSummary(row?.WinnerProblemsSummury);
  if (!normalized) return null;
  if (normalized.specific.length === 0 && normalized.general_notes.length === 0) return null;
  return normalized;
}
