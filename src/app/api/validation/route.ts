// GET ?pipelineRunId= — последний паспорт, заключения чекеров, сводка синтезатора и вердикт из ValidationRun
// (читаются напрямую из analysis/checks/summary/verdict); в SSE едут только сигналы (validated, validation_step).
import { prisma } from "@/db/prisma";
import { requireDevSession } from "@/shared/lib/auth/server";

// ValidationRun.analysis — Json: массив { round, model, cost, promptVersion, passport }.
// Отдаём последний элемент (раунд 1; второй раунд позже допишется в ту же строку).
function lastEntry(analysis: unknown): unknown {
  if (!Array.isArray(analysis) || analysis.length === 0) return null;
  return analysis[analysis.length - 1] ?? null;
}

export async function GET(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  const pipelineRunId = new URL(req.url).searchParams.get("pipelineRunId");
  if (!pipelineRunId) return Response.json({ error: "pipelineRunId обязателен" }, { status: 400 });
  try {
    // Фильтр targetKind: "generated" обязателен, чтобы в UI прогона не попадали будущие human_final валидации.
    const rows = await prisma.validationRun.findMany({
      where: { pipelineRunId, targetKind: "generated" },
      select: { analysis: true, checks: true, summary: true, verdict: true, costs: true, error: true, stepErrors: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    const validationRun = rows[0];
    return Response.json({
      entry: lastEntry(validationRun?.analysis),
      checks: validationRun?.checks ?? [],
      summary: validationRun?.summary ?? null,
      verdict: validationRun?.verdict ?? null,
      costs: validationRun?.costs ?? null,
      error: validationRun?.error ?? null,
      stepErrors: validationRun?.stepErrors ?? null,
    });
  } catch {
    return Response.json({ entry: null, checks: [], summary: null, verdict: null });
  }
}
