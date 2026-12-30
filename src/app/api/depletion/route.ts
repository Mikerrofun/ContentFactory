// GET ?pipelineRunId= — последняя запись DepletionRun + её строки ChunkDepletionLedger.
import { prisma } from "@/db/prisma";
import { requireDevSession } from "@/shared/lib/auth/server";

export async function GET(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  const pipelineRunId = new URL(req.url).searchParams.get("pipelineRunId");
  if (!pipelineRunId) {
    return Response.json({ error: "pipelineRunId обязателен" }, { status: 400 });
  }
  try {
    const rows = await prisma.depletionRun.findMany({
      where: { pipelineRunId },
      select: {
        id: true,
        target: true,
        status: true,
        costs: true,
        stepErrors: true,
        durationMs: true,
        postFacts: true,
        statsJson: true,
        createdAt: true,
        ledgerEntries: {
          orderBy: [{ role: "asc" }, { chunkId: "asc" }],
          select: {
            id: true,
            chunkId: true,
            role: true,
            status: true,
            plannedDelta: true,
            plannedBodyBonus: true,
            plannedFactsUsed: true,
            plannedBundleHit: true,
            plannedCooldownTier: true,
            plannedCooldownDays: true,
            plannedCooldownUntil: true,
            factMatches: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    const row = rows[0] ?? null;
    return Response.json({
      depletion: row
        ? {
            ...row,
            createdAt: row.createdAt.toISOString(),
            ledgerEntries: row.ledgerEntries.map((e) => ({
              ...e,
              plannedCooldownUntil: e.plannedCooldownUntil ? e.plannedCooldownUntil.toISOString() : null,
            })),
          }
        : null,
    });
  } catch {
    return Response.json({ depletion: null });
  }
}
