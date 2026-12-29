// Выбор якоря по пиллару: взвешенно-случайно по (1−depletion)^α из ядра (case/knowledge),
// у которых pillar (Json-массив) содержит заданный пиллар. Свежий → выше шанс.
import { DEPLETION_TAU, FRESH_ALPHA } from "@/features/retrieval/config/retrieval.config";
import { prisma } from "@/db/prisma";
import type { Pillar } from "../types/generation.types";

export class NoAvailableAnchorError extends Error {
  readonly pillar: Pillar;
  constructor(pillar: Pillar) {
    super(`Нет доступных свежих чанков ядра (case/knowledge) с pillar=${pillar}`);
    this.name = "NoAvailableAnchorError";
    this.pillar = pillar;
  }
}

interface AnchorRow {
  id: string;
  depletion: number;
}

// Якорь из свежих чанков ядра (case/knowledge) без активного cooldown с заданным pillar (Json-массив).
// pillar хранится как ["PROOF"] и т.п. → фильтр через jsonb-контейнимент.
export async function pickAnchorByPillar(pillar: Pillar, alpha: number = FRESH_ALPHA): Promise<string> {
  const rows = await prisma.$queryRaw<AnchorRow[]>`
    SELECT id, depletion FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND pillar @> ${JSON.stringify([pillar])}::jsonb
      AND depletion <= ${DEPLETION_TAU}
      AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
  `;
  if (rows.length === 0) throw new NoAvailableAnchorError(pillar);

  const weights = rows.map((r) => Math.pow(1 - r.depletion, alpha));
  const total = weights.reduce((a, b) => a + b, 0);

  let r = Math.random() * total;
  for (let i = 0; i < rows.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return rows[i].id;
  }
  return rows[rows.length - 1].id;
}