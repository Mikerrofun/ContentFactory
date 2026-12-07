// Сетка карточек прогонов (до 3).
import type { ExpandedState, RunState, StepId } from "../model/types";
import { RunCard } from "./RunCard";

export function RunGrid({
  runs,
  expanded,
  onToggle,
  onRemove,
}: {
  runs: RunState[];
  expanded: ExpandedState;
  onToggle: (runId: string, stepId: StepId) => void;
  onRemove: (runId: string) => void;
}) {
  if (runs.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-600">
        Запусти прогон — карточки появятся здесь и будут наполняться в реальном времени.
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3">
      {runs.map((run) => (
        <RunCard
          key={run.runId}
          run={run}
          expanded={expanded}
          onToggle={(stepId) => onToggle(run.runId, stepId)}
          onRemove={() => onRemove(run.runId)}
        />
      ))}
    </div>
  );
}