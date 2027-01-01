// SSE-клиент POST /api/pipeline/run; после каждого события забираем costs GET'ом,
// после validated — паспорт аналитика GET /api/validation (в событии его нет),
// по сигналу validation_step (status=done) — снимок analysis/checks из ValidationRun.
import type { SSEEvent, StartRunsInput } from "../model/types";
import { fetchRunCosts } from "./costs";
import { fetchValidationPassport, fetchValidationSnapshot, normalizeEntry } from "./validation";
import { setValidationAfterData } from "../model/store";
import { fetchRegeneration } from "./regeneration";
import { fetchPunctuation } from "./punctuation";
import { fetchDepletion } from "./depletion";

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

export function hasActiveStream(runId: string): boolean {
  return controllers.has(runId);
}

interface StartRunsHandlers {
  onEvent: (evt: SSEEvent) => void;
  onDone?: (runIds: string[]) => void;
  onError?: (message: string, runIds: string[]) => void;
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
  const startedRunIds = new Set<string>();
  let buffer = "";
  let closed = false;

  const onEvent = (evt: SSEEvent): void => {
    if (evt.type === "run_start") {
      startedRunIds.add(evt.runId);
      controllers.set(evt.runId, controller);
    }
    if (evt.type === "done" || evt.type === "error") controllers.delete(evt.runId);
    handlers.onEvent(evt);
    // Подтягиваем совмещённые costs (PipelineRun + ValidationRun) после шагов и завершённых подэтапов валидации.
    // validation_after живёт только в памяти (без записи в БД), поэтому refetch цен не нужен.
    if (
      evt.runId &&
      evt.runId !== "run" &&
      evt.type !== "validation_after" &&
      (evt.type !== "validation_step" || evt.status === "done" || evt.status === "error")
    ) {
      void fetchRunCosts(evt.runId);
    }
    // validation_step (done) — сигнал: перечитываем analysis/checks из БД.
    // При started/error статус карточки обновляется мгновенно из handlers.onEvent(evt).
    if (evt.type === "validation_step" && evt.status === "done" && evt.runId && evt.runId !== "run") {
      void fetchValidationSnapshot(evt.runId);
    }
    if (evt.type === "validated" && evt.hasPassport && evt.runId && evt.runId !== "run") {
      void fetchValidationPassport(evt.runId);
    }
    if (evt.type === "regenerated" && evt.runId && evt.runId !== "run") {
      void fetchRegeneration(evt.runId);
    }
    if (evt.type === "validation_after" && evt.status !== "started" && evt.runId && evt.runId !== "run") {
      const entry = normalizeEntry(
        { round: 2, model: evt.model, promptVersion: null, passport: evt.passport },
        evt.checks,
        evt.verdict,
        evt.summary,
        evt.costs,
      );
      if (entry) setValidationAfterData(evt.runId, entry);
    }
    if (evt.type === "punctuated" && evt.runId && evt.runId !== "run") {
      void fetchPunctuation(evt.runId);
    }
    if (evt.type === "depletion" && evt.runId && evt.runId !== "run") {
      void fetchDepletion(evt.runId);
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
        handlers.onError?.(`HTTP ${res.status}`, [...startedRunIds]);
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
      handlers.onDone?.([...startedRunIds]);
    } catch (e) {
      if (!closed) handlers.onError?.((e as Error).message, [...startedRunIds]);
    } finally {
      for (const id of startedRunIds) {
        if (controllers.get(id) === controller) controllers.delete(id);
      }
    }
  })();

  return {
    abort: () => {
      closed = true;
      controller.abort();
    },
  };
}
