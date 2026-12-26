// Валидация содержимого промптов перед записью в БД и парсеры структурированных промптов.
import { z } from "zod";
import { buildMarkerRules, type MarkerDicts } from "@/scripts/chunking/lib/markers/regex-markers";
import { MARKER_PROMPT_NAMES, REQUIRED_PLACEHOLDERS } from "../config/prompt-files.config";
import type { BasePromptSections, DraftAngle } from "../types/prompt-revision.types";

const PILLAR_ENUM = z.enum(["PROOF", "METHOD", "TRUST", "HUMAN"]);

const draftAngleSchema = z.object({
  id: z.string().trim().min(1),
  pillars: z.array(PILLAR_ENUM).min(1),
  instruction: z.string().trim().min(1),
});

const draftAnglesArraySchema = z
  .array(draftAngleSchema)
  .min(3)
  .refine((items) => new Set(items.map((x) => x.id)).size === items.length, {
    message: "Draft_Angles содержит дублирующиеся id",
  });

function unwrapJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  return match ? match[1].trim() : trimmed;
}

export function parseDraftAngles(raw: string): DraftAngle[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapJsonFence(raw));
  } catch (e) {
    throw new Error(`Draft_Angles: невалидный JSON (${(e as Error).message})`);
  }
  const checked = draftAnglesArraySchema.safeParse(parsed);
  if (!checked.success) {
    throw new Error(`Draft_Angles: ошибка схемы — ${checked.error.issues.map((i) => i.message).join("; ")}`);
  }
  return checked.data;
}

// Разбор объединённых базовых промптов (Body_Base_Prompt / Title_Base_Prompt) на секции ## role и ## output.
export function parseBasePromptSections(raw: string): BasePromptSections {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return { role: "", output: "" };

  const sections: Partial<Record<"role" | "output", string[]>> = {};
  let current: "role" | "output" | null = null;

  for (const line of normalized.split("\n")) {
    const heading = line.trim().match(/^##\s+(role|output)\s*$/i);
    if (heading) {
      current = heading[1].toLowerCase() as "role" | "output";
      sections[current] = [];
      continue;
    }
    if (current) {
      sections[current]!.push(line);
    }
  }

  return {
    role: (sections.role ?? []).join("\n").trim(),
    output: (sections.output ?? []).join("\n").trim(),
  };
}

export function validatePromptContent(name: string, normalizedText: string): void {
  if (!normalizedText) {
    throw new Error(`Промпт ${name} не может быть пустым`);
  }

  const markerKey = MARKER_PROMPT_NAMES[name];
  if (markerKey) {
    const emptyDicts: MarkerDicts = { fear: "", bio: "", emotional: "", anti: "" };
    emptyDicts[markerKey] = normalizedText;
    const rules = buildMarkerRules(emptyDicts);
    if (rules.length === 0) {
      throw new Error(`Словарь маркеров ${name}: парсер marker-dicts не извлёк ни одного правила`);
    }
  }

  if (name === "Draft_Angles") {
    parseDraftAngles(normalizedText);
  }

  if (name === "Body_Base_Prompt" || name === "Title_Base_Prompt") {
    const { role, output } = parseBasePromptSections(normalizedText);
    if (!role || !output) {
      throw new Error(`Промпт ${name}: требуются непустые секции ## role и ## output`);
    }
  }

  const required = REQUIRED_PLACEHOLDERS[name];
  if (required) {
    const missing = required.filter((token) => !normalizedText.includes(token));
    if (missing.length > 0) {
      throw new Error(`Промпт ${name}: отсутствуют обязательные плейсхолдеры ${missing.join(", ")}`);
    }
  }
}
