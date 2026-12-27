// GET /api/studio/stats/runs/[id]/preview — предпросмотр finalTitle, finalBody и ошибок прогона.
import { getRunPreview } from "@/features/statistics";
import { requireStudioSession } from "@/shared/lib/auth/server";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireStudioSession();
  if (denied) return denied;

  try {
    const { id } = await context.params;
    if (!id || id.length > 64) {
      return Response.json({ error: "Некорректный идентификатор прогона" }, { status: 400 });
    }

    const preview = await getRunPreview(id);
    if (!preview) {
      return Response.json({ error: "Прогон не найден" }, { status: 404 });
    }
    return Response.json(preview);
  } catch (e) {
    console.error("[api/studio/stats/runs/preview]", e);
    return Response.json({ error: "Не удалось загрузить предпросмотр прогона" }, { status: 500 });
  }
}
