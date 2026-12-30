// Выбор якоря по пиллару: взвешенно-случайно по (1−effectiveDepletion)^α из ядра (case/knowledge),
// у которых pillar (Json-массив) содержит заданный пиллар. Свежий → выше шанс.
import { DEPLETION_TAU, FRESH_ALPHA } from "@/features/retrieval/config/retrieval.config";
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { DepletionOverlay } from "@/shared/types/depletion-overlay";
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
export async function pickAnchorByPillar(
  pillar: Pillar,
  alpha: number = FRESH_ALPHA,
  depletionOverlay?: DepletionOverlay,
): Promise<string> {
  const excludeIds = depletionOverlay
    ? [
        ...new Set([
          ...depletionOverlay.lockedAnchorIds,
          ...depletionOverlay.softCooldownAnchorIds,
          ...depletionOverlay.cooldownCoreIds,
        ]),
      ]
    : [];
  const excludeSql =
    excludeIds.length > 0 ? Prisma.sql`AND id != ALL(${excludeIds}::text[])` : Prisma.empty;

  const rows = await prisma.$queryRaw<AnchorRow[]>(Prisma.sql`
    SELECT id, depletion FROM "Chunk"
    WHERE type IN ('case', 'knowledge')
      AND pillar @> ${JSON.stringify([pillar])}::jsonb
      AND depletion <= ${DEPLETION_TAU}
      AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
      ${excludeSql}
  `);

  const eligible = rows
    .map((r) => ({
      id: r.id,
      effectiveDepletion: Math.min(1, r.depletion + (depletionOverlay?.donorPenalty.get(r.id) ?? 0)),
    }))
    .filter((r) => r.effectiveDepletion <= DEPLETION_TAU);

  if (eligible.length === 0) throw new NoAvailableAnchorError(pillar);

  const weights = eligible.map((r) => Math.pow(1 - r.effectiveDepletion, alpha));
  const total = weights.reduce((a, b) => a + b, 0);

  let r = Math.random() * total;
  for (let i = 0; i < eligible.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return eligible[i].id;
  }
  return eligible[eligible.length - 1].id;
}
