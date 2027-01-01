// POST — SSE прогона(ов) с AbortController-таймаутом; GET ?id= — совмещённые costs (PipelineRun + ValidationRun); DELETE ?id=.
import { prisma } from "@/db/prisma";
import { runPipeline, type RunSource } from "@/features/pipeline";
import { PIPELINE_RUN_TIMEOUT_MS } from "@/features/pipeline/config/pipeline.config";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { runWithModelProfile, type ModelProfile } from "@/shared/lib/llm/model-profile-context";
import { isModelProfile } from "@/config/model-profiles";
import { runWithPromptCache } from "@/shared/lib/prompt-cache";
import { mergePipelineAndValidationCosts } from "@/shared/lib/costs";
import type { PipelineEvent, RunMode } from "@/features/pipeline/events";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { requireDevSession } from "@/shared/lib/auth/server";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];
const SOURCES: RunSource[] = ["dev", "cron", "calibration"];

interface RunRequest {
  mode?: RunMode;
  pillar?: Pillar;
  anchorIds?: string[];
  count?: number;
  modelProfile?: ModelProfile;
  source?: RunSource;
  doubleValidate?: boolean;
}

function clampCount(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 3;
  return Math.max(2, Math.min(3, Math.round(v)));
}

export async function POST(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  let body: RunRequest;
  try {
    body = (await req.json()) as RunRequest;
  } catch {
    return Response.json({ error: "Некорректный JSON" }, { status: 400 });
  }

  const mode: RunMode = body.mode && ["exact", "random", "batch"].includes(body.mode) ? body.mode : "exact";
  const modelProfile: ModelProfile = isModelProfile(body.modelProfile) ? body.modelProfile : "base";
  const source: RunSource = body.source && SOURCES.includes(body.source) ? body.source : "dev";
  const pillar = body.pillar as Pillar;
  if (!PILLARS.includes(pillar)) {
    return Response.json({ error: `pillar обязателен: ${PILLARS.join(" | ")}` }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const box: { closed: boolean; controller: ReadableStreamDefaultController<Uint8Array> | null } = {
    closed: false,
    controller: null,
  };

  const forward = (evt: PipelineEvent): void => {
    if (box.closed || !box.controller) return;
    try {
      box.controller.enqueue(encoder.encode(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`));
    } catch {
      box.closed = true;
    }
  };

  const close = (): void => {
    if (box.closed) return;
    box.closed = true;
    try {
      box.controller?.close();
    } catch {
      /* уже закрыт */
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      box.controller = controller;
    },
    cancel() {
      box.closed = true;
    },
  });

  void (async () => {
    // AbortController вместо Promise.race: при таймауте runPipeline получает сигнал, попадает в catch
    // и фиксирует status="failed", error="[lastStep] Превышен общий таймаут прогона" и durationMs.
    const runAbort = new AbortController();
    const timer = setTimeout(() => runAbort.abort(), PIPELINE_RUN_TIMEOUT_MS);
    try {
      const targets: Array<string | undefined> = [];
      if (mode === "batch") {
        const count = clampCount(body.count);
        for (let i = 0; i < count; i += 1) targets.push(await pickAnchorByPillar(pillar));
      } else if (mode === "exact") {
        targets.push(body.anchorIds?.[0]);
      } else {
        targets.push(undefined);
      }

      await runWithPromptCache(() =>
        Promise.allSettled(
          targets.map((anchorId) =>
            runWithModelProfile(modelProfile, () =>
              runPipeline(
                pillar,
                {
                  mode,
                  source,
                  modelProfile,
                  doubleValidate: body.doubleValidate === true,
                  signal: runAbort.signal,
                  onEvent: forward,
                },
                anchorId,
              ),
            ),
          ),
        ),
      );
    } catch (e) {
      forward({ type: "error", runId: "run", step: "run", message: (e as Error).message });
    } finally {
      clearTimeout(timer);
      close();
    }
  })();

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function GET(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id обязателен" }, { status: 400 });
  try {
    const [run, validation, depletion] = await Promise.all([
      prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } }),
      prisma.validationRun.findFirst({
        where: { pipelineRunId: id, targetKind: "generated" },
        orderBy: { createdAt: "desc" },
        select: { costs: true },
      }),
      prisma.depletionRun.findFirst({
        where: { pipelineRunId: id },
        orderBy: { createdAt: "desc" },
        select: { costs: true },
      }),
    ]);
    return Response.json({
      costs: mergePipelineAndValidationCosts(run?.costs, validation?.costs, depletion?.costs),
      detailedCosts: run?.costs ?? null,
      validationCosts: validation?.costs ?? null,
      depletionCosts: depletion?.costs ?? null,
    });
  } catch {
    return Response.json({ costs: {} });
  }
}

export async function DELETE(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id обязателен" }, { status: 400 });
  try {
    await prisma.pipelineRun.delete({ where: { id } });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: true });
  }
}
