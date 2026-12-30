// Блок этапа Depletion: статус, извлечённые postFacts, таблица ядра (role, bodySim, avgFactSim,
// bodyBonus, plannedDelta, вердикты none/partial/full, cooldown), специи и расходы DepletionRun.costs.
"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type {
  DepletionData,
  DepletionLedgerEntryView,
} from "../../model/types";
import { formatCost } from "../../config";
import { Badge } from "../common/Badge";
import { cn } from "@/shared/lib/utils";

const TIER_TONE: Record<DepletionLedgerEntryView["plannedCooldownTier"], "neutral" | "blue" | "amber" | "red"> = {
  none: "neutral",
  soft: "blue",
  medium: "amber",
  high: "red",
};

const LEVEL_TONE: Record<"none" | "partial" | "full", "neutral" | "amber" | "red"> = {
  none: "neutral",
  partial: "amber",
  full: "red",
};

function formatDuration(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)} мс`;
  return `${(ms / 1000).toFixed(1)} с`;
}

function formatSim(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return v.toFixed(3);
}

function countVerdicts(entry: DepletionLedgerEntryView): { full: number; partial: number; none: number } {
  const facts = entry.factMatches?.facts ?? [];
  let full = 0;
  let partial = 0;
  let none = 0;
  for (const f of facts) {
    if (f.level === "full") full += 1;
    else if (f.level === "partial") partial += 1;
    else none += 1;
  }
  return { full, partial, none };
}

function CoreRow({ entry }: { entry: DepletionLedgerEntryView }) {
  const [open, setOpen] = useState(false);
  const verdicts = countVerdicts(entry);
  const facts = entry.factMatches?.facts ?? [];
  const bodyBonus = entry.plannedBodyBonus || entry.factMatches?.bodyBonus || 0;
  const cdDays = entry.plannedCooldownDays ?? 0;

  return (
    <div className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        onClick={() => facts.length > 0 && setOpen((prev) => !prev)}
        className={cn(
          "flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-xs",
          facts.length > 0 ? "cursor-pointer hover:bg-surface-2/40" : "cursor-default",
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {facts.length > 0 ? (
            <ChevronRight
              size={12}
              strokeWidth={2}
              className={cn("shrink-0 text-ink-3 transition-transform", open && "rotate-90")}
              aria-hidden="true"
            />
          ) : null}
          <Badge tone={entry.role === "anchor" ? "violet" : "blue"}>{entry.role}</Badge>
          <span className="font-mono font-semibold text-ink">{entry.chunkId}</span>
          <Badge tone={TIER_TONE[entry.plannedCooldownTier]}>
            {entry.plannedCooldownTier}
            {cdDays > 0 ? ` · ${cdDays}д` : ""}
          </Badge>
          {bodyBonus > 0 ? <Badge tone="amber">body +{bodyBonus.toFixed(2)}</Badge> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-ink-2">
          <span title="bodySim">body {formatSim(entry.factMatches?.bodySim ?? null)}</span>
          <span title="avgFactSim">avg {formatSim(entry.factMatches?.avgFactSim ?? null)}</span>
          <span title="вердикты: full / partial / none">
            <strong className="text-error">{verdicts.full}F</strong>/
            <strong className="text-warning">{verdicts.partial}P</strong>/
            <span className="text-ink-3">{verdicts.none}N</span>
          </span>
          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono font-semibold text-ink">
            Δ {entry.plannedDelta.toFixed(3)}
          </span>
        </div>
      </button>

      {open && facts.length > 0 ? (
        <div className="space-y-1 border-t border-line/80 bg-surface-2/30 px-3 py-2">
          {facts.map((f) => (
            <div
              key={f.index}
              className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] leading-relaxed"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="font-mono text-ink-3">#{f.index}</span>
                <Badge tone={LEVEL_TONE[f.level]}>{f.level}</Badge>
                <span className="font-mono text-[10px] text-ink-3">{f.decision}</span>
                {f.bestPostFact ? (
                  <span className="min-w-0 truncate text-ink-2" title={f.bestPostFact}>
                    {f.bestPostFact}
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">
                sim {formatSim(f.factSim)} · pair {f.pairScore.toFixed(3)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DepletionBlock({
  data,
  totalCost,
}: {
  data: DepletionData;
  totalCost?: number;
}) {
  const [showFacts, setShowFacts] = useState(false);
  const coreEntries = data.ledgerEntries.filter((e) => e.role === "anchor" || e.role === "donor");
  const spiceEntries = data.ledgerEntries.filter((e) => e.role === "spice");
  const durationLabel = formatDuration(data.durationMs);
  const subCosts = data.costs;
  const computedCost =
    totalCost ??
    ((subCosts.post_facts ?? 0) + (subCosts.embeddings ?? 0) + (subCosts.fact_judge ?? 0) || undefined);

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge tone={data.status === "done" ? "green" : "red"}>{data.status}</Badge>
          {data.target ? (
            <Badge tone={data.target === "cron" ? "violet" : "neutral"}>{data.target}</Badge>
          ) : null}
          <Badge tone="neutral">записей: {data.entriesCount || data.ledgerEntries.length}</Badge>
          {durationLabel ? <Badge tone="neutral">{durationLabel}</Badge> : null}
          {subCosts.post_facts !== undefined ? (
            <Badge tone="neutral">facts {formatCost(subCosts.post_facts)}</Badge>
          ) : null}
          {subCosts.embeddings !== undefined ? (
            <Badge tone="neutral">emb {formatCost(subCosts.embeddings)}</Badge>
          ) : null}
          {subCosts.fact_judge !== undefined ? (
            <Badge tone="neutral">judge {formatCost(subCosts.fact_judge)}</Badge>
          ) : null}
        </div>
        <span className="shrink-0 text-xs font-semibold tabular-nums text-primary">
          {formatCost(computedCost)}
        </span>
      </div>

      {data.status === "failed" ? (
        <div className="mx-4 rounded-lg border border-error/30 bg-error-soft/50 px-3 py-2 text-xs leading-relaxed text-error">
          {data.error ?? "Расчёт износа завершился с ошибкой."}
        </div>
      ) : null}

      {data.fetchState === "loading" && data.ledgerEntries.length === 0 ? (
        <div className="px-4 text-xs text-ink-3">Загрузка деталей расчёта износа…</div>
      ) : null}

      {data.fetchState === "error" && data.fetchError ? (
        <div className="px-4 text-xs text-warning">{data.fetchError}</div>
      ) : null}

      {data.postFacts.length > 0 ? (
        <div className="border-t border-line px-4 pt-2.5">
          <button
            type="button"
            onClick={() => setShowFacts((prev) => !prev)}
            className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3 transition-colors hover:text-ink-2"
          >
            <ChevronRight
              size={13}
              strokeWidth={2}
              className={cn("transition-transform", showFacts && "rotate-90")}
              aria-hidden="true"
            />
            Извлечённые факты поста ({data.postFacts.length})
          </button>
          {showFacts ? (
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-[11px] leading-relaxed text-ink-2">
              {data.postFacts.map((fact, idx) => (
                <li key={idx}>{fact}</li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}

      {coreEntries.length > 0 ? (
        <div className="space-y-2 px-4">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
            Ядро (case / knowledge) · {coreEntries.length}
          </div>
          <div className="space-y-1.5">
            {coreEntries.map((entry) => (
              <CoreRow key={entry.id} entry={entry} />
            ))}
          </div>
        </div>
      ) : null}

      {spiceEntries.length > 0 ? (
        <div className="space-y-1.5 border-t border-line px-4 pt-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
            Специи на cooldown (fact / swipe) · {spiceEntries.length}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {spiceEntries.map((entry) => (
              <span
                key={entry.id}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2/60 px-2 py-0.5 font-mono text-[11px] text-ink-2"
              >
                <span>{entry.chunkId}</span>
                <span className="text-ink-3">
                  {entry.plannedCooldownTier}
                  {entry.plannedCooldownDays ? ` ${entry.plannedCooldownDays}д` : ""}
                </span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
