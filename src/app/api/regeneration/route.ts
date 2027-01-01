// GET ?pipelineRunId= — последняя запись RegenerationRun по pipelineRunId.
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
    const rows = await prisma.regenerationRun.findMany({
      where: { pipelineRunId },
      select: {
        id: true,
        status: true,
        mode: true,
        usedFullBundle: true,
        oldText: true,
        regeneratedText: true,
        diff: true,
        inputIssues: true,
        fixes: true,
        bestExampleIds: true,
        model: true,
        promptVersion: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    const row = rows[0] ?? null;
    return Response.json({
      regeneration: row
        ? { ...row, createdAt: row.createdAt.toISOString() }
        : null,
    });
  } catch {
    return Response.json({ regeneration: null });
  }
}
