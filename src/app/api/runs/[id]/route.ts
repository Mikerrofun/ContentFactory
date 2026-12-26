// GET /api/runs/[id] — полный прогон из БД (read-only) для страницы /compare.
import { getRunFromDb } from "@/features/pipeline-run/server/run-from-db";
import { requireDevSession } from "@/shared/lib/auth/server";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireDevSession();
  if (denied) return denied;
  const { id } = await params;
  if (!id?.trim()) return Response.json({ error: "id обязателен" }, { status: 400 });
  try {
    const run = await getRunFromDb(id);
    if (!run) return Response.json({ error: "Прогон не найден" }, { status: 404 });
    return Response.json({ run });
  } catch (e) {
    console.error("[api/runs/[id]]", e);
    return Response.json({ error: "БД недоступна" }, { status: 500 });
  }
}
