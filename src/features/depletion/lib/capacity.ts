// Проверка недельного запаса доступных якорей (4 разных пиллара + 3 повтора = 7 постов).
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { DEPLETION_TAU } from "@/features/retrieval/config/retrieval.config";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { asStringArray } from "@/shared/lib/parse";
import type { DepletionOverlay } from "@/shared/types/depletion-overlay";

export const WEEKLY_PILLARS = ["PROOF", "METHOD", "TRUST", "HUMAN"] as const;
export type WeeklyPillar = (typeof WEEKLY_PILLARS)[number];
export const WEEKLY_REPEATS_NEEDED = 3;
export const WEEKLY_REQUIRED_POSTS = WEEKLY_PILLARS.length + WEEKLY_REPEATS_NEEDED;

export interface WeeklyAnchorCapacity {
  ok: boolean;
  requiredPosts: number;
  totalUniqueAvailable: number;
  byPillar: Record<WeeklyPillar, number>;
  missingPillars: WeeklyPillar[];
  repeatsAvailable: number;
  repeatsNeeded: number;
}

// Чистая оценка недельного запаса: в каждом из 4 пилларов нужен >= 1 якорь,
// суммарный остаток поверх 1 на пиллар >= WEEKLY_REPEATS_NEEDED (3) и уникальных якорей >= 7.
export function evaluateWeeklyAnchorCapacity(
  byPillar: Readonly<Record<WeeklyPillar, number>>,
  totalUniqueAvailable?: number,
): WeeklyAnchorCapacity {
  const normalized: Record<WeeklyPillar, number> = {
    PROOF: Math.max(0, Math.floor(byPillar.PROOF ?? 0)),
    METHOD: Math.max(0, Math.floor(byPillar.METHOD ?? 0)),
    TRUST: Math.max(0, Math.floor(byPillar.TRUST ?? 0)),
    HUMAN: Math.max(0, Math.floor(byPillar.HUMAN ?? 0)),
  };

  const missingPillars: WeeklyPillar[] = [];
  let repeatsAvailable = 0;
  let sumByPillar = 0;

  for (const pillar of WEEKLY_PILLARS) {
    const count = normalized[pillar];
    sumByPillar += count;
    if (count < 1) {
      missingPillars.push(pillar);
    } else {
      repeatsAvailable += count - 1;
    }
  }

  const uniqueTotal =
    typeof totalUniqueAvailable === "number" && Number.isFinite(totalUniqueAvailable)
      ? Math.max(0, Math.floor(totalUniqueAvailable))
      : sumByPillar;

  const ok =
    missingPillars.length === 0 &&
    repeatsAvailable >= WEEKLY_REPEATS_NEEDED &&
    uniqueTotal >= WEEKLY_REQUIRED_POSTS;

  return {
    ok,
    requiredPosts: WEEKLY_REQUIRED_POSTS,
    totalUniqueAvailable: uniqueTotal,
    byPillar: normalized,
    missingPillars,
    repeatsAvailable,
    repeatsNeeded: WEEKLY_REPEATS_NEEDED,
  };
}

interface CapacityChunkRow {
  id: string;
  pillar: unknown;
  depletion: number;
}

export async function checkWeeklyAnchorCapacity(
  overlay?: DepletionOverlay,
): Promise<WeeklyAnchorCapacity> {
  const excludeIds = overlay
    ? [
        ...new Set([
          ...overlay.lockedAnchorIds,
          ...overlay.softCooldownAnchorIds,
          ...overlay.cooldownCoreIds,
        ]),
      ]
    : [];
  const excludeSql =
    excludeIds.length > 0 ? Prisma.sql`AND id != ALL(${excludeIds}::text[])` : Prisma.empty;

  const rows = await withDbRetry(
    () =>
      prisma.$queryRaw<CapacityChunkRow[]>(Prisma.sql`
        SELECT id, pillar, depletion
        FROM "Chunk"
        WHERE type IN ('case', 'knowledge')
          AND depletion <= ${DEPLETION_TAU}
          AND ("cooldownUntil" IS NULL OR "cooldownUntil" <= NOW())
          ${excludeSql}
      `),
    { label: "depletion.checkWeeklyAnchorCapacity" },
  );

  const byPillar: Record<WeeklyPillar, number> = {
    PROOF: 0,
    METHOD: 0,
    TRUST: 0,
    HUMAN: 0,
  };
  let totalUniqueAvailable = 0;
  const pillarSet = new Set<string>(WEEKLY_PILLARS);

  for (const row of rows) {
    const penalty = overlay?.donorPenalty.get(row.id) ?? 0;
    const effectiveDepletion = Math.min(1, row.depletion + penalty);
    if (effectiveDepletion > DEPLETION_TAU) continue;

    const pillars = asStringArray(row.pillar)
      .map((p) => p.toUpperCase())
      .filter((p): p is WeeklyPillar => pillarSet.has(p));
    if (pillars.length === 0) continue;

    totalUniqueAvailable += 1;
    for (const p of new Set(pillars)) {
      byPillar[p] += 1;
    }
  }

  return evaluateWeeklyAnchorCapacity(byPillar, totalUniqueAvailable);
}
