// Транзакционная запись DepletionRun + ChunkDepletionLedger (без изменения таблицы Chunk)
// и троттлированное мягкое обнуление истёкших cooldown/lease в кэше pending.
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import type { DepletionCostStep, StepCostsMap } from "@/shared/lib/costs";
import type { DepletionStepError } from "@/shared/lib/step-errors";
import {
  EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS,
  PENDING_LEASE_DAYS,
} from "../config/depletion.config";
import type {
  ChunkDepletionPlan,
  DepletionRunStats,
  DepletionTarget,
  DepletionThresholdsSnapshot,
} from "../types/depletion.types";
import { addDays } from "./math";

let lastSweepAt = 0;

export interface SaveDepletionSuccessParams {
  pipelineRunId: string;
  target: DepletionTarget;
  reviewSetId?: string | null;
  durationMs: number;
  costs: StepCostsMap<DepletionCostStep>;
  stepErrors: DepletionStepError[];
  postFacts: string[] | null;
  thresholdsSnapshot: DepletionThresholdsSnapshot;
  statsJson: DepletionRunStats;
  plans: ChunkDepletionPlan[];
  now?: Date;
}

export interface SaveDepletionFailureParams {
  pipelineRunId: string;
  target: DepletionTarget;
  durationMs: number;
  costs: StepCostsMap<DepletionCostStep>;
  stepErrors: DepletionStepError[];
  thresholdsSnapshot: DepletionThresholdsSnapshot;
  statsJson: DepletionRunStats | null;
  now?: Date;
}

// Интерактивная транзакция целиком оборачивается в withDbRetry (per-query ретраи внутри отключены в prisma.ts).
export async function saveDepletionSuccess(params: SaveDepletionSuccessParams): Promise<string> {
  const now = params.now ?? new Date();
  const expiresAt = addDays(now, PENDING_LEASE_DAYS);

  return withDbRetry(
    () =>
      prisma.$transaction(async (tx) => {
        // При повторном перепрогоне старые pending-записи того же (pipelineRunId, target) переводятся в reverted.
        await tx.chunkDepletionLedger.updateMany({
          where: {
            pipelineRunId: params.pipelineRunId,
            target: params.target,
            status: "pending",
          },
          data: {
            status: "reverted",
            resolvedAt: now,
          },
        });

        const run = await tx.depletionRun.create({
          data: {
            pipelineRunId: params.pipelineRunId,
            target: params.target,
            status: "done",
            costs: params.costs as unknown as Prisma.InputJsonValue,
            stepErrors:
              params.stepErrors.length > 0
                ? (params.stepErrors as unknown as Prisma.InputJsonValue)
                : Prisma.DbNull,
            durationMs: params.durationMs,
            postFacts: params.postFacts
              ? (params.postFacts as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
            thresholdsSnapshot: params.thresholdsSnapshot as unknown as Prisma.InputJsonValue,
            statsJson: params.statsJson as unknown as Prisma.InputJsonValue,
            createdAt: now,
          },
          select: { id: true },
        });

        if (params.plans.length > 0) {
          await tx.chunkDepletionLedger.createMany({
            data: params.plans.map((p) => ({
              depletionRunId: run.id,
              chunkId: p.chunkId,
              pipelineRunId: params.pipelineRunId,
              reviewSetId: params.reviewSetId ?? null,
              target: params.target,
              role: p.role,
              plannedDelta: p.plannedDelta,
              plannedBodyBonus: p.plannedBodyBonus,
              plannedFactsUsed:
                p.plannedFactsUsed !== null
                  ? (p.plannedFactsUsed as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
              plannedBundleHit: p.plannedBundleHit,
              plannedCooldownTier: p.plannedCooldownTier,
              plannedCooldownDays: p.plannedCooldownDays,
              plannedCooldownUntil: p.plannedCooldownUntil,
              factMatches:
                p.factMatches !== null
                  ? (p.factMatches as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
              status: "pending",
              expiresAt,
              createdAt: now,
            })),
          });
        }

        return run.id;
      }),
    { label: "depletion.saveSuccess" },
  );
}

// При сбое шагов 2, 3 или 5 пишем только DepletionRun(status="failed"); ChunkDepletionLedger не трогаем.
export async function saveDepletionFailure(params: SaveDepletionFailureParams): Promise<string> {
  const now = params.now ?? new Date();
  const run = await prisma.depletionRun.create({
    data: {
      pipelineRunId: params.pipelineRunId,
      target: params.target,
      status: "failed",
      costs: params.costs as unknown as Prisma.InputJsonValue,
      stepErrors:
        params.stepErrors.length > 0
          ? (params.stepErrors as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
      durationMs: params.durationMs,
      thresholdsSnapshot: params.thresholdsSnapshot as unknown as Prisma.InputJsonValue,
      statsJson: params.statsJson
        ? (params.statsJson as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      createdAt: now,
    },
    select: { id: true },
  });
  return run.id;
}

export async function clearExpiredCooldowns(): Promise<{
  clearedCooldowns: number;
  expiredPending: number;
  clearedChunkCooldowns: number;
}> {
  return withDbRetry(
    async () => {
      const clearedCooldowns = Number(
        await prisma.$executeRaw(
          Prisma.sql`
            UPDATE "ChunkDepletionLedger"
            SET "plannedCooldownUntil" = NULL
            WHERE status IN ('pending', 'reverted')
              AND "plannedCooldownUntil" IS NOT NULL
              AND "plannedCooldownUntil" <= NOW()
          `,
        ),
      );
      const expiredPending = Number(
        await prisma.$executeRaw(
          Prisma.sql`
            UPDATE "ChunkDepletionLedger"
            SET status = 'reverted',
                "resolvedAt" = NOW(),
                "plannedCooldownUntil" = NULL
            WHERE status = 'pending'
              AND "expiresAt" <= NOW()
          `,
        ),
      );
      const clearedChunkCooldowns = Number(
        await prisma.$executeRaw(
          Prisma.sql`
            UPDATE "Chunk"
            SET "cooldownUntil" = NULL
            WHERE "cooldownUntil" IS NOT NULL
              AND "cooldownUntil" <= NOW()
          `,
        ),
      );
      return { clearedCooldowns, expiredPending, clearedChunkCooldowns };
    },
    { label: "depletion.clearExpiredCooldowns" },
  );
}

// Троттлированный вызов (не чаще раза в минуту); ошибки не роняют вызывающий код.
export async function maybeClearExpiredCooldowns(): Promise<void> {
  const now = Date.now();
  if (now - lastSweepAt < EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS) return;
  lastSweepAt = now;
  try {
    await clearExpiredCooldowns();
  } catch (e) {
    console.warn(`[depletion] clear expired cooldowns error: ${(e as Error).message}`);
  }
}
