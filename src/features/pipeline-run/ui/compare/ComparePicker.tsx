"use client";
// Вкладка «Сравнение» в лаунчере: список прогонов из БД, выбор ровно двух,
// переход на /dev/compare?a=…&b=…. Read-only: ничего не пишет в БД.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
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
    router.push(`/dev/compare?a=${encodeURIComponent(entry.aId)}&b=${encodeURIComponent(entry.bId)}`);
  };

  useEffect(() => {
    const ctrl = new AbortController();
    fetchRunsList({ signal: ctrl.signal })
      .then(({ runs: list }) => {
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
    router.push(`/dev/compare?a=${encodeURIComponent(selected[0])}&b=${encodeURIComponent(selected[1])}`);
  };

  return (
    <>
      <div className="space-y-3 px-5 py-5 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[11px] text-ink-3">Все прогоны из БД · выбери два</p>
          <button
            type="button"
            onClick={reload}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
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
                className="rounded-md border border-error/30 bg-error-soft px-2 py-1 text-[11px] font-medium text-error transition-colors hover:bg-error hover:text-on-error"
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
                    <motion.button
                      type="button"
                      onClick={() => toggle(run.id)}
                      disabled={disabled}
                      aria-pressed={isSelected}
                      whileTap={disabled ? undefined : { scale: 0.985 }}
                      transition={{ type: "spring", stiffness: 500, damping: 35 }}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-200",
                        isSelected ? "bg-primary-soft/70" : "hover:bg-surface",
                        disabled && "cursor-not-allowed opacity-45",
                      )}
                    >
                      <motion.span
                        aria-hidden="true"
                        animate={isSelected ? { scale: [1, 1.35, 1] } : { scale: 1 }}
                        transition={{ duration: 0.4, ease: "easeOut" }}
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-200",
                          isSelected ? "border-primary bg-primary text-on-primary" : "border-line-strong bg-surface",
                        )}
                      >
                        <AnimatePresence initial={false}>
                          {isSelected ? (
                            <motion.span
                              key="check"
                              initial={{ scale: 0, opacity: 0, rotate: -45 }}
                              animate={{ scale: 1, opacity: 1, rotate: 0 }}
                              exit={{ scale: 0, opacity: 0 }}
                              transition={{ type: "spring", stiffness: 600, damping: 28 }}
                              className="flex"
                            >
                              <Check size={11} strokeWidth={3} />
                            </motion.span>
                          ) : null}
                        </AnimatePresence>
                      </motion.span>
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
                    </motion.button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="text-[11px] tabular-nums text-ink-3" aria-live="polite">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={selected.length}
              initial={{ opacity: 0, y: 6, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.9 }}
              transition={{ type: "spring", stiffness: 500, damping: 32 }}
              className="inline-block"
            >
              {selected.length === 0
                ? "Выбрано 0 из 2"
                : selected.length === 1
                  ? "Выбрано 1 из 2 — выбери второй прогон"
                  : "Выбрано 2 из 2"}
            </motion.span>
          </AnimatePresence>
        </p>
      </div>

      {saved.length > 0 ? (
        <div className="border-t border-line px-5 py-4 md:px-6">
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

      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-primary-softer/60 px-5 py-3.5 md:px-6">
        <motion.button
          type="button"
          onClick={compare}
          disabled={!ready}
          whileTap={ready ? { scale: 0.97, y: 1 } : undefined}
          transition={{ type: "spring", stiffness: 500, damping: 32 }}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary shadow-sm transition-colors duration-200 hover:bg-primary-strong hover:shadow-md disabled:cursor-not-allowed disabled:opacity-40"
        >
          <GitCompareArrows size={15} strokeWidth={2.2} aria-hidden="true" />
          Сравнить
        </motion.button>
      </div>
    </>
  );
}
