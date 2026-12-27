// GET /api/studio/stats/runs — пагинированный реестр прогонов с фильтрами под активный режим.
import { z } from "zod";
import {
  listStatisticsRuns,
  RUNS_PAGE_DEFAULT_LIMIT,
  RUNS_PAGE_MAX_LIMIT,
  STATS_MODES,
  STATS_PERIODS,
  type StatsMode,
  type StatsPeriod,
} from "@/features/statistics";
import { isValidErrorCode, type ErrorCode } from "@/shared/lib/error-codes";
import type { PostType, RunStatus } from "@/generated/prisma/client";
import { requireStudioSession } from "@/shared/lib/auth/server";

const querySchema = z.object({
  mode: z.enum(STATS_MODES).default("cron"),
  period: z.enum(STATS_PERIODS).default("7d"),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  pillar: z.enum(["all", "proof", "method", "trust", "human"]).default("all"),
  profile: z.string().min(1).max(64).default("all"),
  includeCalibration: z.enum(["0", "1", "true", "false"]).optional(),
  status: z.enum(["all", "pending", "retrieved", "evaluated", "generated", "failed"]).default("all"),
  errorCode: z.string().default("all"),
  promptConfigHash: z.string().max(64).optional(),
  search: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(RUNS_PAGE_MAX_LIMIT).default(RUNS_PAGE_DEFAULT_LIMIT),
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
      status: sp.get("status") ?? undefined,
      errorCode: sp.get("errorCode") || undefined,
      promptConfigHash: sp.get("promptConfigHash") || undefined,
      search: sp.get("search") || undefined,
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      return Response.json(
        { error: "Некорректные параметры реестра прогонов", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const q = parsed.data;
    const errorCode: ErrorCode | "all" =
      q.errorCode !== "all" && isValidErrorCode(q.errorCode) ? q.errorCode : "all";

    const payload = await listStatisticsRuns({
      mode: q.mode as StatsMode,
      period: q.period as StatsPeriod,
      from: q.from,
      to: q.to,
      pillar: q.pillar as PostType | "all",
      profile: q.profile,
      includeCalibration: q.includeCalibration === "1" || q.includeCalibration === "true",
      status: q.status as RunStatus | "all",
      errorCode,
      promptConfigHash: q.promptConfigHash,
      search: q.search,
      page: q.page,
      limit: q.limit,
    });

    return Response.json(payload);
  } catch (e) {
    console.error("[api/studio/stats/runs]", e);
    return Response.json({ error: "Не удалось загрузить реестр прогонов" }, { status: 500 });
  }
}
