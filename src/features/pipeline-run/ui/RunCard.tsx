"use client";

import { useState } from "react";
import type { ExpandedState, RunState, StepId } from "../model/types";
import { formatCost, MODE_LABELS, STEP_ORDER, sumStepCosts } from "../config";
import { expandRun } from "../model/store";
import { nextPaint } from "../lib/copy";
import { Badge } from "./common/Badge";
import { CopyButton } from "./common/CopyButton";
import { StepBlock } from "./StepBlock";
import { BundleBlock } from "./blocks/BundleBlock";
import { EvalBlock } from "./blocks/EvalBlock";
import { AssembledBlock } from "./blocks/AssembledBlock";
import { CleanedBlock } from "./blocks/CleanedBlock";
import { DraftsBlock } from "./blocks/DraftsBlock";
import { JudgeBlock } from "./blocks/JudgeBlock";
import { TitleBlock } from "./blocks/TitleBlock";
import { ValidationBlock } from "./blocks/ValidationBlock";
import { FinalBlock } from "./blocks/FinalBlock";

function renderBody(run: RunState, stepId: StepId) {
  switch (stepId) {
    case "bundle":
      return run.steps.bundle ? <BundleBlock data={run.steps.bundle} /> : null;
    case "eval":
      return run.steps.eval ? <EvalBlock data={run.steps.eval} /> : null;
    case "assembled":
      return run.steps.assembled ? <AssembledBlock data={run.steps.assembled} /> : null;
    case "cleaned":
      return run.steps.cleaned ? <CleanedBlock data={run.steps.cleaned} /> : null;
    case "drafts":
      return run.steps.drafts ? <DraftsBlock data={run.steps.drafts} /> : null;
    case "judge":
      return run.steps.judge ? <JudgeBlock data={run.steps.judge} /> : null;
    case "title":
      return run.steps.title ? <TitleBlock data={run.steps.title} /> : null;
    case "validation":
      return run.steps.validation ? (
        <ValidationBlock data={run.steps.validation} totalCost={run.costs?.validation} />
      ) : null;
    case "final":
      return run.steps.final ? <FinalBlock data={run.steps.final} /> : null;
    default:
      return null;
  }
}

function stepCost(run: RunState, stepId: StepId): number | undefined {
  // costs может отсутствовать у прогонов из старого снапшота localStorage.
  return run.costs?.[stepId as keyof RunState["costs"]];
}

const RUN_STATUS: Record<RunState["status"], { tone: "blue" | "green" | "red"; label: string }> = {
  running: { tone: "blue", label: "выполняется" },
  done: { tone: "green", label: "готово" },
  error: { tone: "green", label: "ошибка" },
};

// Сворачиваемая ошибка: крестик прячется в снапшоте (data-snapshot-hide).
function ErrorBanner({ message }: { message: string }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div className="flex items-start justify-between gap-2 border-b border-slate-800 bg-emerald-950/30 px-4 py-2 text-xs text-emerald-300">
      <span className="min-w-0 break-words">{message}</span>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="shrink-0 text-emerald-500/70 transition-colors hover:text-emerald-300"
        title="Свернуть ошибку"
        aria-label="Свернуть ошибку"
        data-snapshot-hide
      >
        ✕
      </button>
    </div>
  );
}

export function RunCard({
  run,
  expanded,
  onToggle,
  onRemove,
}: {
  run: RunState;
  expanded: ExpandedState;
  onToggle: (stepId: StepId) => void;
  onRemove: () => void;
}) {
  const runExp = expanded[run.runId] ?? {};
  const st = RUN_STATUS[run.status];

  // Копирование карточки: раскрыть всё → перерисовка → restore.
  const prepareCardCopy = async () => {
    const restore = expandRun(run.runId);
    await nextPaint();
    return restore;
  };

  return (
    <div
      data-run={run.runId}
      className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/40 shadow-xl shadow-black/40"
    >
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-mono text-sm text-slate-200">{run.runId}</span>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{MODE_LABELS[run.mode] ?? run.mode}</Badge>
            <Badge tone="blue">{run.pillar}</Badge>
            <Badge tone="neutral">{run.anchorId ?? "—"}</Badge>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className="font-mono text-sm text-emerald-300">{formatCost(sumStepCosts(run.costs))}</span>
          <div className="flex items-center gap-2">
            <span data-copy-skip>
              <CopyButton
                target="[data-run]"
                label="копировать карточку"
                ariaLabel="Скопировать весь текст карточки"
                prepare={prepareCardCopy}
              />
            </span>
            <button
              type="button"
              onClick={onRemove}
              className="text-[11px] text-slate-600 hover:text-red-400"
              title="Убрать карточку"
              data-snapshot-hide
            >
              ✕
            </button>
          </div>
        </div>
      </div>

      {run.error ? <ErrorBanner message={run.error} /> : null}

      <div className="space-y-2 p-3">
        {STEP_ORDER.map((stepId) => (
          <StepBlock
            key={stepId}
            stepId={stepId}
            status={run.stepStatus[stepId]}
            cost={stepCost(run, stepId)}
            expanded={!!runExp[stepId]}
            onToggle={() => onToggle(stepId)}
          >
            {renderBody(run, stepId)}
          </StepBlock>
        ))}
      </div>
    </div>
  );
}
