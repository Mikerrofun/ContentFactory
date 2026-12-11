// Шаг 0. Профиль якоря — «запрос» для обоих трактов. Вектор якоря читаем из БД (не считаем).
import { prisma } from "../../lib/prisma";
import { asMarkers } from "../../lib/markers";
import { asStringArray, numArray, parseFactEmbeddings, parseVector } from "@/shared/lib/parse";
import type { AnchorProfile, CoreType } from "../../types/retrieval.types";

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
    fearClosed: numArray(row.fearClosed) ?? [],
    markers: asMarkers(row.markers),
    emotion: row.emotion,
    depletion: row.depletion,
    embedding: parseVector(row.embedding),
    factEmbeddings: parseFactEmbeddings(row.factEmbeddings),
  };
}