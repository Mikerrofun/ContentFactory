// Защита от «зомби-прогонов» (BeforeLearning §2.3):
// 1) Реестр активных прогонов + graceful shutdown по SIGTERM/SIGINT;
// 2) Stale Sweep — закрывает зависшие в pending|retrieved|evaluated старше 70 мин в failed.
import { prisma } from "@/db/prisma";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { Prisma } from "@/generated/prisma/client";
import { STALE_SWEEP_COOLDOWN_MS, STALE_SWEEP_MAX_AGE_MINUTES } from "../config/pipeline.config";
import { createStepError, type PipelineStepError } from "@/shared/lib/step-errors";

interface ActiveRunEntry {
  runId: string;
  startedAt: number;
  getLastStep: () => string;
}

const activeRuns = new Map<string, ActiveRunEntry>();
let shutdownHooksInstalled = false;
let lastSweepAt = 0;

async function markActiveRunsInterrupted(): Promise<void> {
  if (activeRuns.size === 0) return;
  const entries = [...activeRuns.values()];
  activeRuns.clear();
  const now = new Date();
  const nowIso = now.toISOString();

  await Promise.allSettled(
    entries.map(async (entry) => {
      const step = entry.getLastStep() || "run";
      const error = `[${step}] Прервано перезапуском сервера`;
      const stepErr: PipelineStepError = createStepError({
        step: "timeout",
        code: "timeout_zombie",
        message: error,
        fatal: true,
        at: nowIso,
      });
      const durationMs = Math.max(0, Date.now() - entry.startedAt);
      const errJson = JSON.stringify([stepErr]);
      await prisma.$executeRaw(
        Prisma.sql`
          UPDATE "PipelineRun"
          SET status = 'failed',
              error = COALESCE(error, ${error}),
              "stepErrors" = COALESCE("stepErrors", '[]'::jsonb) || ${errJson}::jsonb,
              "durationMs" = COALESCE("durationMs", ${durationMs}),
              "finishedAt" = COALESCE("finishedAt", ${now}),
              "updatedAt" = ${now}
          WHERE id = ${entry.runId}
            AND status IN ('pending', 'retrieved', 'evaluated')
        `,
      );
    }),
  );
}

function installShutdownHooks(): void {
  if (shutdownHooksInstalled || typeof process === "undefined" || typeof process.on !== "function") return;
  shutdownHooksInstalled = true;

  const handle = (signal: NodeJS.Signals) => {
    void markActiveRunsInterrupted().finally(() => {
      // Переотправляем сигнал после закрытия активных прогонов, если нет других обработчиков.
      if (process.listenerCount(signal) <= 1) {
        process.exit(signal === "SIGINT" ? 130 : 143);
      }
    });
  };

  process.once("SIGTERM", () => handle("SIGTERM"));
  process.once("SIGINT", () => handle("SIGINT"));
}

export function registerActiveRun(runId: string, getLastStep: () => string, startedAt = Date.now()): () => void {
  installShutdownHooks();
  activeRuns.set(runId, { runId, startedAt, getLastStep });
  return () => {
    activeRuns.delete(runId);
  };
}

// Stale Sweep: переводит зависшие pending|retrieved|evaluated старше maxAgeMinutes в failed.
export async function sweepStaleRuns(maxAgeMinutes = STALE_SWEEP_MAX_AGE_MINUTES): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMinutes * 60 * 1000);
  const now = new Date();
  const message = "[timeout] Прогон прерван (таймаут или рестарт процесса)";
  const stepErr: PipelineStepError = createStepError({
    step: "timeout",
    code: "timeout_zombie",
    message,
    fatal: true,
    at: now.toISOString(),
  });
  const errJson = JSON.stringify([stepErr]);

  const affected = await withDbRetry(
    () =>
      prisma.$executeRaw(
        Prisma.sql`
          UPDATE "PipelineRun"
          SET status = 'failed',
              error = COALESCE(error, ${message}),
              "stepErrors" = COALESCE("stepErrors", '[]'::jsonb) || ${errJson}::jsonb,
              "finishedAt" = COALESCE("finishedAt", ${now}),
              "durationMs" = COALESCE("durationMs", GREATEST(0, (EXTRACT(EPOCH FROM (${now} - "createdAt")) * 1000)::int)),
              "updatedAt" = ${now}
          WHERE status IN ('pending', 'retrieved', 'evaluated')
            AND "updatedAt" < ${cutoff}
        `,
      ),
    { label: "pipelineRun.sweepStaleRuns" },
  );
  return Number(affected);
}

// Троттлированный Stale Sweep перед чтением списков/агрегаций (не чаще раза в 30 сек).
export async function maybeSweepStaleRuns(): Promise<void> {
  const now = Date.now();
  if (now - lastSweepAt < STALE_SWEEP_COOLDOWN_MS) return;
  lastSweepAt = now;
  try {
    await sweepStaleRuns();
  } catch (e) {
    console.warn(`[pipeline] stale sweep error: ${(e as Error).message}`);
  }
}
