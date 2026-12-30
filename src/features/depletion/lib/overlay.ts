// Сборщик DepletionOverlay по активным cron-записям ChunkDepletionLedger.
// dev-строки никогда не попадают в target = "cron".
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import type { DepletionOverlay } from "@/shared/types/depletion-overlay";
import type { DepletionTarget } from "../types/depletion.types";
import { round4 } from "./math";
import { maybeClearExpiredCooldowns } from "./persist-depletion";

export interface OverlayLedgerRow {
  chunkId: string;
  role: string;
  status?: string;
  plannedDelta: number;
  plannedCooldownTier: string;
  plannedCooldownUntil: Date | string | null;
}

export interface GetPendingOverlayOptions {
  target?: DepletionTarget;
  excludeReviewSetId?: string | null;
  excludePipelineRunId?: string | null;
  divisor?: number;
}

function parseDate(raw: Date | string | null | undefined): Date | null {
  if (!raw) return null;
  const d = raw instanceof Date ? raw : new Date(raw);
  return Number.isFinite(d.getTime()) ? d : null;
}

// Чистая агрегация строк выписки в DepletionOverlay:
// - pending anchor -> lockedAnchorIds (+ softCooldownAnchorIds при soft, cooldownCoreIds при medium/high)
// - reverted anchor с активным soft-cooldown (после Reject All) -> только softCooldownAnchorIds (пускаем как донора)
// - pending donor -> SUM(plannedDelta) / divisor в donorPenalty (+ cooldownCoreIds при активном cooldown)
// - pending spice -> cooldownSpiceIds при активном cooldown
export function buildDepletionOverlayFromRows(
  rows: readonly OverlayLedgerRow[],
  now: Date = new Date(),
  divisor: number = 3,
): DepletionOverlay {
  const safeDivisor = Number.isFinite(divisor) && divisor > 0 ? divisor : 3;
  const lockedAnchorIds = new Set<string>();
  const softCooldownAnchorIds = new Set<string>();
  const cooldownCoreIds = new Set<string>();
  const cooldownSpiceIds = new Set<string>();
  const donorDeltaSum = new Map<string, number>();

  for (const row of rows) {
    const status = row.status ?? "pending";
    const until = parseDate(row.plannedCooldownUntil);
    const hasActiveCooldown = until !== null && until.getTime() > now.getTime();

    if (status === "reverted") {
      if (row.role === "anchor" && row.plannedCooldownTier === "soft" && hasActiveCooldown) {
        softCooldownAnchorIds.add(row.chunkId);
      }
      continue;
    }

    if (row.role === "anchor") {
      lockedAnchorIds.add(row.chunkId);
      if (hasActiveCooldown) {
        if (row.plannedCooldownTier === "soft") {
          softCooldownAnchorIds.add(row.chunkId);
        } else if (row.plannedCooldownTier === "medium" || row.plannedCooldownTier === "high") {
          cooldownCoreIds.add(row.chunkId);
        }
      }
    } else if (row.role === "donor") {
      if (Number.isFinite(row.plannedDelta) && row.plannedDelta > 0) {
        donorDeltaSum.set(row.chunkId, (donorDeltaSum.get(row.chunkId) ?? 0) + row.plannedDelta);
      }
      if (hasActiveCooldown) {
        cooldownCoreIds.add(row.chunkId);
      }
    } else if (row.role === "spice") {
      if (hasActiveCooldown) {
        cooldownSpiceIds.add(row.chunkId);
      }
    }
  }

  const donorPenalty = new Map<string, number>();
  for (const [chunkId, totalDelta] of donorDeltaSum) {
    donorPenalty.set(chunkId, round4(totalDelta / safeDivisor));
  }

  return {
    lockedAnchorIds,
    softCooldownAnchorIds,
    cooldownCoreIds,
    cooldownSpiceIds,
    donorPenalty,
  };
}

// Один лёгкий SQL-запрос к ChunkDepletionLedger (с IS DISTINCT FROM для безопасной работы с NULL).
export async function getPendingDepletionOverlay(
  opts: GetPendingOverlayOptions = {},
): Promise<DepletionOverlay> {
  const target: DepletionTarget = opts.target ?? "cron";
  const excludeReviewSetId = opts.excludeReviewSetId ?? null;
  const excludePipelineRunId = opts.excludePipelineRunId ?? null;
  const divisor = opts.divisor ?? 3;

  await maybeClearExpiredCooldowns();

  // Условный IS DISTINCT FROM: фильтр применяется только если передан непустой ID
  // (в SQL `NULL IS DISTINCT FROM NULL` = FALSE, что иначе отбросило бы строки с reviewSetId IS NULL).
  const excludeReviewSetSql = excludeReviewSetId
    ? Prisma.sql`AND "reviewSetId" IS DISTINCT FROM ${excludeReviewSetId}`
    : Prisma.empty;
  const excludePipelineRunSql = excludePipelineRunId
    ? Prisma.sql`AND "pipelineRunId" IS DISTINCT FROM ${excludePipelineRunId}`
    : Prisma.empty;

  const rows = await withDbRetry(
    () =>
      prisma.$queryRaw<OverlayLedgerRow[]>(Prisma.sql`
        SELECT
          "chunkId",
          role::text AS role,
          status::text AS status,
          "plannedDelta",
          "plannedCooldownTier"::text AS "plannedCooldownTier",
          "plannedCooldownUntil"
        FROM "ChunkDepletionLedger"
        WHERE target = ${target}::"DepletionTarget"
          ${excludeReviewSetSql}
          ${excludePipelineRunSql}
          AND (
            (status = 'pending' AND "expiresAt" > NOW())
            OR (
              status = 'reverted'
              AND role = 'anchor'
              AND "plannedCooldownTier" = 'soft'
              AND "plannedCooldownUntil" IS NOT NULL
              AND "plannedCooldownUntil" > NOW()
            )
          )
      `),
    { label: "depletion.getPendingOverlay" },
  );

  return buildDepletionOverlayFromRows(rows, new Date(), divisor);
}
