// GET ?pipelineRunId= — последний раунд паспорта аналитика из ValidationRun.analysis.
// Паспорт в SSE не едет (ValidatedEvent: только model/hasPassport/error) — фронт
// после validated тянет его отсюда, как costs из GET /api/pipeline/run?id=.
import { prisma } from "@/db/prisma";

// ValidationRun.analysis — Json: массив { round, model, cost, promptVersion, passport }.
// Отдаём последний элемент (раунд 1; второй раунд позже допишется в ту же строку).
function lastEntry(analysis: unknown): unknown {
  if (!Array.isArray(analysis) || analysis.length === 0) return null;
  return analysis[analysis.length - 1] ?? null;
}

export async function GET(req: Request) {
  const pipelineRunId = new URL(req.url).searchParams.get("pipelineRunId");
  if (!pipelineRunId) return Response.json({ error: "pipelineRunId обязателен" }, { status: 400 });
  try {
    const rows = await prisma.validationRun.findMany({
      where: { pipelineRunId },
      select: { analysis: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    return Response.json({ entry: lastEntry(rows[0]?.analysis) });
  } catch {
    return Response.json({ entry: null });
  }
}
