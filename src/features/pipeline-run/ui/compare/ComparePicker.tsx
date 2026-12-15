"use client";
// Вкладка «Сравнение» в лаунчере: список прогонов из БД, выбор ровно двух,
// переход на /compare?a=…&b=…. Read-only: ничего не пишет в БД.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Check, GitCompareArrows, RefreshCw, Trash2 } from "lucide-react";
import { fetchRunsList, type RunListItem } from "../../api/runs";
import {
  getSnapshot,
  hydrateFromStorage,
  listSavedCompares,
  removeSavedCompare,
  subscribe,
  type SavedCompare,
} from "../../model/compare-store";
import { formatCost, sumStepCosts } from "../../config";
import { Badge } from "../common/Badge";
import { cn } from "@/shared/lib/utils";
import { dbStatusMeta, formatRunDate } from "./db-status";

const MAX_SELECTED = 2;

export function ComparePicker() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const savedMap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const saved = useMemo(() => listSavedCompares(savedMap), [savedMap]);

  // Гидратация только на клиенте — иначе hydration mismatch.
  useEffect(() => {
    hydrateFromStorage();
  }, []);

  const removeSaved = (entry: SavedCompare) => {
    removeSavedCompare(entry.aId, entry.bId);
  };

  const openSaved = (entry: SavedCompare) => {
    router.push(`/compare?a=${encodeURIComponent(entry.aId)}&b=${encodeURIComponent(entry.bId)}`);
  };

  useEffect(() => {
    const ctrl = new AbortController();
    fetchRunsList({ signal: ctrl.signal })
      .then((list) => {
        if (ctrl.signal.aborted) return;
        setRuns(list);
        setStatus("ready");
        setError(null);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setStatus("error");
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [retry]);

  const reload = () => {
    setStatus("loading");
    setError(null);
    setRetry((n) => n + 1);
  };

  const toggle = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_SELECTED) return prev; // уже выбрано два — сними один
      return [...prev, id];
    });
  };

  const ready = selected.length === MAX_SELECTED;
  const compare = () => {
    if (!ready) return;
    router.push(`/compare?a=${encodeURIComponent(selected[0])}&b=${encodeURIComponent(selected[1])}`);
  };

  return (
    <>
      <div className="space-y-3 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-ink-3">
            Все прогоны из БД · выбери два — откроется сравнение side-by-side с AI-разбором
          </p>
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
            title="Обновить список"
            aria-label="Обновить список прогонов"
          >
            <RefreshCw size={12} strokeWidth={2} aria-hidden="true" />
            Обновить
          </button>
        </div>

        <div
          className="max-h-72 overflow-auto rounded-xl border border-line bg-surface-2/50"
          aria-busy={status === "loading"}
        >
          {status === "loading" ? (
            <div className="px-4 py-6 text-center text-xs text-ink-3">Загрузка прогонов из БД…</div>
          ) : status === "error" ? (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-6 text-xs text-error" role="alert">
              <span>Не удалось загрузить прогоны: {error ?? "неизвестная ошибка"}</span>
              <button
                type="button"
                onClick={reload}
                className="rounded-md border border-error/30 bg-error-soft px-2 py-1 text-[11px] font-medium text-error transition-colors hover:bg-error hover:text-white"
              >
                Повторить
              </button>
            </div>
          ) : runs.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-ink-3">В БД пока нет прогонов.</div>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map((run) => {
                const isSelected = selected.includes(run.id);
                const disabled = !isSelected && selected.length >= MAX_SELECTED;
                const st = dbStatusMeta(run.status);
                const anchorLabel = run.anchor?.topic?.trim() ? run.anchor.topic : run.anchorId;
                return (
                  <li key={run.id}>
                    <button
                      type="button"
                      onClick={() => toggle(run.id)}
                      disabled={disabled}
                      aria-pressed={isSelected}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-150",
                        isSelected ? "bg-primary-soft/70" : "hover:bg-surface",
                        disabled && "cursor-not-allowed opacity-45",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                          isSelected ? "border-primary bg-primary text-white" : "border-line-strong bg-surface",
                        )}
                      >
                        {isSelected ? <Check size={11} strokeWidth={3} /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-mono text-[11px] font-semibold text-ink">{run.id}</span>
                          <Badge tone="blue">{run.type.toUpperCase()}</Badge>
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-3">
                            <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />
                            {st.label}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-ink-2">
                          якорь: <span className="font-mono">{run.anchorId ?? "—"}</span>
                          {anchorLabel && anchorLabel !== run.anchorId ? ` · ${anchorLabel}` : ""}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="text-[10px] tabular-nums text-ink-3">{formatRunDate(run.createdAt)}</span>
                        <span className="text-[11px] font-semibold tabular-nums text-primary">
                          {formatCost(sumStepCosts(run.costs as Partial<Record<string, number>> | null))}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="text-[11px] text-ink-3" aria-live="polite">
          {selected.length === 0
            ? "Ничего не выбрано"
            : selected.length === 1
              ? "Выбран 1 из 2 — выбери второй прогон"
              : "Выбрано 2 из 2"}
        </p>
      </div>

      {saved.length > 0 ? (
        <div className="border-t border-line px-5 py-3">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">
            Сохранённые разборы · {saved.length}
          </p>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-2/50">
            {saved.map((entry) => (
              <li key={`${entry.aId}::${entry.bId}`} className="flex items-center gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => openSaved(entry)}
                  className="min-w-0 flex-1 text-left transition-colors hover:text-primary"
                  title="Открыть сохранённый разбор"
                >
                  <span className="block truncate font-mono text-[11px] font-semibold text-ink">
                    {entry.aId} <span aria-hidden="true">↔</span> {entry.bId}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-ink-3">
                    {entry.savedAt ? formatRunDate(entry.savedAt) : "без даты"} · {entry.model}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => removeSaved(entry)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line text-ink-3 transition-colors hover:border-error/40 hover:text-error"
                  title="Удалить разбор"
                  aria-label={`Удалить разбор ${entry.aId} и ${entry.bId}`}
                >
                  <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-primary-softer/60 px-5 py-3">
        <button
          type="button"
          onClick={compare}
          disabled={!ready}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-200 hover:bg-primary-strong hover:shadow-md active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40"
        >
          <GitCompareArrows size={15} strokeWidth={2.2} aria-hidden="true" />
          Сравнить
        </button>
        <span className="text-[11px] text-ink-3">Откроется /compare — side-by-side + AI-разбор (GLM 5.3)</span>
      </div>
    </>
  );
}
