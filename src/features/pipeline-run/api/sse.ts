// SSE-клиент POST /api/pipeline/run; после каждого события забираем costs GET'ом,
// после validated — паспорт аналитика GET /api/validation (в событии его нет),
// по сигналу validation_step — прогресс подэтапов из ValidationRun.progress.
import type { SSEEvent, StartRunsInput } from "../model/types";
import { fetchRunCosts } from "./costs";
import { fetchValidationPassport, fetchValidationProgress } from "./validation";

export interface RunHandle {
  abort: () => void;
}


const controllers = new Map<string, AbortController>();

export function abortRun(runId: string): void {
  const c = controllers.get(runId);
  if (c) {
    controllers.delete(runId);
    c.abort();
  }
}

interface StartRunsHandlers {
  onEvent: (evt: SSEEvent) => void;
  onDone?: () => void;
  onError?: (message: string) => void;
}


function drain(buffer: string, onEvent: (evt: SSEEvent) => void): string {
  let rest = buffer;
  let sep = rest.indexOf("\n\n");
  while (sep >= 0) {
    const frame = rest.slice(0, sep);
    rest = rest.slice(sep + 2);
    const evt = parseFrame(frame);
    if (evt) onEvent(evt);
    sep = rest.indexOf("\n\n");
  }
  return rest;
}

function parseFrame(frame: string): SSEEvent | null {
  let data = "";
  for (const line of frame.split("\n")) {
    if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!data) return null;
  try {
    const parsed = JSON.parse(data) as SSEEvent;
    if (!parsed || typeof parsed.type !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function startRuns(input: StartRunsInput, handlers: StartRunsHandlers): RunHandle {
  const controller = new AbortController();
  let buffer = "";
  let closed = false;

  const onEvent = (evt: SSEEvent): void => {
    if (evt.type === "run_start") controllers.set(evt.runId, controller);
    if (evt.type === "done" || evt.type === "error") controllers.delete(evt.runId);
    handlers.onEvent(evt);
    // Цена validation пишется в PipelineRun.costs один раз в конце — на подэтапах не дёргаем GET.
    if (evt.type !== "validation_step" && evt.runId && evt.runId !== "run") void fetchRunCosts(evt.runId);
    // validation_step — сигнал: перечитываем ValidationRun.progress из БД.
    if (evt.type === "validation_step" && evt.runId && evt.runId !== "run") {
      void fetchValidationProgress(evt.runId);
    }
    // title завершает G6 и делает Validation активным — забираем стартовый снимок прогресса.
    if (evt.type === "title" && evt.runId && evt.runId !== "run") {
      void fetchValidationProgress(evt.runId);
    }
    if (evt.type === "validated" && evt.hasPassport && evt.runId && evt.runId !== "run") {
      void fetchValidationPassport(evt.runId);
    }
  };

  void (async () => {
    try {
      const res = await fetch("/api/pipeline/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        handlers.onError?.(`HTTP ${res.status}`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = drain(buffer, onEvent);
      }
      if (buffer.trim()) {
        const evt = parseFrame(buffer);
        if (evt) onEvent(evt);
      }
      handlers.onDone?.();
    } catch (e) {
      if (!closed) handlers.onError?.((e as Error).message);
    }
  })();

  return {
    abort: () => {
      closed = true;
      controller.abort();
    },
  };
}
