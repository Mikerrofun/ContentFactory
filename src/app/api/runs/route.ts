// GET /api/runs — список прогонов из БД (read-only) для вкладки «Сравнение».
// Метаданные + якорь (id/type/topic); полный прогон — GET /api/runs/[id].
import { prisma } from "@/db/prisma";
import { requireDevSession } from "@/shared/lib/auth/server";

const LIST_LIMIT = 100;

export async function GET() {
  const denied = await requireDevSession();
  if (denied) return denied;
  try {
    const runs = await prisma.pipelineRun.findMany({
      orderBy: { createdAt: "desc" },
      take: LIST_LIMIT,
      select: {
        id: true,
        type: true,
        anchorId: true,
        topic: true,
        format: true,
        status: true,
        costs: true,
        createdAt: true,
      },
    });

    const anchorIds = [...new Set(runs.map((r) => r.anchorId).filter((v): v is string => !!v))];
    const chunks = anchorIds.length
      ? await prisma.chunk.findMany({
          where: { id: { in: anchorIds } },
          select: { id: true, type: true, topic: true },
        })
      : [];
    const anchorById = new Map(chunks.map((c) => [c.id, c]));

    return Response.json({
      runs: runs.map((r) => ({
        id: r.id,
        type: r.type,
        anchorId: r.anchorId,
        topic: r.topic,
        format: r.format,
        status: r.status,
        costs: r.costs ?? null,
        createdAt: r.createdAt.toISOString(),
        anchor: r.anchorId ? (anchorById.get(r.anchorId) ?? null) : null,
      })),
    });
  } catch (e) {
    console.error("[api/runs]", e);
    return Response.json({ error: "БД недоступна" }, { status: 500 });
  }
}
