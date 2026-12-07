// Дашборд: шапка (итоговая стоимость + очистка) + лаунчер + сетка прогонов.
"use client";
import { useEffect, useSyncExternalStore } from "react";
import type { StepId } from "../model/types";
import { formatCost } from "../config";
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
  const totalCost = runs.reduce((acc, r) => acc + r.totalCost, 0);

  // Гидратация снапшота из localStorage — только на клиенте, после монтирования
  // (иначе SSR и первый клиентский рендер разойдутся → hydration mismatch).
  useEffect(() => {
    hydrateFromStorage();
  }, []);

  const handleRemove = (runId: string) => {
    const run = snapshot.runs[runId];
    if (run?.status === "running") abortRun(runId);
    void deleteRunRequest(runId);
    removeRun(runId);
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">ContentFactory · Pipeline Run</h1>
          <p className="text-xs text-slate-500">
            Живой стрим шагов (SSE) · чёрно-синяя тема · снапшот в localStorage
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500">итого стоимость</span>
          <span className="font-mono text-lg text-emerald-300">{formatCost(totalCost)}</span>
          <Badge tone="neutral">{runs.length} прогонов</Badge>
          {runs.length > 0 ? (
            <button
              type="button"
              onClick={clearAll}
              className="rounded-md border border-slate-800 px-2.5 py-1 text-xs text-slate-500 hover:border-red-800 hover:text-red-400"
            >
              Очистить всё
            </button>
          ) : null}
        </div>
      </header>

      <RunLauncher onStreamClosed={() => markRunningAsError("поток закрыт (прогон прерван)")} />

      <RunGrid
        runs={runs}
        expanded={snapshot.expanded}
        onToggle={(runId: string, stepId: StepId) => toggleExpanded(runId, stepId)}
        onRemove={handleRemove}
      />
    </div>
  );
}