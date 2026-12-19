// Загрузчики данных для этапа перегенерации из БД и словарей маркеров.
import { readFileSync } from "node:fs";
import { prisma } from "@/db/prisma";
import { loadGuardrails } from "@/features/validation/Validation/steps/checkers/compliance/input";
import { BODY_MARKER_RE } from "@/scripts/chunking/best/config";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import { REGENERATION_PROMPT_FILE, REGENERATOR_BEST_EXAMPLE_IDS } from "../config/regeneration.config";
import type { BestExample } from "../types/regeneration.types";

export { loadGuardrails };

export async function loadRegenerationPrompt(): Promise<{ text: string; version: string }> {
  const row = await prisma.promptGenerationsFiles.findUnique({
    where: { name: REGENERATION_PROMPT_FILE },
    select: { text: true, fileVersion: true },
  });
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
  const dicts = {
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  };
  return buildMarkerRules(dicts);
}
