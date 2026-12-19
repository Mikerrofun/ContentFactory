// Блок шага: статус + раскрытие + цена.
import type { ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight } from "lucide-react";
import type { StepId, StepStatus } from "../model/types";
import { formatCost, STEP_LABELS } from "../config";
import { DownloadButton } from "./common/DownloadButton";
import { DumpPayload } from "./common/DumpPayload";
import { cn } from "@/shared/lib/utils";

const STATUS_RING: Record<StepStatus, string> = {
  active: "border-primary/50 bg-primary-softer shadow-[0_0_0_3px_var(--ring)]",
  done: "border-line bg-surface",
  error: "border-error/35 bg-error-soft/40",
  pending: "border-line bg-surface-2/40",
};

const STATUS_DOT: Record<StepStatus, string> = {
  active: "bg-primary animate-pulse-dot",
  done: "bg-success",
  error: "bg-error",
  pending: "bg-line-strong",
};

const STATUS_TEXT: Record<StepStatus, string> = {
  active: "выполняется",
  done: "готово",
  error: "ошибка",
  pending: "ожидание",
};

export function StepBlock({
  stepId,
  status,
  cost,
  expanded,
  onToggle,
  expandableWhileActive = false,
  dumpText,
  children,
}: {
  stepId: StepId;
  status: StepStatus;
  cost: number | undefined;
  expanded: boolean;
  onToggle: () => void;
  // Validation можно раскрыть уже во время выполнения — видна живая лента подэтапов.
  expandableWhileActive?: boolean;
  // Полный дамп шага для скачивания (lib/run-dump.ts); без него кнопка читает DOM.
  dumpText?: string;
  children: ReactNode;
}) {
  const clickable =
    status === "done" || status === "error" || (expandableWhileActive && status === "active");
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border transition-all duration-300",
        STATUS_RING[status],
        clickable && "hover:border-line-strong hover:shadow-sm",
      )}
      data-step={stepId}
      data-clickable={clickable ? "true" : "false"}
    >
      {dumpText ? <DumpPayload kind="step" text={dumpText} /> : null}
      <button
        type="button"
        onClick={clickable ? onToggle : undefined}
        aria-expanded={clickable ? expanded : undefined}
        className={cn(
          "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left",
          clickable ? "cursor-pointer" : "cursor-default",
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT[status])} />
          <span
            className={cn(
              "truncate text-[13px] font-medium",
              status === "pending" ? "text-ink-3" : "text-ink",
            )}
          >
            {STEP_LABELS[stepId]}
          </span>
          <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">
            {STATUS_TEXT[status]}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-[11px] tabular-nums text-ink-2">{formatCost(cost)}</span>
          {clickable ? (
            <span
              className={cn(
                "text-ink-3 transition-transform duration-300",
                expanded && "rotate-90",
              )}
              data-copy-skip
            >
              <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          ) : null}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {expanded && clickable ? (
          <motion.div
            key="step-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="border-t border-line">
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.09, ease: "easeOut" }}
              >
                <div className="flex items-center justify-end px-4 pt-3" data-copy-skip>
                  <DownloadButton />
                </div>
                {children}
              </motion.div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
