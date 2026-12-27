// POST /api/studio/stats/update — ленивый запуск единого оркестратора updateStatistics().
import { z } from "zod";
import { updateStatistics } from "@/features/statistics";
import { requireStudioSession } from "@/shared/lib/auth/server";

const bodySchema = z
  .object({
    forceRebuild: z.boolean().optional(),
  })
  .optional();

export async function POST(req: Request) {
  const denied = await requireStudioSession();
  if (denied) return denied;

  try {
    let forceRebuild = false;
    const text = await req.text();
    if (text.trim().length > 0) {
      const parsed = bodySchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        return Response.json({ error: "Некорректное тело запроса" }, { status: 400 });
      }
      forceRebuild = Boolean(parsed.data?.forceRebuild);
    }

    const result = await updateStatistics({ forceRebuild });
    return Response.json(result);
  } catch (e) {
    console.error("[api/studio/stats/update]", e);
    return Response.json({ error: "Не удалось обновить статистику" }, { status: 500 });
  }
}
