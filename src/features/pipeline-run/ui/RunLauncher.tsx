// Лаунчер: режим (exact/random/batch), пиллар, список якорей (группы по pillar), запуск.
"use client";
import { useEffect, useRef, useState } from "react";
import type { AnchorsByPillar, Pillar, RunMode } from "../model/types";
import { MAX_RUNS, PILLAR_LEGEND } from "../config";
import { fetchAnchors } from "../api/anchors";
import { startRuns, type RunHandle } from "../api/sse";
import { upsert } from "../model/store";
import { Badge } from "./common/Badge";
import { cn } from "@/shared/lib/utils";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];
const MODES: Array<{ id: RunMode; label: string; hint: string }> = [
  { id: "exact", label: "Exact", hint: "по выбранному якорю" },
  { id: "random", label: "Random", hint: "случайный якорь по пиллару" },
  { id: "batch", label: "Batch", hint: "2–3 прогона параллельно" },
];

export function RunLauncher({ onStreamClosed }: { onStreamClosed?: () => void }) {
  const [mode, setMode] = useState<RunMode>("exact");
  const [pillar, setPillar] = useState<Pillar>("PROOF");
  const [anchors, setAnchors] = useState<AnchorsByPillar>({ PROOF: [], METHOD: [], TRUST: [], HUMAN: [] });
  const [anchorId, setAnchorId] = useState<string>("");
  const [count, setCount] = useState(3);
  const handles = useRef<RunHandle[]>([]);

  useEffect(() => {
    let alive = true;
    const ref = handles;
    fetchAnchors().then((a) => {
      if (alive) setAnchors(a);
    });
    return () => {
      alive = false;
      ref.current.forEach((h) => h.abort());
    };
  }, []);

  const list = anchors[pillar] ?? [];

  const start = () => {
    const input =
      mode === "batch"
        ? { mode, pillar, count }
        : mode === "exact"
          ? { mode, pillar, anchorIds: anchorId ? [anchorId] : undefined }
          : { mode, pillar };
    const handle = startRuns(input, {
      onEvent: upsert,
      onDone: () => onStreamClosed?.(),
      onError: (m) => {
        console.error("[pipeline-run]", m);
        onStreamClosed?.();
      },
    });
    handles.current.push(handle);
  };

  return (
    <div
      className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4 shadow-lg shadow-black/30"
      data-snapshot-hide
    >
      <div className="flex flex-wrap items-center gap-2">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm transition-colors",
              mode === m.id
                ? "border-blue-600 bg-blue-950/60 text-blue-200"
                : "border-slate-800 bg-slate-950/40 text-slate-400 hover:border-slate-700",
            )}
            title={m.hint}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs uppercase tracking-wide text-slate-600">пиллар</span>
        {PILLARS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setPillar(p);
              setAnchorId("");
            }}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors",
              pillar === p
                ? "bg-blue-950/70 text-blue-300 ring-blue-800"
                : "bg-slate-900/50 text-slate-500 ring-slate-800 hover:text-slate-300",
            )}
          >
            {p}
          </button>
        ))}
      </div>

      {mode === "exact" ? (
        <div className="mt-3">
          <div className="mb-1 flex items-center gap-2 text-xs text-slate-600">
            якорь
            <span className="text-[11px] text-slate-700">· {PILLAR_LEGEND[pillar].join(" / ")}</span>
          </div>
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-auto">
            {list.length === 0 ? (
              <span className="text-xs text-slate-600">Нет якорей (загрузка или БД пуста).</span>
            ) : (
              list.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAnchorId(a.id)}
                  className={cn(
                    "rounded-md px-2 py-1 text-left text-[11px] ring-1 ring-inset transition-colors",
                    anchorId === a.id
                      ? "bg-blue-950/70 text-blue-200 ring-blue-800"
                      : "bg-slate-950/40 text-slate-400 ring-slate-800 hover:text-slate-200",
                  )}
                  title={a.topic ?? a.id}
                >
                  <span className="font-mono">{a.id}</span>
                  <span className="ml-1 text-slate-600">· {a.type}</span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}

      {mode === "batch" ? (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-slate-600">прогонов</span>
          {[2, 3].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setCount(Math.min(n, MAX_RUNS))}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs ring-1 ring-inset",
                count === n
                  ? "bg-blue-950/70 text-blue-300 ring-blue-800"
                  : "bg-slate-900/50 text-slate-500 ring-slate-800",
              )}
            >
              {n}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={start}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-blue-950/50 transition-colors hover:bg-blue-500"
        >
          Запустить прогон
        </button>
        <Badge tone="neutral">до {MAX_RUNS} карточек · SSE</Badge>
      </div>
    </div>
  );
}
