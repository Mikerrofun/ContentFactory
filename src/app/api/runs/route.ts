// GET /api/runs — список прогонов из БД с фильтрами и пагинацией (делегирует в features/statistics).
// Совмещает PipelineRun.costs + ValidationRun.costs и выполняет троттлированный Stale Sweep.
import { listPipelineRuns } from "@/features/statistics";
import type { PostType } from "@/generated/prisma/client";
import type { RunSource, RunStatus } from "@/features/pipeline/lib/pipeline-run";
import { requireDevSession } from "@/shared/lib/auth/server";

const SOURCES: readonly RunSource[] = ["dev", "cron", "calibration"];
const STATUSES: readonly RunStatus[] = ["pending", "retrieved", "evaluated", "generated", "failed"];
const PILLARS: readonly PostType[] = ["human", "proof", "method", "trust"];

function parseDate(raw: string | null): Date | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parseNonNegInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export async function GET(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  try {
    const sp = new URL(req.url).searchParams;
    const rawSource = sp.get("source");
    const rawStatus = sp.get("status");
    const rawPillar = sp.get("pillar")?.toLowerCase() ?? null;
    const modelProfile = sp.get("modelProfile") || undefined;

    const result = await listPipelineRuns({
      source: rawSource && SOURCES.includes(rawSource as RunSource) ? (rawSource as RunSource) : undefined,
      status: rawStatus && STATUSES.includes(rawStatus as RunStatus) ? (rawStatus as RunStatus) : undefined,
      pillar: rawPillar && PILLARS.includes(rawPillar as PostType) ? (rawPillar as PostType) : undefined,
      modelProfile,
      from: parseDate(sp.get("from")),
      to: parseDate(sp.get("to")),
      limit: parseNonNegInt(sp.get("limit")),
      offset: parseNonNegInt(sp.get("offset")),
    });

    return Response.json(result);
  } catch (e) {
    console.error("[api/runs]", e);
    return Response.json({ error: "БД недоступна" }, { status: 500 });
  }
}
