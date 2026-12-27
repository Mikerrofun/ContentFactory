// GET /api/studio/stats/dashboard — получение готового среза дашборда из StatsDailyRollup и снапшотов.
import { z } from "zod";
import {
  getStatsDashboard,
  STATS_MODES,
  STATS_PERIODS,
  type StatsMode,
  type StatsPeriod,
} from "@/features/statistics";
import type { PostType } from "@/generated/prisma/client";
import { requireStudioSession } from "@/shared/lib/auth/server";

const querySchema = z.object({
  mode: z.enum(STATS_MODES).default("cron"),
  period: z.enum(STATS_PERIODS).default("7d"),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  pillar: z.enum(["all", "proof", "method", "trust", "human"]).default("all"),
  profile: z.string().min(1).max(64).default("all"),
  includeCalibration: z.enum(["0", "1", "true", "false"]).optional(),
});

export async function GET(req: Request) {
  const denied = await requireStudioSession();
  if (denied) return denied;

  try {
    const sp = new URL(req.url).searchParams;
    const parsed = querySchema.safeParse({
      mode: sp.get("mode") ?? undefined,
      period: sp.get("period") ?? undefined,
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
      pillar: sp.get("pillar")?.toLowerCase() ?? undefined,
      profile: sp.get("profile") || undefined,
      includeCalibration: sp.get("includeCalibration") ?? undefined,
    });

    if (!parsed.success) {
      return Response.json(
        { error: "Некорректные параметры фильтра", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const q = parsed.data;
    const payload = await getStatsDashboard({
      mode: q.mode as StatsMode,
      period: q.period as StatsPeriod,
      from: q.from,
      to: q.to,
      pillar: q.pillar as PostType | "all",
      profile: q.profile,
      includeCalibration: q.includeCalibration === "1" || q.includeCalibration === "true",
    });

    return Response.json(payload);
  } catch (e) {
    console.error("[api/studio/stats/dashboard]", e);
    return Response.json({ error: "Не удалось загрузить статистику" }, { status: 500 });
  }
}
