"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { MotionConfig, motion } from "motion/react";
import { Database, Download, Feather, Trash2 } from "lucide-react";
import type { StepId } from "../model/types";
import { formatCost, formatRunsCount, sumStepCosts } from "../config";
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
import {
  getSnapshot as getCompareSnapshot,
  hydrateFromStorage as hydrateCompares,
  listSavedCompares,
  subscribe as subscribeCompares,
} from "../model/compare-store";
import { abortRun } from "../api/sse";
import { RunLauncher } from "./RunLauncher";
import { RunGrid } from "./RunGrid";
import { LoadRunsDialog } from "./LoadRunsDialog";
import { Badge } from "./common/Badge";
import { ThemeToggle } from "@/shared/components/ThemeToggle";
import { MiniProfile } from "@/features/auth/ui/MiniProfile";

export function Dashboard() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const compareMap = useSyncExternalStore(subscribeCompares, getCompareSnapshot, getCompareSnapshot);
  const compareCount = listSavedCompares(compareMap).length;
  const runs = Object.values(snapshot.runs).sort((a, b) => a.runId.localeCompare(b.runId));
  const totalCost = runs.reduce((acc, r) => acc + sumStepCosts(r.costs), 0);

  // Гидратация только на клиенте — иначе hydration mismatch.
  useEffect(() => {
    hydrateFromStorage();
    hydrateCompares();
  }, []);

  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);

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

  // Закрытие карточки — только фронт: убираем из стора/localStorage, в БД прогон остаётся
  // (его всегда можно снова подгрузить кнопкой «Загрузить из БД»). У живого — рвём SSE.
  const handleRemove = (runId: string) => {
    const run = snapshot.runs[runId];
    if (run?.status === "running") abortRun(runId);
    removeRun(runId);
  };

  const handleClearAll = () => {
    for (const run of Object.values(snapshot.runs)) {
      if (run.status === "running") abortRun(run.runId);
    }
    clearAll();
  };

  const snapshotDisabled = snapshotBusy || (runs.length === 0 && compareCount === 0);

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 md:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary shadow-sm"
            >
              <Feather size={18} strokeWidth={1.8} />
            </div>
            <h1 className="min-w-0 truncate font-display text-base font-semibold leading-tight text-ink">
              ContentFactory <span className="hidden font-normal text-ink-3 sm:inline">· Dev Workbench</span>
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-baseline gap-1.5" title="Суммарная стоимость всех прогонов">
              <span className="hidden text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3 sm:inline">
                итого
              </span>
              <span className="text-[15px] font-semibold tabular-nums leading-none text-primary">
                {formatCost(totalCost)}
              </span>
            </div>
            <Badge tone="neutral" className="hidden sm:inline-flex">
              {formatRunsCount(runs.length)}
            </Badge>
            <MiniProfile contour="dev" />
            <ThemeToggle />
            <button
              type="button"
              onClick={() => setLoadOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-sm transition-all duration-200 hover:border-primary/40 hover:text-primary"
              title="Загрузить существующие прогоны из БД в карточки на экране"
              aria-label="Загрузить прогоны из БД"
              data-snapshot-hide
            >
              <Database size={13} strokeWidth={2} aria-hidden="true" />
              <span className="hidden sm:inline">Загрузить из БД</span>
            </button>
            <button
              type="button"
              onClick={handleSnapshot}
              disabled={snapshotDisabled}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-sm transition-all duration-200 hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              title="Скачать один HTML-файл со всеми прогонами и сохранёнными сравнениями (без JS, только просмотр)"
              aria-label="Скачать снапшот"
              data-snapshot-hide
            >
              <Download size={13} strokeWidth={2} aria-hidden="true" />
              <span className="hidden sm:inline">{snapshotBusy ? "Собираю…" : "Скачать снапшот"}</span>
            </button>
            {runs.length > 0 ? (
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-sm transition-all duration-200 hover:border-error/40 hover:text-error"
                title="Убрать все карточки с экрана (в БД прогоны останутся)"
                aria-label="Убрать все карточки с экрана"
                data-snapshot-hide
              >
                <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto w-full max-w-[1600px] flex-1 space-y-5 p-4 md:p-6"
      >
        <RunLauncher onStreamClosed={() => markRunningAsError("поток закрыт (прогон прерван)")} />

        <RunGrid
          runs={runs}
          expanded={snapshot.expanded}
          onToggle={(runId: string, stepId: StepId) => toggleExpanded(runId, stepId)}
          onRemove={handleRemove}
          onLoadRuns={() => setLoadOpen(true)}
        />
      </motion.div>

      {loadOpen ? <LoadRunsDialog onClose={() => setLoadOpen(false)} /> : null}
    </div>
    </MotionConfig>
  );
}
