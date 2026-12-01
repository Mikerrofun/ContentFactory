// Шаг 0. Профиль якоря — «запрос» для обоих трактов. Вектор якоря читаем из БД (не считаем).
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, BestMarkers, CoreType } from "../../types/retrieval.types";

interface ProfileRow {
  id: string;
  type: string;
  text: string;
  topic: string | null;
  pillar: unknown;
  sScheme: string | null;
  closingType: string | null;
  format: string | null;
  fearClosed: unknown;
  markers: unknown;
  emotion: string | null;
  depletion: number;
  embedding: string | null;
  factEmbeddings: unknown;
}

function asNumberArray(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((v): v is number => typeof v === "number") : [];
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function asMarkers(value: unknown): BestMarkers | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  const arr = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  return { fear: arr("fear"), bio: arr("bio"), emotional: arr("emotional"), anti: arr("anti") };
}

function parseVector(text: string | null): number[] | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

// factEmbeddings — Json (массив векторов) или строка. Приводим к number[][] | null.
function parseFactEmbeddings(value: unknown): number[][] | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw)) return null;
  const out: number[][] = [];
  for (const v of raw) {
    if (Array.isArray(v)) out.push(v.filter((x): x is number => typeof x === "number"));
  }
  return out.length > 0 ? out : null;
}

export async function buildProfile(anchorId: string): Promise<AnchorProfile> {
  const rows = await prisma.$queryRaw<ProfileRow[]>`
    SELECT id, type, text, topic, pillar, "sScheme", "closingType", format,
           "fearClosed", markers, emotion, depletion,
           "chunkEmbedding"::text AS embedding,
           "factEmbeddings"::text AS "factEmbeddings"
    FROM "Chunk"
    WHERE id = ${anchorId}
  `;
  const row = rows[0];
  if (!row) throw new Error(`Якорь ${anchorId} не найден в БД`);
  if (row.type !== "case" && row.type !== "knowledge") {
    throw new Error(`Якорь ${anchorId} не ядро (type=${row.type}); якорь — только case/knowledge`);
  }

  return {
    id: row.id,
    type: row.type as CoreType,
    text: row.text,
    topic: row.topic,
    pillars: asStringArray(row.pillar),
    sScheme: row.sScheme,
    closingType: row.closingType,
    format: row.format,
    fearClosed: asNumberArray(row.fearClosed),
    markers: asMarkers(row.markers),
    emotion: row.emotion,
    depletion: row.depletion,
    embedding: parseVector(row.embedding),
    factEmbeddings: parseFactEmbeddings(row.factEmbeddings),
  };
}