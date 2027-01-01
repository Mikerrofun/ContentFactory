"use client";

import { useState } from "react";
import { ChevronRight, Info, X } from "lucide-react";
import type { ExpandedState, LoadedRunMeta, RunState, StepId } from "../model/types";
import { formatCost, MODE_LABELS, STEP_ORDER, sumStepCosts } from "../config";
import { expandRun } from "../model/store";
import { emptyValidationData } from "../model/validation-steps";
import { nextPaint } from "../lib/download";
import { Badge } from "./common/Badge";
import { DownloadButton } from "./common/DownloadButton";
import { StepBlock } from "./StepBlock";
import { BundleBlock } from "./blocks/BundleBlock";
import { EvalBlock } from "./blocks/EvalBlock";
import { AssembledBlock } from "./blocks/AssembledBlock";
import { CleanedBlock } from "./blocks/CleanedBlock";
import { DraftsBlock } from "./blocks/DraftsBlock";
import { JudgeBlock } from "./blocks/JudgeBlock";
import { TitleBlock } from "./blocks/TitleBlock";
import { ValidationBlock } from "./blocks/ValidationBlock";
import { RegenerationBlock } from "./blocks/RegenerationBlock";
import { PunctuationBlock } from "./blocks/PunctuationBlock";
import { FinalBlock } from "./blocks/FinalBlock";
import { DepletionBlock } from "./blocks/DepletionBlock";
import { CleanedFromDbBlock } from "./compare/CleanedFromDbBlock";
import { dbStatusMeta, formatDurationMs, formatRunDate } from "./compare/db-status";

function renderBody(run: RunState, stepId: StepId) {
  switch (stepId) {
    case "bundle":
      return run.steps.bundle ? <BundleBlock data={run.steps.bundle} /> : null;
    case "eval":
      return run.steps.eval ? <EvalBlock data={run.steps.eval} /> : null;
    case "assembled":
      return run.steps.assembled ? <AssembledBlock data={run.steps.assembled} /> : null;
    case "cleaned":
      // Живые diff-блоки cleaner имеют приоритет; у прогона из БД их нет — рисуем промпты G1/G2 из loadedFromDb.
      if (run.steps.cleaned) return <CleanedBlock data={run.steps.cleaned} />;
      if (run.loadedFromDb) {
        return (
          <CleanedFromDbBlock
            promptDraft={run.loadedFromDb.promptDraft}
            prompt={run.loadedFromDb.prompt}
          />
        );
      }
      return null;
    case "drafts":
      return run.steps.drafts ? <DraftsBlock data={run.steps.drafts} /> : null;
    case "judge":
      return run.steps.judge ? <JudgeBlock data={run.steps.judge} /> : null;
    case "title":
      return run.steps.title ? <TitleBlock data={run.steps.title} /> : null;
    case "validation":
      return run.steps.validation || run.stepStatus.validation === "active" ? (
        <ValidationBlock
          data={run.steps.validation ?? emptyValidationData()}
          totalCost={run.costs?.validation}
          active={run.stepStatus.validation === "active"}
        />
      ) : null;
    case "regeneration":
      return run.steps.regeneration ? (
        <RegenerationBlock data={run.steps.regeneration} totalCost={run.costs?.regeneration} />
      ) : null;
    case "validation_after":
      return run.steps.validation_after || run.stepStatus.validation_after === "active" ? (
        <ValidationBlock
          data={run.steps.validation_after ?? emptyValidationData()}
          active={run.stepStatus.validation_after === "active"}
        />
      ) : null;
    case "punctuation":
      return run.steps.punctuation ? (
        <PunctuationBlock data={run.steps.punctuation} totalCost={run.costs?.punctuation} />
      ) : null;
    case "final":
      return run.steps.final ? <FinalBlock data={run.steps.final} /> : null;
    case "depletion":
      return run.steps.depletion ? (
        <DepletionBlock data={run.steps.depletion} totalCost={run.costs?.depletion} />
      ) : null;
    default:
      return null;
  }
}

function stepCost(run: RunState, stepId: StepId): number | undefined {
  // costs может отсутствовать у прогонов из старого снапшота localStorage.
  return run.costs?.[stepId as keyof RunState["costs"]];
}

const RUN_STATUS: Record<RunState["status"], { tone: "blue" | "green" | "red"; label: string; dot: string }> = {
  running: { tone: "blue", label: "выполняется", dot: "bg-info" },
  done: { tone: "green", label: "готово", dot: "bg-success" },
  error: { tone: "red", label: "ошибка", dot: "bg-error" },
};

// Сворачиваемое уведомление об ошибке: крестик прячется в снапшоте (data-snapshot-hide).
function ErrorBanner({ message }: { message: string }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div
      role="alert"
      className="animate-reveal flex items-start justify-between gap-2 border-b border-warning/25 bg-warning-soft px-4 py-2 text-xs leading-relaxed text-warning"
    >
      <span className="flex min-w-0 items-start gap-2">
        <Info size={13} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{message}</span>
      </span>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="shrink-0 rounded p-0.5 text-warning/70 transition-colors hover:text-warning"
        title="Свернуть ошибку"
        aria-label="Свернуть ошибку"
        data-snapshot-hide
      >
        <X size={13} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

// Журнал ошибок шагов из PipelineRun.stepErrors — свёрнут, чтобы не шуметь в шапке.
function LoadedStepErrors({ errors }: { errors: LoadedRunMeta["stepErrors"] }) {
  return (
    <details className="border-b border-warning/25 bg-warning-soft/70">
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-2 text-[11px] font-medium text-warning">
        <ChevronRight size={12} strokeWidth={2} className="chev" aria-hidden="true" />
        журнал ошибок шагов · {errors.length}
      </summary>
      <ul className="max-h-52 space-y-1 overflow-auto px-4 pb-3 text-[11px] leading-relaxed text-ink-2">
        {errors.map((err, i) => (
          <li key={`${err.step}-${err.at}-${i}`} className="break-words">
            <span className="font-mono font-semibold text-ink">{err.step}</span>
            <span className={err.fatal ? "ml-1.5 text-error" : "ml-1.5 text-warning"}>
              {err.fatal ? "fatal" : "retry"}
            </span>
            {typeof err.attempts === "number" ? (
              <span className="ml-1.5 text-ink-3">· попыток: {err.attempts}</span>
            ) : null}
            <span className="block text-ink-2">{err.message}</span>
          </li>
        ))}
      </ul>
    </details>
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
  const loaded = run.loadedFromDb;
  // Для активного прогона (в т.ч. при авто-синхронизации после F5) показываем «выполняется»;
  // для завершённой/упавшей карточки из БД — статус из PipelineRun.status.
  const st = loaded && run.status !== "running" ? dbStatusMeta(loaded.dbStatus) : RUN_STATUS[run.status];

  // Скачивание карточки: раскрыть всё → перерисовка → restore.
  const prepareCardCopy = async () => {
    const restore = expandRun(run.runId);
    await nextPaint();
    return restore;
  };

  return (
    <div
      data-run={run.runId}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] transition-shadow duration-300 hover:shadow-[var(--shadow-lift)]"
    >
      <div className="border-b border-line bg-gradient-to-b from-primary-softer/80 to-transparent px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} />
              <span className="truncate font-mono text-[13px] font-semibold text-ink">{run.runId}</span>
              <Badge tone={st.tone}>{st.label}</Badge>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {loaded ? (
                <>
                  <Badge tone="blue">{run.pillar}</Badge>
                  <Badge tone="neutral">{run.anchorId ?? "—"}</Badge>
                  {loaded.source && loaded.source !== "dev" ? (
                    <Badge tone="violet">{loaded.source}</Badge>
                  ) : null}
                  {loaded.modelProfile ? <Badge tone="neutral">{loaded.modelProfile}</Badge> : null}
                  <span className="text-[10px] tabular-nums text-ink-3">
                    из БД · {formatRunDate(loaded.createdAt)}
                    {formatDurationMs(loaded.durationMs) ? ` · ${formatDurationMs(loaded.durationMs)}` : ""}
                  </span>
                </>
              ) : (
                <>
                  <Badge tone="neutral">{MODE_LABELS[run.mode] ?? run.mode}</Badge>
                  <Badge tone="blue">{run.pillar}</Badge>
                  <Badge tone="neutral">{run.anchorId ?? "—"}</Badge>
                </>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <div className="text-right">
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-ink-3">стоимость</div>
              <div className="text-base font-semibold tabular-nums leading-tight text-primary">
                {formatCost(sumStepCosts(run.costs))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span data-copy-skip>
                <DownloadButton
                  target="[data-run]"
                  label="скачать карточку"
                  ariaLabel="Скачать данные карточки файлом"
                  prepare={prepareCardCopy}
                />
              </span>
              <button
                type="button"
                onClick={onRemove}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-sm transition-colors duration-200 hover:border-error/40 hover:bg-error-soft hover:text-error"
                title="Убрать карточку с экрана (в БД прогон останется)"
                aria-label="Убрать карточку с экрана"
                data-snapshot-hide
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {run.error ? <ErrorBanner message={run.error} /> : null}
      {loaded?.stepErrors?.length ? <LoadedStepErrors errors={loaded.stepErrors} /> : null}

      <div className="space-y-2 p-3">
        {STEP_ORDER.map((stepId) => {
          if (stepId === "validation_after" && !run.steps.validation_after && run.stepStatus.validation_after === "pending") {
            return null;
          }
          return (
            <StepBlock
              key={stepId}
              stepId={stepId}
              status={run.stepStatus[stepId]}
              cost={stepCost(run, stepId)}
              expanded={!!runExp[stepId]}
              onToggle={() => onToggle(stepId)}
              expandableWhileActive={stepId === "validation" || stepId === "validation_after"}
            >
              {renderBody(run, stepId)}
            </StepBlock>
          );
        })}
      </div>
    </div>
  );
}
