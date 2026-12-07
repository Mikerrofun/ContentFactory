// Универсальный блок шага: статус (active — вращающийся border, done/error — зелёный,
// pending — серый) + пошаговое раскрытие + стоимость шага. Ошибка намеренно не красная:
// прогон с ошибкой не должен выглядеть как авария, статус читается по подписи «ошибка».
import type { ReactNode } from "react";
import type { StepId, StepStatus } from "../model/types";
import { formatCost, STEP_LABELS } from "../config";
import { CopyButton } from "./common/CopyButton";
import { cn } from "@/shared/lib/utils";

const STATUS_RING: Record<StepStatus, string> = {
  active: "border-blue-600 shadow-[0_0_0_1px_rgba(37,99,235,0.7)] animate-pulse",
  done: "border-emerald-700",
  error: "border-emerald-700",
  pending: "border-slate-800",
};

const STATUS_DOT: Record<StepStatus, string> = {
  active: "bg-blue-500",
  done: "bg-emerald-500",
  error: "bg-emerald-500",
  pending: "bg-slate-600",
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
  children,
}: {
  stepId: StepId;
  status: StepStatus;
  cost: number;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const clickable = status === "done" || status === "error";
  return (
    <div
      className={cn("rounded-xl border bg-slate-900/50 transition-colors", STATUS_RING[status])}
      data-step={stepId}
      data-clickable={clickable ? "true" : "false"}
    >
      <button
        type="button"
        onClick={clickable ? onToggle : undefined}
        className={cn(
          "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left",
          clickable ? "cursor-pointer" : "cursor-default",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT[status])} />
          <span className={cn("truncate text-sm font-medium", status === "pending" ? "text-slate-500" : "text-slate-100")}>
            {STEP_LABELS[stepId]}
          </span>
          <span className="text-[11px] text-slate-600">{STATUS_TEXT[status]}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="font-mono text-[11px] text-slate-500">{formatCost(cost)}</span>
          {clickable ? (
            <span className="text-xs text-slate-500" data-copy-skip>
              {expanded ? "▾" : "▸"}
            </span>
          ) : null}
        </span>
      </button>
      {expanded && clickable ? (
        <div className="border-t border-slate-800">
          <div className="flex items-center justify-end px-4 pt-3" data-copy-skip>
            <CopyButton />
          </div>
          {children}
        </div>
      ) : null}
    </div>
  );
}
