// Выбор якоря по пиллару: взвешенно-случайно по (1−depletion)^α из ядра (case/knowledge),
// у которых pillar (Json-массив) содержит заданный пиллар. Свежий → выше шанс.
import { FRESH_ALPHA } from "@/features/retrieval/config/retrieval.config";
import { prisma } from "@/db/prisma";
import type { Pillar } from "../types/generation.types";

interface AnchorRow {
  id: string;
  depletion: number;
}

// Якорь из чанков ядра (case/knowledge) с заданным pillar (Json-массив).
// pillar хранится как ["PROOF"] и т.п. → фильтр через jsonb-контейнимент.
export async function pickAnchorByPillar(pillar: Pillar, alpha: number = FRESH_ALPHA): Promise<string> {
  const rows = await prisma.$queryRaw<AnchorRow[]>`
    SELECT id, depletion FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND pillar @> ${JSON.stringify([pillar])}::jsonb
  `;
  if (rows.length === 0) throw new Error(`Нет чанков ядра (case/knowledge) с pillar=${pillar}`);

  const weights = rows.map((r) => Math.pow(1 - r.depletion, alpha));
  const total = weights.reduce((a, b) => a + b, 0);

  // total=0 (всё исчерпано) → равномерно случайно.
  if (total <= 0) return rows[Math.floor(Math.random() * rows.length)].id;

  let r = Math.random() * total;
  for (let i = 0; i < rows.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return rows[i].id;
  }
  return rows[rows.length - 1].id;
}