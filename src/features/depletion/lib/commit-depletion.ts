// Фаза 2 контура Depletion: применение (commit), отмена (revert), полный пересчёт (recompute)
// и сверка инварианта «баланс Chunk vs выписка ChunkDepletionLedger» (reconcile).
// Все мутации таблицы Chunk выполняются строго по committed-строкам с target = 'cron'.
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { strArray } from "@/shared/lib/parse";
import { COOLDOWN_TIER_DAYS, SPICE_COOLDOWN_DAYS } from "../config/depletion.config";
import {
  addDays,
  computeChunkDepletionBalance,
  mergeFactLevels,
  parseFactLevels,
  round4,
} from "./math";

type TxClient = Pick<typeof prisma, "$queryRaw">;

interface CommittedRowForBalance {
  chunkId: string;
  role: string;
  plannedFactsUsed: unknown;
  plannedBundleHit: boolean;
  plannedBodyBonus: number;
  plannedCooldownDays: number | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

interface ChunkMetaRow {
  id: string;
  type: string;
  facts: unknown;
  factsUsed: unknown;
  depletion: number;
  bundleHits: number;
  useCount: number;
  lastUsedAt: Date | null;
  cooldownUntil: Date | null;
}

export interface CommitDepletionResult {
  winnerRunId: string;
  postId: string | null;
  committedCount: number;
  coreUpdated: number;
  spiceUpdated: number;
}

export interface RevertDepletionResult {
  revertedCount: number;
  softCooledAnchorIds: string[];
}

export interface RecomputeChunkSummary {
  chunkId: string;
  type: string;
  depletion: number;
  bundleHits: number;
  useCount: number;
  cooldownUntil: Date | null;
}

export interface RecomputeDepletionResult {
  revertedCount: number;
  recomputedCount: number;
  updatedChunks: RecomputeChunkSummary[];
}

export interface ReconcileMismatch {
  chunkId: string;
  type: string;
  diffs: string[];
  actual: {
    depletion: number;
    bundleHits: number;
    useCount: number;
    factsUsed: number[];
  };
  expected: {
    depletion: number;
    bundleHits: number;
    useCount: number;
    factsUsed: number[];
  };
}

export interface ReconcileDepletionResult {
  checkedCount: number;
  mismatches: ReconcileMismatch[];
  fixedCount: number;
}

function asPlannedFactsRecord(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, number>;
}

function computeCoreExpectedState(
  factsCount: number,
  committedRows: readonly CommittedRowForBalance[],
  now: Date,
): {
  factsUsedLevels: number[];
  hasAnyFactUsed: boolean;
  bundleHits: number;
  useCount: number;
  depletion: number;
  lastUsedAt: Date | null;
  recomputedCooldownUntil: Date | null;
} {
  let factsUsedLevels = parseFactLevels(null, factsCount);
  let anchorHits = 0;
  let donorHits = 0;
  let bodyBonusTotal = 0;
  let lastUsedAt: Date | null = null;
  let recomputedCooldownUntil: Date | null = null;

  for (const row of committedRows) {
    factsUsedLevels = mergeFactLevels(factsUsedLevels, asPlannedFactsRecord(row.plannedFactsUsed), factsCount);
    if (row.plannedBundleHit) {
      if (row.role === "anchor") anchorHits += 1;
      else if (row.role === "donor") donorHits += 1;
    }
    if (Number.isFinite(row.plannedBodyBonus) && row.plannedBodyBonus > 0) {
      bodyBonusTotal += row.plannedBodyBonus;
    }
    const ts = row.resolvedAt ?? row.createdAt;
    if (!lastUsedAt || ts.getTime() > lastUsedAt.getTime()) {
      lastUsedAt = ts;
    }
    const days = row.plannedCooldownDays ?? 0;
    if (days > 0) {
      const until = addDays(ts, days);
      if (until.getTime() > now.getTime()) {
        if (!recomputedCooldownUntil || until.getTime() > recomputedCooldownUntil.getTime()) {
          recomputedCooldownUntil = until;
        }
      }
    }
  }

  const depletion = computeChunkDepletionBalance({
    factsCount,
    factsUsedLevels,
    anchorHits,
    donorHits,
    bodyBonusTotal,
  });

  return {
    factsUsedLevels,
    hasAnyFactUsed: factsUsedLevels.some((v) => v > 0),
    bundleHits: anchorHits + donorHits,
    useCount: committedRows.length,
    depletion,
    lastUsedAt,
    recomputedCooldownUntil,
  };
}

function computeSpiceExpectedState(
  committedRows: readonly CommittedRowForBalance[],
  now: Date,
): {
  useCount: number;
  lastUsedAt: Date | null;
  recomputedCooldownUntil: Date | null;
} {
  let lastUsedAt: Date | null = null;
  let recomputedCooldownUntil: Date | null = null;

  for (const row of committedRows) {
    const ts = row.resolvedAt ?? row.createdAt;
    if (!lastUsedAt || ts.getTime() > lastUsedAt.getTime()) {
      lastUsedAt = ts;
    }
    const days = row.plannedCooldownDays ?? SPICE_COOLDOWN_DAYS;
    if (days > 0) {
      const until = addDays(ts, days);
      if (until.getTime() > now.getTime()) {
        if (!recomputedCooldownUntil || until.getTime() > recomputedCooldownUntil.getTime()) {
          recomputedCooldownUntil = until;
        }
      }
    }
  }

  return {
    useCount: committedRows.length,
    lastUsedAt,
    recomputedCooldownUntil,
  };
}

async function loadChunksMetaInTx(tx: TxClient, chunkIds: readonly string[]): Promise<ChunkMetaRow[]> {
  if (chunkIds.length === 0) return [];
  return tx.$queryRaw<ChunkMetaRow[]>(Prisma.sql`
    SELECT id,
           type::text AS type,
           facts,
           "factsUsed",
           depletion,
           "bundleHits",
           "useCount",
           "lastUsedAt",
           "cooldownUntil"
    FROM "Chunk"
    WHERE id = ANY(${chunkIds}::text[])
  `);
}

async function loadCommittedRowsInTx(
  tx: TxClient,
  chunkIds: readonly string[],
): Promise<Map<string, CommittedRowForBalance[]>> {
  const byChunk = new Map<string, CommittedRowForBalance[]>();
  if (chunkIds.length === 0) return byChunk;

  const rows = await tx.$queryRaw<CommittedRowForBalance[]>(Prisma.sql`
    SELECT "chunkId",
           role::text AS role,
           "plannedFactsUsed",
           "plannedBundleHit",
           "plannedBodyBonus",
           "plannedCooldownDays",
           "resolvedAt",
           "createdAt"
    FROM "ChunkDepletionLedger"
    WHERE status = 'committed'
      AND target = 'cron'
      AND "chunkId" = ANY(${chunkIds}::text[])
    ORDER BY "createdAt" ASC, id ASC
  `);

  for (const row of rows) {
    let list = byChunk.get(row.chunkId);
    if (!list) {
      list = [];
      byChunk.set(row.chunkId, list);
    }
    list.push(row);
  }
  return byChunk;
}

// Применяет кэш pending выбранного cron-прогона (1-е место) к таблице Chunk в одной транзакции.
// Повторный вызов на том же winnerRunId вернёт committedCount = 0 (физическая идемпотентность).
export async function commitPendingDepletion(
  winnerRunId: string,
  postId: string | null = null,
): Promise<CommitDepletionResult> {
  return withDbRetry(
    () =>
      prisma.$transaction(async (tx) => {
        const now = new Date();
        const committed = await tx.$queryRaw<
          Array<{
            id: string;
            chunkId: string;
            role: string;
            plannedCooldownDays: number | null;
          }>
        >(Prisma.sql`
          UPDATE "ChunkDepletionLedger"
          SET status = 'committed',
              "postId" = ${postId},
              "resolvedAt" = ${now}
          WHERE "pipelineRunId" = ${winnerRunId}
            AND target = 'cron'
            AND status = 'pending'
          RETURNING id, "chunkId", role::text AS role, "plannedCooldownDays"
        `);

        if (committed.length === 0) {
          return {
            winnerRunId,
            postId,
            committedCount: 0,
            coreUpdated: 0,
            spiceUpdated: 0,
          };
        }

        const cooldownDaysByChunk = new Map<string, number>();
        const uniqueChunkIds: string[] = [];
        for (const row of committed) {
          if (!cooldownDaysByChunk.has(row.chunkId)) {
            uniqueChunkIds.push(row.chunkId);
          }
          const prevDays = cooldownDaysByChunk.get(row.chunkId) ?? 0;
          const nextDays = Math.max(prevDays, row.plannedCooldownDays ?? 0);
          cooldownDaysByChunk.set(row.chunkId, nextDays);
        }

        const chunksMeta = await loadChunksMetaInTx(tx, uniqueChunkIds);
        const coreIds = chunksMeta
          .filter((c) => c.type === "case" || c.type === "knowledge")
          .map((c) => c.id);
        const committedByChunk = await loadCommittedRowsInTx(tx, coreIds);

        let coreUpdated = 0;
        let spiceUpdated = 0;

        for (const chunk of chunksMeta) {
          if (chunk.type === "case" || chunk.type === "knowledge") {
            const factsCount = (strArray(chunk.facts) ?? []).length;
            const history = committedByChunk.get(chunk.id) ?? [];
            const next = computeCoreExpectedState(factsCount, history, now);

            const addCooldownDays = cooldownDaysByChunk.get(chunk.id) ?? 0;
            let nextCooldownUntil = chunk.cooldownUntil;
            if (addCooldownDays > 0) {
              const candidateUntil = addDays(now, addCooldownDays);
              const existingTime =
                chunk.cooldownUntil && chunk.cooldownUntil.getTime() > now.getTime()
                  ? chunk.cooldownUntil.getTime()
                  : now.getTime();
              nextCooldownUntil = new Date(Math.max(existingTime, candidateUntil.getTime()));
            }

            await tx.chunk.update({
              where: { id: chunk.id },
              data: {
                factsUsed: next.hasAnyFactUsed
                  ? (next.factsUsedLevels as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
                bundleHits: next.bundleHits,
                useCount: next.useCount,
                lastUsedAt: next.lastUsedAt ?? now,
                depletion: next.depletion,
                cooldownUntil: nextCooldownUntil,
              },
            });
            coreUpdated += 1;
          } else if (chunk.type === "fact" || chunk.type === "swipe") {
            const candidateUntil = addDays(now, SPICE_COOLDOWN_DAYS);
            const existingTime =
              chunk.cooldownUntil && chunk.cooldownUntil.getTime() > now.getTime()
                ? chunk.cooldownUntil.getTime()
                : now.getTime();
            const nextCooldownUntil = new Date(Math.max(existingTime, candidateUntil.getTime()));

            await tx.chunk.update({
              where: { id: chunk.id },
              data: {
                useCount: { increment: 1 },
                lastUsedAt: now,
                cooldownUntil: nextCooldownUntil,
              },
            });
            spiceUpdated += 1;
          }
        }

        return {
          winnerRunId,
          postId,
          committedCount: committed.length,
          coreUpdated,
          spiceUpdated,
        };
      }),
    { label: "depletion.commitPending" },
  );
}

// Штатный откат pending -> reverted (2/3 место, Reject All, сбой в Cron, истёкший lease).
// Таблица Chunk не трогается. При softCooldownAnchors: true ставит soft-cooldown (4d) на роль anchor.
export async function revertPendingDepletion(
  pipelineRunIds: readonly string[],
  opts: { softCooldownAnchors?: boolean } = {},
): Promise<RevertDepletionResult> {
  const uniqueRunIds = [...new Set(pipelineRunIds.filter((id) => Boolean(id && id.trim())))];
  if (uniqueRunIds.length === 0) {
    return { revertedCount: 0, softCooledAnchorIds: [] };
  }

  return withDbRetry(
    () =>
      prisma.$transaction(async (tx) => {
        const now = new Date();
        if (!opts.softCooldownAnchors) {
          const revertedCount = Number(
            await tx.$executeRaw(Prisma.sql`
              UPDATE "ChunkDepletionLedger"
              SET status = 'reverted',
                  "resolvedAt" = ${now},
                  "plannedCooldownUntil" = NULL
              WHERE "pipelineRunId" = ANY(${uniqueRunIds}::text[])
                AND target = 'cron'
                AND status = 'pending'
            `),
          );
          return { revertedCount, softCooledAnchorIds: [] };
        }

        const softDays = COOLDOWN_TIER_DAYS.soft;
        const softUntil = addDays(now, softDays);

        const anchorRows = await tx.$queryRaw<Array<{ chunkId: string }>>(Prisma.sql`
          UPDATE "ChunkDepletionLedger"
          SET status = 'reverted',
              "resolvedAt" = ${now},
              "plannedCooldownTier" = 'soft'::"CooldownTier",
              "plannedCooldownDays" = ${softDays},
              "plannedCooldownUntil" = ${softUntil}
          WHERE "pipelineRunId" = ANY(${uniqueRunIds}::text[])
            AND target = 'cron'
            AND status = 'pending'
            AND role = 'anchor'
          RETURNING "chunkId"
        `);

        const otherReverted = Number(
          await tx.$executeRaw(Prisma.sql`
            UPDATE "ChunkDepletionLedger"
            SET status = 'reverted',
                "resolvedAt" = ${now},
                "plannedCooldownUntil" = NULL
            WHERE "pipelineRunId" = ANY(${uniqueRunIds}::text[])
              AND target = 'cron'
              AND status = 'pending'
              AND role != 'anchor'
          `),
        );

        return {
          revertedCount: anchorRows.length + otherReverted,
          softCooledAnchorIds: [...new Set(anchorRows.map((r) => r.chunkId))],
        };
      }),
    { label: "depletion.revertPending" },
  );
}

// Редкий путь отката (committed -> reverted) или принудительный пересчёт баланса Chunk
// строго по оставшимся committed-строкам ChunkDepletionLedger.
export async function recomputeChunkDepletion(
  chunkIds: readonly string[],
  opts: { revertByPipelineRunId?: string; revertByPostId?: string } = {},
): Promise<RecomputeDepletionResult> {
  return withDbRetry(
    () =>
      prisma.$transaction(async (tx) => {
        const now = new Date();
        const affected = new Set<string>(chunkIds.filter((id) => Boolean(id && id.trim())));
        let revertedCount = 0;

        if (opts.revertByPipelineRunId) {
          const rows = await tx.$queryRaw<Array<{ chunkId: string }>>(Prisma.sql`
            UPDATE "ChunkDepletionLedger"
            SET status = 'reverted',
                "resolvedAt" = ${now},
                "plannedCooldownUntil" = NULL
            WHERE "pipelineRunId" = ${opts.revertByPipelineRunId}
              AND status = 'committed'
            RETURNING "chunkId"
          `);
          revertedCount += rows.length;
          for (const r of rows) affected.add(r.chunkId);
        }

        if (opts.revertByPostId) {
          const rows = await tx.$queryRaw<Array<{ chunkId: string }>>(Prisma.sql`
            UPDATE "ChunkDepletionLedger"
            SET status = 'reverted',
                "resolvedAt" = ${now},
                "plannedCooldownUntil" = NULL
            WHERE "postId" = ${opts.revertByPostId}
              AND status = 'committed'
            RETURNING "chunkId"
          `);
          revertedCount += rows.length;
          for (const r of rows) affected.add(r.chunkId);
        }

        const targetIds = [...affected];
        if (targetIds.length === 0) {
          return { revertedCount, recomputedCount: 0, updatedChunks: [] };
        }

        const chunksMeta = await loadChunksMetaInTx(tx, targetIds);
        const committedByChunk = await loadCommittedRowsInTx(tx, targetIds);
        const updatedChunks: RecomputeChunkSummary[] = [];

        for (const chunk of chunksMeta) {
          const history = committedByChunk.get(chunk.id) ?? [];

          if (chunk.type === "case" || chunk.type === "knowledge") {
            const factsCount = (strArray(chunk.facts) ?? []).length;
            const next = computeCoreExpectedState(factsCount, history, now);

            await tx.chunk.update({
              where: { id: chunk.id },
              data: {
                factsUsed: next.hasAnyFactUsed
                  ? (next.factsUsedLevels as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
                bundleHits: next.bundleHits,
                useCount: next.useCount,
                lastUsedAt: next.lastUsedAt,
                depletion: next.depletion,
                cooldownUntil: next.recomputedCooldownUntil,
              },
            });

            updatedChunks.push({
              chunkId: chunk.id,
              type: chunk.type,
              depletion: next.depletion,
              bundleHits: next.bundleHits,
              useCount: next.useCount,
              cooldownUntil: next.recomputedCooldownUntil,
            });
          } else if (chunk.type === "fact" || chunk.type === "swipe") {
            const next = computeSpiceExpectedState(history, now);

            await tx.chunk.update({
              where: { id: chunk.id },
              data: {
                useCount: next.useCount,
                lastUsedAt: next.lastUsedAt,
                cooldownUntil: next.recomputedCooldownUntil,
              },
            });

            updatedChunks.push({
              chunkId: chunk.id,
              type: chunk.type,
              depletion: chunk.depletion,
              bundleHits: chunk.bundleHits,
              useCount: next.useCount,
              cooldownUntil: next.recomputedCooldownUntil,
            });
          }
        }

        return {
          revertedCount,
          recomputedCount: updatedChunks.length,
          updatedChunks,
        };
      }),
    { label: "depletion.recomputeChunks" },
  );
}

function arraysEqual4(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i] - b[i]) > 1e-4) return false;
  }
  return true;
}

// Сверяет баланс таблицы Chunk против агрегатов committed-строк ChunkDepletionLedger.
// При fix: true автоматически пересчитывает расходящиеся чанки через recomputeChunkDepletion.
export async function reconcileChunkDepletion(
  opts: { fix?: boolean } = {},
): Promise<ReconcileDepletionResult> {
  const now = new Date();
  const { chunks, committedByChunk } = await withDbRetry(
    async () => {
      const committedRows = await prisma.$queryRaw<CommittedRowForBalance[]>(Prisma.sql`
        SELECT "chunkId",
               role::text AS role,
               "plannedFactsUsed",
               "plannedBundleHit",
               "plannedBodyBonus",
               "plannedCooldownDays",
               "resolvedAt",
               "createdAt"
        FROM "ChunkDepletionLedger"
        WHERE status = 'committed'
          AND target = 'cron'
        ORDER BY "createdAt" ASC, id ASC
      `);

      const byChunk = new Map<string, CommittedRowForBalance[]>();
      for (const row of committedRows) {
        let list = byChunk.get(row.chunkId);
        if (!list) {
          list = [];
          byChunk.set(row.chunkId, list);
        }
        list.push(row);
      }

      const ledgerChunkIds = [...byChunk.keys()];
      const ledgerFilter =
        ledgerChunkIds.length > 0 ? Prisma.sql`OR id = ANY(${ledgerChunkIds}::text[])` : Prisma.empty;

      const candidateChunks = await prisma.$queryRaw<ChunkMetaRow[]>(Prisma.sql`
        SELECT id,
               type::text AS type,
               facts,
               "factsUsed",
               depletion,
               "bundleHits",
               "useCount",
               "lastUsedAt",
               "cooldownUntil"
        FROM "Chunk"
        WHERE type IN ('case', 'knowledge', 'fact', 'swipe')
          AND (
            depletion > 0
            OR "bundleHits" > 0
            OR "useCount" > 0
            OR "lastUsedAt" IS NOT NULL
            OR "factsUsed" IS NOT NULL
            OR "cooldownUntil" IS NOT NULL
            ${ledgerFilter}
          )
        ORDER BY id ASC
      `);

      return { chunks: candidateChunks, committedByChunk: byChunk };
    },
    { label: "depletion.reconcile" },
  );

  const mismatches: ReconcileMismatch[] = [];

  for (const chunk of chunks) {
    const history = committedByChunk.get(chunk.id) ?? [];

    if (chunk.type === "case" || chunk.type === "knowledge") {
      const factsCount = (strArray(chunk.facts) ?? []).length;
      const expected = computeCoreExpectedState(factsCount, history, now);
      const actualLevels = parseFactLevels(chunk.factsUsed, factsCount);
      const actualDepletion = round4(chunk.depletion);

      const diffs: string[] = [];
      if (Math.abs(actualDepletion - expected.depletion) > 1e-4) {
        diffs.push(`depletion: ${actualDepletion} !== ${expected.depletion}`);
      }
      if (chunk.bundleHits !== expected.bundleHits) {
        diffs.push(`bundleHits: ${chunk.bundleHits} !== ${expected.bundleHits}`);
      }
      if (chunk.useCount !== expected.useCount) {
        diffs.push(`useCount: ${chunk.useCount} !== ${expected.useCount}`);
      }
      if (!arraysEqual4(actualLevels, expected.factsUsedLevels)) {
        diffs.push(
          `factsUsed: [${actualLevels.join(",")}] !== [${expected.factsUsedLevels.join(",")}]`,
        );
      }

      if (diffs.length > 0) {
        mismatches.push({
          chunkId: chunk.id,
          type: chunk.type,
          diffs,
          actual: {
            depletion: actualDepletion,
            bundleHits: chunk.bundleHits,
            useCount: chunk.useCount,
            factsUsed: actualLevels,
          },
          expected: {
            depletion: expected.depletion,
            bundleHits: expected.bundleHits,
            useCount: expected.useCount,
            factsUsed: expected.factsUsedLevels,
          },
        });
      }
    } else if (chunk.type === "fact" || chunk.type === "swipe") {
      const expected = computeSpiceExpectedState(history, now);
      const diffs: string[] = [];
      if (chunk.useCount !== expected.useCount) {
        diffs.push(`useCount: ${chunk.useCount} !== ${expected.useCount}`);
      }
      if (Math.abs(chunk.depletion) > 1e-4) {
        diffs.push(`depletion: ${chunk.depletion} !== 0`);
      }

      if (diffs.length > 0) {
        mismatches.push({
          chunkId: chunk.id,
          type: chunk.type,
          diffs,
          actual: {
            depletion: round4(chunk.depletion),
            bundleHits: chunk.bundleHits,
            useCount: chunk.useCount,
            factsUsed: [],
          },
          expected: {
            depletion: 0,
            bundleHits: chunk.bundleHits,
            useCount: expected.useCount,
            factsUsed: [],
          },
        });
      }
    }
  }

  let fixedCount = 0;
  if (opts.fix && mismatches.length > 0) {
    const res = await recomputeChunkDepletion(mismatches.map((m) => m.chunkId));
    fixedCount = res.recomputedCount;
  }

  return {
    checkedCount: chunks.length,
    mismatches,
    fixedCount,
  };
}
