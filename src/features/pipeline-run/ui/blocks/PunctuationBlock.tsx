// Блок этапа Punctuation: бейджи статуса/оценки/мета в шапке, список применённых Span-Edit правок
// и свёрнутый блок отклонённых гвардами правок для диагностики.
"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type {
  PunctuationCategoryView,
  PunctuationData,
  PunctuationEditView,
  PunctuationStatus,
} from "../../model/types";
import { formatCost } from "../../config";
import { Badge } from "../common/Badge";
import { cn } from "@/shared/lib/utils";

const STATUS_TONE: Record<PunctuationStatus, "green" | "blue" | "red"> = {
  done: "green",
  clean: "blue",
  failed: "red",
};

const CATEGORY_TONE: Record<PunctuationCategoryView, "amber" | "red" | "neutral"> = {
  punctuation: "amber",
  orthography: "red",
  typography: "neutral",
};

function formatDuration(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)} мс`;
  return `${(ms / 1000).toFixed(1)} с`;
}

function EditCard({ edit, muted = false }: { edit: PunctuationEditView; muted?: boolean }) {
  return (
    <div
      className={cn(
        "space-y-1.5 rounded-lg border px-3 py-2 text-xs",
        muted ? "border-line/70 bg-surface-2/40 opacity-80" : "border-line bg-surface",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral" className="font-mono">
          {edit.paragraph}
        </Badge>
        <Badge tone={CATEGORY_TONE[edit.category]}>{edit.category}</Badge>
        <Badge tone={edit.source === "rule" ? "neutral" : "violet"}>{edit.source}</Badge>
        {edit.rejectReason ? <Badge tone="red">отклонено: {edit.rejectReason}</Badge> : null}
      </div>
      <div className="flex flex-col gap-1 font-mono text-[11px] leading-relaxed sm:flex-row sm:items-baseline sm:gap-2">
        <span className="rounded bg-error-soft/60 px-1.5 py-0.5 text-error line-through break-words">
          {edit.find || "∅"}
        </span>
        <span aria-hidden="true" className="hidden text-ink-3 sm:inline">
          →
        </span>
        <span className="rounded bg-success-soft/60 px-1.5 py-0.5 text-success break-words">
          {edit.replace || "∅"}
        </span>
      </div>
      <p className="text-[11px] leading-relaxed text-ink-2">{edit.reason}</p>
    </div>
  );
}

export function PunctuationBlock({
  data,
  totalCost,
}: {
  data: PunctuationData;
  totalCost?: number;
}) {
  const [showRejected, setShowRejected] = useState(false);
  const allEdits = data.diff?.edits ?? [];
  const appliedEdits = allEdits.filter((e) => e.status === "applied");
  const rejectedEdits = allEdits.filter((e) => e.status === "rejected");
  const durationLabel = formatDuration(data.durationMs);
  const displayCost = totalCost ?? data.cost;

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge tone={STATUS_TONE[data.status]}>{data.status}</Badge>
          {data.score !== null ? <Badge tone="green">score {data.score.toFixed(2)}</Badge> : null}
          <Badge tone={data.errorCount > 0 ? "amber" : "neutral"}>ошибок: {data.errorCount}</Badge>
          {data.diff && data.diff.summary.rejected > 0 ? (
            <Badge tone="neutral">отклонено гвардом: {data.diff.summary.rejected}</Badge>
          ) : null}
          {durationLabel ? <Badge tone="neutral">{durationLabel}</Badge> : null}
          {data.model ? <Badge tone="blue">{data.model}</Badge> : null}
          {data.promptVersion ? <Badge tone="violet">v{data.promptVersion}</Badge> : null}
        </div>
        <span className="shrink-0 text-xs font-semibold tabular-nums text-primary">
          {formatCost(displayCost)}
        </span>
      </div>

      {data.status === "failed" ? (
        <div className="mx-4 rounded-lg border border-error/30 bg-error-soft/50 px-3 py-2 text-xs leading-relaxed text-error">
          {data.error ? `${data.error}. ` : ""}Выполнен откат на исходный текст без потери прогона.
        </div>
      ) : null}

      {data.status === "clean" ? (
        <div className="px-4 text-xs text-ink-3">Ошибок не найдено. Текст прошёл без изменений.</div>
      ) : null}

      {appliedEdits.length > 0 ? (
        <div className="space-y-2 px-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
            <span className="font-semibold uppercase tracking-[0.08em]">Применённые правки</span>
            <span className="tabular-nums">({appliedEdits.length})</span>
            {data.diff ? (
              <span className="rounded bg-surface-2 px-1.5 py-0.5 tabular-nums text-ink-2">
                punct: {data.diff.summary.byCategory.punctuation} · ortho:{" "}
                {data.diff.summary.byCategory.orthography} · typo:{" "}
                {data.diff.summary.byCategory.typography}
              </span>
            ) : null}
          </div>
          <div className="space-y-2">
            {appliedEdits.map((edit, idx) => (
              <EditCard key={`${edit.paragraph}-${edit.source}-${idx}`} edit={edit} />
            ))}
          </div>
        </div>
      ) : null}

      {rejectedEdits.length > 0 ? (
        <div className="border-t border-line px-4 pt-2.5">
          <button
            type="button"
            onClick={() => setShowRejected((prev) => !prev)}
            className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3 transition-colors hover:text-ink-2"
          >
            <ChevronRight
              size={13}
              strokeWidth={2}
              className={cn("transition-transform", showRejected && "rotate-90")}
              aria-hidden="true"
            />
            Отклонённые гвардами правки ({rejectedEdits.length})
          </button>
          {showRejected ? (
            <div className="mt-2 space-y-2">
              {rejectedEdits.map((edit, idx) => (
                <EditCard key={`rej-${edit.paragraph}-${idx}`} edit={edit} muted />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
