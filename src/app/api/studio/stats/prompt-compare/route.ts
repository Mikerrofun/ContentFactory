// GET /api/studio/stats/prompt-compare — сравнение двух promptConfigHash (отличия файлов + diffFromPrev).
import { z } from "zod";
import { getPromptConfigComparison } from "@/features/statistics";
import { requireStudioSession } from "@/shared/lib/auth/server";

const querySchema = z.object({
  hashA: z.string().min(1).max(64),
  hashB: z.string().min(1).max(64),
});

export async function GET(req: Request) {
  const denied = await requireStudioSession();
  if (denied) return denied;

  try {
    const sp = new URL(req.url).searchParams;
    const parsed = querySchema.safeParse({
      hashA: sp.get("hashA") ?? "",
      hashB: sp.get("hashB") ?? "",
    });
    if (!parsed.success) {
      return Response.json({ error: "Укажите оба параметра hashA и hashB" }, { status: 400 });
    }

    const payload = await getPromptConfigComparison(parsed.data.hashA, parsed.data.hashB);
    return Response.json(payload);
  } catch (e) {
    console.error("[api/studio/stats/prompt-compare]", e);
    return Response.json({ error: "Не удалось сравнить конфигурации промптов" }, { status: 500 });
  }
}
