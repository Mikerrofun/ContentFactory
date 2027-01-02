// Ленивый оркестратор обновления статистики updateStatistics() (вне runPipeline):
// точное равенство Watermark завершённых прогонов + Dirty-Bucket Recompute + fingerprints Chunk/PromptRevision.
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { maybeSweepStaleRuns } from "@/features/pipeline/lib/zombie-guard";
import {
  ROLLUP_SCHEMA_VERSION,
  STATS_ADVISORY_LOCK_ID,
  STATS_ADVISORY_LOCK_NS,
  STATS_SYNC_GLOBAL_ID,
} from "../config/statistics.config";
import { buildDailyRollups } from "../lib/rollup-builder";
import { parseUtcDateKey, toUtcDateKey } from "../lib/markers";
import type {
  ActiveRunsBySource,
  RawRollupRunInput,
  UpdateStatisticsResult,
} from "../types/statistics.types";
import {
  computeChunksFingerprint,
  computeRevisionsFingerprint,
} from "./snapshots";

interface TerminalWatermark {
  lastRunId: string | null;
  terminalRunsCount: number;
  lastTerminalUpdatedAt: Date | null;
}

// Дедупликация параллельных вызовов внутри одного Node.js процесса.
let inFlightSync: Promise<UpdateStatisticsResult> | null = null;

function buildSyncToken(parts: ReadonlyArray<string | number | null | undefined>): string {
  return createHash("sha256")
    .update(parts.map((p) => (p === null || p === undefined ? "" : String(p))).join("|"))
    .digest("hex")
    .slice(0, 12);
}

async function readTerminalWatermark(): Promise<TerminalWatermark> {
  const rows = await prisma.$queryRaw<
    Array<{
      terminal_count: bigint | number;
      max_updated: Date | null;
      last_run_id: string | null;
    }>
  >(Prisma.sql`
    SELECT
      COUNT(*) AS terminal_count,
      MAX("updatedAt") AS max_updated,
      (
        SELECT id
        FROM "PipelineRun"
        WHERE status IN ('generated', 'failed')
        ORDER BY "updatedAt" DESC, id DESC
        LIMIT 1
      ) AS last_run_id
    FROM "PipelineRun"
    WHERE status IN ('generated', 'failed')
  `);

  const row = rows[0];
  return {
    lastRunId: row?.last_run_id ?? null,
    terminalRunsCount: Number(row?.terminal_count ?? 0),
    lastTerminalUpdatedAt: row?.max_updated ?? null,
  };
}

export async function readActiveRunsBySource(): Promise<ActiveRunsBySource> {
  const grouped = await prisma.pipelineRun.groupBy({
    by: ["source"],
    where: { status: { in: ["pending", "retrieved", "evaluated"] } },
    _count: { _all: true },
  });

  const out: ActiveRunsBySource = { cron: 0, dev: 0, calibration: 0, total: 0 };
  for (const row of grouped) {
    const cnt = row._count._all;
    if (row.source === "cron") out.cron = cnt;
    else if (row.source === "dev") out.dev = cnt;
    else if (row.source === "calibration") out.calibration = cnt;
    out.total += cnt;
  }
  return out;
}

async function findDirtyDateKeys(sinceUpdatedAt: Date): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ bucket_day: Date | string }>>(Prisma.sql`
    SELECT DISTINCT DATE("createdAt" AT TIME ZONE 'UTC') AS bucket_day
    FROM "PipelineRun"
    WHERE status IN ('generated', 'failed')
      AND "updatedAt" > ${sinceUpdatedAt}
    ORDER BY bucket_day ASC
  `);

  return rows.map((r) =>
    r.bucket_day instanceof Date ? toUtcDateKey(r.bucket_day) : String(r.bucket_day).slice(0, 10),
  );
}

// Выбираем строго минимальный набор полей для rollup-builder (без тяжёлых context/prompt/body/oldText).
async function fetchTerminalRunsForRollup(dirtyDateKeys: string[] | null): Promise<RawRollupRunInput[]> {
  const where: Prisma.PipelineRunWhereInput = {
    status: { in: ["generated", "failed"] },
  };

  if (dirtyDateKeys !== null) {
    if (dirtyDateKeys.length === 0) return [];
    where.OR = dirtyDateKeys.map((dateKey) => {
      const start = parseUtcDateKey(dateKey);
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
      return { createdAt: { gte: start, lt: end } };
    });
  }

  const rows = await prisma.pipelineRun.findMany({
    where,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      source: true,
      modelProfile: true,
      type: true,
      status: true,
      durationMs: true,
      costs: true,
      stepErrors: true,
      promptConfigHash: true,
      bundle: {
        select: { truncated: true },
      },
      eval: {
        select: {
          error: true,
          coherence: true,
          coverage: true,
          legibility: true,
          noise: true,
          composite: true,
        },
      },
      post: {
        select: {
          draftJudge: {
            select: {
              winnerLabel: true,
              winnerAngleId: true,
              winnerInstruction: true,
              drafts: true,
              steps: {
                orderBy: { step: "asc" },
                select: {
                  step: true,
                  leftLabel: true,
                  rightLabel: true,
                  thirdLabel: true,
                  winnerLabel: true,
                },
              },
            },
          },
        },
      },
      validations: {
        where: { targetKind: "generated" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          verdict: true,
          checks: true,
          summary: true,
          costs: true,
          stepErrors: true,
          durationMs: true,
        },
      },
      regenerations: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          status: true,
          mode: true,
          usedFullBundle: true,
          diff: true,
        },
      },
      punctuations: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          status: true,
          errorCount: true,
          score: true,
          durationMs: true,
        },
      },
      depletionRuns: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          status: true,
          costs: true,
          stepErrors: true,
          durationMs: true,
        },
      },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    source: r.source,
    modelProfile: r.modelProfile,
    type: r.type,
    status: r.status === "generated" ? "generated" : "failed",
    durationMs: r.durationMs,
    costs: r.costs,
    stepErrors: r.stepErrors,
    promptConfigHash: r.promptConfigHash,
    bundle: r.bundle,
    eval: r.eval,
    draftJudge: r.post?.draftJudge
      ? {
          winnerLabel: r.post.draftJudge.winnerLabel,
          winnerAngleId: r.post.draftJudge.winnerAngleId,
          winnerInstruction: r.post.draftJudge.winnerInstruction,
          // Отбрасываем тяжёлые тексты черновиков — сохраняем метаданные и длину текста для length bias.
          drafts: Array.isArray(r.post.draftJudge.drafts)
            ? r.post.draftJudge.drafts.map((d) => {
                if (typeof d !== "object" || d === null || Array.isArray(d)) return null;
                const rec = d as Record<string, unknown>;
                return {
                  label: typeof rec.label === "string" ? rec.label : null,
                  temperature: typeof rec.temperature === "number" ? rec.temperature : null,
                  angleId: typeof rec.angleId === "string" ? rec.angleId : null,
                  instruction: typeof rec.instruction === "string" ? rec.instruction : null,
                  model: typeof rec.model === "string" ? rec.model : null,
                  textLen: typeof rec.text === "string" ? rec.text.length : null,
                };
              })
            : null,
          steps: r.post.draftJudge.steps.map((s) => ({
            step: s.step,
            leftLabel: s.leftLabel,
            rightLabel: s.rightLabel,
            thirdLabel: s.thirdLabel ?? null,
            winnerLabel: s.winnerLabel,
          })),
        }
      : null,
    validation: r.validations[0] ?? null,
    regeneration: r.regenerations[0] ?? null,
    punctuation: r.punctuations[0] ?? null,
    depletion: r.depletionRuns[0] ?? null,
  }));
}

async function runUpdateStatistics(opts: { forceRebuild?: boolean }): Promise<UpdateStatisticsResult> {
  // 1. Закрываем зависшие зомби-прогоны до проверки маркера свежести.
  await maybeSweepStaleRuns();

  // 2. Читаем все 3 маркера свежести, текущее состояние StatsSyncState и счётчик активных прогонов.
  const [watermark, chunksFingerprint, revisionsFingerprint, state, activeRunsBySource] =
    await Promise.all([
      readTerminalWatermark(),
      computeChunksFingerprint(),
      computeRevisionsFingerprint(),
      prisma.statsSyncState.findUnique({ where: { id: STATS_SYNC_GLOBAL_ID } }),
      readActiveRunsBySource(),
    ]);

  // 3. Точное равенство Watermark (без >= / нечётких допусков): любой новый, обновлённый или удалённый
  // завершённый прогон меняет хотя бы один из трёх компонентов (lastRunId, terminalRunsCount, lastTerminalUpdatedAt).
  const runsFresh =
    !opts.forceRebuild &&
    state !== null &&
    state.rollupSchemaVersion === ROLLUP_SCHEMA_VERSION &&
    state.lastRunId === watermark.lastRunId &&
    state.terminalRunsCount === watermark.terminalRunsCount &&
    (state.lastTerminalUpdatedAt?.getTime() ?? null) ===
      (watermark.lastTerminalUpdatedAt?.getTime() ?? null);

  const chunksFresh =
    !opts.forceRebuild &&
    state !== null &&
    state.chunksFingerprint === chunksFingerprint;

  const revisionsFresh =
    !opts.forceRebuild &&
    state !== null &&
    state.revisionsFingerprint === revisionsFingerprint;

  // 4. Быстрый выход при полной свежести всех 3 маркеров.
  if (runsFresh && chunksFresh && revisionsFresh && state) {
    return {
      updated: false,
      rebuiltAll: false,
      updatedDays: [],
      syncToken: state.syncToken,
      lastSyncedAt: state.lastSyncedAt.toISOString(),
      activeRunsBySource,
    };
  }

  // 5. Пересчёт грязных бакетов или полный rebuild.
  let rebuiltAll = false;
  let dirtyDateKeys: string[] = [];
  let builtRollups: ReturnType<typeof buildDailyRollups> = [];

  if (!runsFresh) {
    const needsFullRebuild =
      Boolean(opts.forceRebuild) ||
      state === null ||
      state.rollupSchemaVersion !== ROLLUP_SCHEMA_VERSION ||
      watermark.terminalRunsCount < state.terminalRunsCount ||
      state.lastTerminalUpdatedAt === null;

    if (needsFullRebuild) {
      rebuiltAll = true;
      const allRuns = await fetchTerminalRunsForRollup(null);
      builtRollups = buildDailyRollups(allRuns);
      dirtyDateKeys = [...new Set(builtRollups.map((b) => b.bucketDateKey))].sort();
    } else {
      dirtyDateKeys = await findDirtyDateKeys(state.lastTerminalUpdatedAt!);
      // Если updatedAt сдвинулся, но грязных дат не нашлось (напр. обновилось поле без даты) — безопасный fallback.
      if (dirtyDateKeys.length > 0) {
        const dirtyRuns = await fetchTerminalRunsForRollup(dirtyDateKeys);
        builtRollups = buildDailyRollups(dirtyRuns);
      }
    }
  }

  const now = new Date();
  const nextSyncToken = buildSyncToken([
    ROLLUP_SCHEMA_VERSION,
    watermark.lastRunId,
    watermark.terminalRunsCount,
    watermark.lastTerminalUpdatedAt?.toISOString() ?? "",
    chunksFingerprint,
    revisionsFingerprint,
    opts.forceRebuild ? now.toISOString() : "",
  ]);

  // 6. Одна транзакция с pg_try_advisory_xact_lock, обёрнутая целиком в withDbRetry.
  let lockAcquired = true;
  await withDbRetry(
    () =>
      prisma.$transaction(async (tx) => {
        const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>(Prisma.sql`
          SELECT pg_try_advisory_xact_lock(${STATS_ADVISORY_LOCK_NS}::int, ${STATS_ADVISORY_LOCK_ID}::int) AS locked
        `);
        if (!lockRows[0]?.locked) {
          lockAcquired = false;
          return;
        }

        if (!runsFresh) {
          if (rebuiltAll) {
            await tx.statsDailyRollup.deleteMany({});
          } else if (dirtyDateKeys.length > 0) {
            await tx.statsDailyRollup.deleteMany({
              where: {
                bucketDate: { in: dirtyDateKeys.map(parseUtcDateKey) },
              },
            });
          }

          if (builtRollups.length > 0) {
            await tx.statsDailyRollup.createMany({
              data: builtRollups.map((b) => ({
                bucketDate: b.bucketDate,
                source: b.source,
                modelProfile: b.modelProfile,
                pillar: b.pillar,
                totalRuns: b.totalRuns,
                generatedRuns: b.generatedRuns,
                failedRuns: b.failedRuns,
                zombieRuns: b.zombieRuns,
                totalCost: b.totalCost,
                goodCost: b.goodCost,
                wastedCost: b.wastedCost,
                failedRunCost: b.failedRunCost,
                retryWasteCost: b.retryWasteCost,
                reworkCost: b.reworkCost,
                durationSumMs: b.durationSumMs,
                durationCount: b.durationCount,
                durationsMs: b.durationsMs as unknown as Prisma.InputJsonValue,
                stepsJson: b.stepsJson as unknown as Prisma.InputJsonValue,
                modelsJson: b.modelsJson as unknown as Prisma.InputJsonValue,
                pipelineErrorsJson: b.pipelineErrorsJson as unknown as Prisma.InputJsonValue,
                validationErrorsJson: b.validationErrorsJson as unknown as Prisma.InputJsonValue,
                qualityJson: b.qualityJson as unknown as Prisma.InputJsonValue,
                promptConfigsJson: b.promptConfigsJson as unknown as Prisma.InputJsonValue,
              })),
            });
          }
        }

        await tx.statsSyncState.upsert({
          where: { id: STATS_SYNC_GLOBAL_ID },
          create: {
            id: STATS_SYNC_GLOBAL_ID,
            rollupSchemaVersion: ROLLUP_SCHEMA_VERSION,
            syncToken: nextSyncToken,
            lastSyncedAt: now,
            lastRunId: watermark.lastRunId,
            lastTerminalUpdatedAt: watermark.lastTerminalUpdatedAt,
            terminalRunsCount: watermark.terminalRunsCount,
            chunksFingerprint,
            revisionsFingerprint,
          },
          update: {
            rollupSchemaVersion: ROLLUP_SCHEMA_VERSION,
            syncToken: nextSyncToken,
            lastSyncedAt: now,
            lastRunId: watermark.lastRunId,
            lastTerminalUpdatedAt: watermark.lastTerminalUpdatedAt,
            terminalRunsCount: watermark.terminalRunsCount,
            chunksFingerprint,
            revisionsFingerprint,
          },
        });
      }),
    { label: "statistics.updateStatistics.tx" },
  );

  if (!lockAcquired) {
    // Другой экземпляр процесса уже обновляет роллапы — возвращаем актуальное состояние из БД.
    const latest = await prisma.statsSyncState.findUnique({ where: { id: STATS_SYNC_GLOBAL_ID } });
    return {
      updated: false,
      rebuiltAll: false,
      updatedDays: [],
      syncToken: latest?.syncToken ?? state?.syncToken ?? nextSyncToken,
      lastSyncedAt: (latest?.lastSyncedAt ?? state?.lastSyncedAt ?? now).toISOString(),
      activeRunsBySource,
    };
  }

  return {
    updated: true,
    rebuiltAll,
    updatedDays: dirtyDateKeys,
    syncToken: nextSyncToken,
    lastSyncedAt: now.toISOString(),
    activeRunsBySource,
  };
}

export async function updateStatistics(
  opts: { forceRebuild?: boolean } = {},
): Promise<UpdateStatisticsResult> {
  if (!opts.forceRebuild && inFlightSync) {
    return inFlightSync;
  }
  const promise = runUpdateStatistics(opts).finally(() => {
    if (inFlightSync === promise) inFlightSync = null;
  });
  if (!opts.forceRebuild) {
    inFlightSync = promise;
  }
  return promise;
}
