// GET ?pipelineRunId= — последняя запись PunctuationRun по pipelineRunId.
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
    const rows = await prisma.punctuationRun.findMany({
      where: { pipelineRunId },
      select: {
        id: true,
        status: true,
        diff: true,
        errorCount: true,
        score: true,
        durationMs: true,
        model: true,
        promptVersion: true,
        cost: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    const row = rows[0] ?? null;
    return Response.json({
      punctuation: row ? { ...row, createdAt: row.createdAt.toISOString() } : null,
    });
  } catch {
    return Response.json({ punctuation: null });
  }
}
