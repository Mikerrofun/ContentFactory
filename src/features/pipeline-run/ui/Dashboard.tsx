"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Feather, Trash2 } from "lucide-react";
import type { StepId } from "../model/types";
import { formatCost, sumStepCosts } from "../config";
import { downloadSnapshot } from "../lib/snapshot";
import {
  clearAll,
  getSnapshot,
  hydrateFromStorage,
  markRunningAsError,
  removeRun,
  subscribe,
  toggleExpanded,
} from "../model/store";
import { abortRun } from "../api/sse";
import { deleteRunRequest } from "../api/delete";
import { RunLauncher } from "./RunLauncher";
import { RunGrid } from "./RunGrid";
import { Badge } from "./common/Badge";

export function Dashboard() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const runs = Object.values(snapshot.runs).sort((a, b) => a.runId.localeCompare(b.runId));
  const totalCost = runs.reduce((acc, r) => acc + sumStepCosts(r.costs), 0);

  // Гидратация только на клиенте — иначе hydration mismatch.
  useEffect(() => {
    hydrateFromStorage();
  }, []);

  const [snapshotBusy, setSnapshotBusy] = useState(false);

  // Статичный HTML-снапшот: DOM + инлайн CSS, без JS.
  const handleSnapshot = async () => {
    setSnapshotBusy(true);
    try {
      await downloadSnapshot();
    } catch (e) {
      console.error("[pipeline-run] снапшот не собрался:", e);
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleRemove = (runId: string) => {
    const run = snapshot.runs[runId];
    if (run?.status === "running") abortRun(runId);
    void deleteRunRequest(runId);
    removeRun(runId);
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white shadow-sm"
            >
              <Feather size={18} strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-semibold leading-tight text-ink">
                ContentFactory <span className="font-normal text-ink-3">· Pipeline Run</span>
              </h1>
              <p className="text-[11px] leading-tight text-ink-3" data-snapshot-subtitle>
                Живой стрим шагов пайплайна (SSE) · снапшот в localStorage
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-baseline gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                итого стоимость
              </span>
              <span className="text-lg font-semibold tabular-nums leading-none text-primary">
                {formatCost(totalCost)}
              </span>
            </div>
            <Badge tone="neutral">{runs.length} прогонов</Badge>
            <button
              type="button"
              onClick={handleSnapshot}
              disabled={snapshotBusy || runs.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 shadow-sm transition-all duration-200 hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              title="Скачать один HTML-файл со всеми прогонами (без JS, только просмотр)"
              data-snapshot-hide
            >
              <Download size={13} strokeWidth={2} aria-hidden="true" />
              {snapshotBusy ? "Собираю…" : "Скачать снапшот"}
            </button>
            {runs.length > 0 ? (
              <button
                type="button"
                onClick={clearAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-3 shadow-sm transition-all duration-200 hover:border-error/40 hover:text-error"
                data-snapshot-hide
              >
                <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                Очистить всё
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 p-4 md:p-6">
        <RunLauncher onStreamClosed={() => markRunningAsError("поток закрыт (прогон прерван)")} />

        <RunGrid
          runs={runs}
          expanded={snapshot.expanded}
          onToggle={(runId: string, stepId: StepId) => toggleExpanded(runId, stepId)}
          onRemove={handleRemove}
        />
      </div>
    </div>
  );
}
