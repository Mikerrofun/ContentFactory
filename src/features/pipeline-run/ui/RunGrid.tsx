// Сетка карточек прогонов (до 3).
"use client";
import { AnimatePresence, motion } from "motion/react";
import { Database, Inbox } from "lucide-react";
import type { ExpandedState, RunState, StepId } from "../model/types";
import { RunCard } from "./RunCard";

export function RunGrid({
  runs,
  expanded,
  onToggle,
  onRemove,
  onLoadRuns,
}: {
  runs: RunState[];
  expanded: ExpandedState;
  onToggle: (runId: string, stepId: StepId) => void;
  onRemove: (runId: string) => void;
  onLoadRuns?: () => void;
}) {
  if (runs.length === 0) {
    return (
      <div className="animate-rise flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-20 text-center">
        <div
          aria-hidden="true"
          className="flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-2 text-ink-3"
        >
          <Inbox size={26} strokeWidth={1.5} />
        </div>
        <div className="font-display text-lg font-semibold text-ink">Прогонов пока нет</div>
        <p className="max-w-md text-balance text-sm leading-relaxed text-ink-3">
          Запусти новый прогон или загрузи уже существующие из БД — карточки появятся здесь.
        </p>
        {onLoadRuns ? (
          <button
            type="button"
            onClick={onLoadRuns}
            className="mt-1 inline-flex items-center gap-2 rounded-xl border border-primary/30 bg-primary-soft px-4 py-2 text-sm font-semibold text-primary-strong shadow-sm transition-colors hover:border-primary/50 hover:bg-primary-soft/70"
            data-snapshot-hide
          >
            <Database size={15} strokeWidth={2} aria-hidden="true" />
            Загрузить существующие прогоны
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className={
        runs.length === 1
          ? "grid grid-cols-1 gap-4"
          : "grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3"
      }
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {runs.map((run) => (
          <motion.div
            key={run.runId}
            layout
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18, ease: "easeIn" } }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
            className="h-full"
          >
            <RunCard
              run={run}
              expanded={expanded}
              onToggle={(stepId) => onToggle(run.runId, stepId)}
              onRemove={() => onRemove(run.runId)}
            />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
