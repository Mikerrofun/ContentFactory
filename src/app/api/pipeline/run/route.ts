// POST — SSE прогона(ов); GET ?id= — {costs} из PipelineRun.costs; DELETE ?id= — удаление прогона.
import { prisma } from "@/db/prisma";
import { runPipeline } from "@/features/pipeline";
import { normalizeStepCosts } from "@/features/pipeline/lib/pipeline-run";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { runWithModelProfile, type ModelProfile } from "@/shared/lib/llm/model-profile-context";
import { isModelProfile } from "@/config/model-profiles";
import { runWithPromptCache } from "@/shared/lib/prompt-cache";
import type { PipelineEvent, RunMode } from "@/features/pipeline/events";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { requireDevSession } from "@/shared/lib/auth/server";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

// Кап стрима: всегда больше суммы внутренних дедлайнов
// (eval 5 + generation 20 + аналитик 20 мин — худший случай 45 мин, берём 60).
const RUN_TIMEOUT_MS = Number(process.env.PIPELINE_RUN_TIMEOUT_MS) || 60 * 60 * 1000;

interface RunRequest {
  mode?: RunMode;
  pillar?: Pillar;
  anchorIds?: string[];
  count?: number;
  modelProfile?: ModelProfile;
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
    try {
      const targets: Array<string | undefined> = [];
      if (mode === "batch") {
        const count = clampCount(body.count);
        for (let i = 0; i < count; i += 1) targets.push(await pickAnchorByPillar(pillar));
      } else if (mode === "exact") {
        targets.push(body.anchorIds?.[0]);
      } else {
        targets.push(undefined); // random → runPipeline сам выберет якорь
      }


      await Promise.race([
        runWithPromptCache(() =>
          Promise.allSettled(
            targets.map((anchorId) =>
              runWithModelProfile(modelProfile, () => runPipeline(pillar, { mode, onEvent: forward }, anchorId)),
            ),
          ),
        ),
        new Promise<void>((r) => setTimeout(r, RUN_TIMEOUT_MS)),
      ]);
    } catch (e) {
      forward({ type: "error", runId: "run", step: "run", message: (e as Error).message });
    } finally {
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
    const row = await prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } });
    return Response.json({ costs: normalizeStepCosts(row?.costs) });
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
    // Уже удалён/не найден — считаем успехом (идемпотентно).
    return Response.json({ ok: true });
  }
}
