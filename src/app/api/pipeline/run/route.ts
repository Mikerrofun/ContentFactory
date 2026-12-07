// POST /api/pipeline/run — SSE-стрим прогона(ов) пайплайна.
// Тело: { mode:"exact"|"random"|"batch", pillar, anchorIds?, count? }.
// 1–3 прогона (каждый = свой PipelineRun), мультиплекс по runId в одном стриме.
// События: event: <type>\ndata: <json>\n\n. БД/секреты — через существующий prisma/chatWithFallback.
// DELETE /api/pipeline/run?id=<runId> — удаляет прогон (каскад по FK) и его артефакты.
import { prisma } from "@/db/prisma";
import { runPipeline } from "@/features/pipeline";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import type { PipelineEvent, RunMode } from "@/features/pipeline/events";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

// Страховка: стрим закрывается максимум через столько мс, даже если прогон завис
// (например, LLM-судья G4/G5 не отвечает). Сам прогон продолжится в фоне и допишет БД;
// фронт по закрытию потока пометит незавершённые прогоны как error. Дефолт 30 мин —
// внешний лимит ВСЕГДА больше суммы внутренних (eval 5 мин + generation 20 мин = 25 мин),
// иначе стрим закроется раньше прогона и фронт покажет ложную ошибку. Переопределяется env.
const RUN_TIMEOUT_MS = Number(process.env.PIPELINE_RUN_TIMEOUT_MS) || 30 * 60 * 1000;

interface RunRequest {
  mode?: RunMode;
  pillar?: Pillar;
  anchorIds?: string[];
  count?: number;
}

function clampCount(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 3;
  return Math.max(2, Math.min(3, Math.round(v)));
}

export async function POST(req: Request) {
  let body: RunRequest;
  try {
    body = (await req.json()) as RunRequest;
  } catch {
    return Response.json({ error: "Некорректный JSON" }, { status: 400 });
  }

  const mode: RunMode = body.mode && ["exact", "random", "batch"].includes(body.mode) ? body.mode : "exact";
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

  // Запуск прогонов (параллельно) — не блокируем возврат Response.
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

      // Прогоны + жёсткий лимит времени: стрим не висит вечно.
      await Promise.race([
        Promise.allSettled(targets.map((anchorId) => runPipeline(pillar, { mode, onEvent: forward }, anchorId))),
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

// Удаление прогона и всех его артефактов (FK ON DELETE CASCADE по цепочке).
export async function DELETE(req: Request) {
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
