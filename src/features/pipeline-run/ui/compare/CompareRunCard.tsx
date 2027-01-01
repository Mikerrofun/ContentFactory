"use client";
// Карточка прогона из БД для /compare: те же блоки шагов, что и в живом дашборде,
// но с локальным состоянием раскрытия (стор/localStorage не трогаем).
import { useState } from "react";
import type { StepId } from "../../model/types";
import type { CompareRun } from "../../model/from-db";
import { formatCost, STEP_ORDER, sumStepCosts } from "../../config";
import { nextPaint } from "../../lib/download";
import { Badge } from "../common/Badge";
import { DownloadButton } from "../common/DownloadButton";
import { StepBlock } from "../StepBlock";
import { BundleBlock } from "../blocks/BundleBlock";
import { EvalBlock } from "../blocks/EvalBlock";
import { AssembledBlock } from "../blocks/AssembledBlock";
import { DraftsBlock } from "../blocks/DraftsBlock";
import { JudgeBlock } from "../blocks/JudgeBlock";
import { TitleBlock } from "../blocks/TitleBlock";
import { ValidationBlock } from "../blocks/ValidationBlock";
import { RegenerationBlock } from "../blocks/RegenerationBlock";
import { PunctuationBlock } from "../blocks/PunctuationBlock";
import { FinalBlock } from "../blocks/FinalBlock";
import { DepletionBlock } from "../blocks/DepletionBlock";
import { CleanedFromDbBlock } from "./CleanedFromDbBlock";
import { dbStatusMeta, formatRunDate } from "./db-status";
import { cn } from "@/shared/lib/utils";

function renderBody(run: CompareRun, stepId: StepId) {
  const { state } = run;
  switch (stepId) {
    case "bundle":
      return state.steps.bundle ? <BundleBlock data={state.steps.bundle} /> : null;
    case "eval":
      return state.steps.eval ? <EvalBlock data={state.steps.eval} /> : null;
    case "assembled":
      return state.steps.assembled ? <AssembledBlock data={state.steps.assembled} /> : null;
    case "cleaned":
      return <CleanedFromDbBlock promptDraft={run.promptDraft} prompt={run.prompt} />;
    case "drafts":
      return state.steps.drafts ? <DraftsBlock data={state.steps.drafts} /> : null;
    case "judge":
      return state.steps.judge ? <JudgeBlock data={state.steps.judge} /> : null;
    case "title":
      return state.steps.title ? <TitleBlock data={state.steps.title} /> : null;
    case "validation":
      return state.steps.validation ? (
        <ValidationBlock data={state.steps.validation} totalCost={state.costs?.validation} />
      ) : null;
    case "regeneration":
      return state.steps.regeneration ? (
        <RegenerationBlock data={state.steps.regeneration} totalCost={state.costs?.regeneration} />
      ) : null;
    case "validation_after":
      return state.steps.validation_after ? (
        <ValidationBlock data={state.steps.validation_after} />
      ) : null;
    case "punctuation":
      return state.steps.punctuation ? (
        <PunctuationBlock data={state.steps.punctuation} totalCost={state.costs?.punctuation} />
      ) : null;
    case "final":
      return state.steps.final ? <FinalBlock data={state.steps.final} /> : null;
    case "depletion":
      return state.steps.depletion ? (
        <DepletionBlock data={state.steps.depletion} totalCost={state.costs?.depletion} />
      ) : null;
    default:
      return null;
  }
}

export function CompareRunCard({
  run,
  label,
  expandAll = false,
}: {
  run: CompareRun;
  label: "A" | "B";
  // Снапшот: рендерим все шаги сразу — в статике React не раскроет их по клику.
  expandAll?: boolean;
}) {
  const { state } = run;
  const [expanded, setExpanded] = useState<Record<StepId, boolean>>(() => {
    const init = {} as Record<StepId, boolean>;
    for (const stepId of STEP_ORDER) init[stepId] = expandAll || stepId === "final";
    return init;
  });
  const st = dbStatusMeta(run.dbStatus);
  const anchorLabel = run.anchor?.topic?.trim() ? run.anchor.topic : null;

  // Скачивание карточки: раскрыть всё → перерисовка → restore.
  const prepareCardCopy = async () => {
    const prev = expanded;
    const all = {} as Record<StepId, boolean>;
    for (const stepId of STEP_ORDER) all[stepId] = true;
    setExpanded(all);
    await nextPaint();
    return () => setExpanded(prev);
  };

  return (
    <div
      data-run={state.runId}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]"
    >
      <div className="border-b border-line bg-gradient-to-b from-primary-softer/80 to-transparent px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary text-[10px] font-bold text-on-primary"
              >
                {label}
              </span>
              <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)} />
              <span className="truncate font-mono text-[13px] font-semibold text-ink">{state.runId}</span>
              <Badge tone={st.tone}>{st.label}</Badge>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="blue">{state.pillar}</Badge>
              <Badge tone="neutral">{state.anchorId ?? "—"}</Badge>
              <span className="text-[10px] tabular-nums text-ink-3">{formatRunDate(run.createdAt)}</span>
            </div>
            {anchorLabel ? (
              <p className="mt-1 truncate text-[11px] text-ink-3" title={anchorLabel}>
                якорь: {anchorLabel}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <div className="text-right">
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-ink-3">стоимость</div>
              <div className="text-base font-semibold tabular-nums leading-tight text-primary">
                {formatCost(sumStepCosts(state.costs))}
              </div>
            </div>
            <span data-copy-skip>
              <DownloadButton
                target={`[data-run="${state.runId}"]`}
                label="скачать карточку"
                ariaLabel="Скачать данные карточки файлом"
                prepare={prepareCardCopy}
              />
            </span>
          </div>
        </div>
      </div>

      {state.error ? (
        <div
          role="alert"
          className="border-b border-warning/25 bg-warning-soft px-4 py-2 text-xs leading-relaxed text-warning"
        >
          {state.error}
        </div>
      ) : null}

      <div className="space-y-2 p-3">
        {STEP_ORDER.map((stepId) => {
          if (stepId === "validation_after" && !state.steps.validation_after) return null;
          return (
            <StepBlock
              key={stepId}
              stepId={stepId}
              status={state.stepStatus[stepId]}
              cost={state.costs?.[stepId as keyof typeof state.costs]}
              expanded={!!expanded[stepId]}
              onToggle={() => setExpanded((prev) => ({ ...prev, [stepId]: !prev[stepId] }))}
            >
              {renderBody(run, stepId)}
            </StepBlock>
          );
        })}
      </div>
    </div>
  );
}
