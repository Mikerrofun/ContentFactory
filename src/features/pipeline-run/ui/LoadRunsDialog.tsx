"use client";
// Диалог «Загрузить из БД»: список сохранённых прогонов, выбор одного/нескольких/всех,
// подгрузка полного прогона GET /api/runs/[id] в карточки дашборда. Read-only:
// в БД ничего не пишет, загруженные карточки живут во фронтовом сторе.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, Database, Loader2, RefreshCw, X } from "lucide-react";
import type { RunState } from "../model/types";
import { fetchRunFromDb, fetchRunsList, type RunListItem } from "../api/runs";
import { runFromDbToLoaded } from "../model/from-db";
import { addLoadedRuns, getSnapshot, subscribe } from "../model/store";
import { formatCost, pluralizeRu, sumStepCosts } from "../config";
import { Badge } from "./common/Badge";
import { dbStatusMeta, formatDurationMs, formatRunDate } from "./compare/db-status";
import { cn } from "@/shared/lib/utils";

const MAX_PARALLEL = 3;

type Progress = { done: number; total: number };

export function LoadRunsDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const onScreenIds = new Set(Object.keys(snapshot.runs));

  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [listError, setListError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0 });
  const [loadErrors, setLoadErrors] = useState<Array<{ id: string; error: string }>>([]);

  // Закрытие по Escape и блокировка прокрутки фона, пока диалог открыт.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [loading, onClose]);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchRunsList({ signal: ctrl.signal })
      .then(({ runs: list, total: count }) => {
        if (ctrl.signal.aborted) return;
        setRuns(list);
        setTotal(count);
        setStatus("ready");
        setListError(null);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setStatus("error");
        setListError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [retry]);

  const reload = () => {
    setStatus("loading");
    setListError(null);
    setRetry((n) => n + 1);
  };

  const toggle = (id: string) => {
    if (loading) return;
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allSelected = runs.length > 0 && selected.length === runs.length;
  const toggleAll = () => {
    if (loading || status !== "ready") return;
    setSelected(allSelected ? [] : runs.map((r) => r.id));
  };

  const close = () => {
    if (!loading) onClose();
  };

  const loadSelected = async () => {
    if (loading || selected.length === 0) return;
    // Порядок как в списке (свежие сверху), а не в порядке кликов.
    const ids = runs.filter((r) => selected.includes(r.id)).map((r) => r.id);
    setLoading(true);
    setLoadErrors([]);
    setProgress({ done: 0, total: ids.length });

    const loaded: RunState[] = [];
    const errors: Array<{ id: string; error: string }> = [];
    let next = 0;
    let done = 0;

    const worker = async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= ids.length) return;
        const id = ids[index];
        try {
          const raw = await fetchRunFromDb(id);
          loaded.push(runFromDbToLoaded(raw));
        } catch (e) {
          errors.push({ id, error: e instanceof Error ? e.message : String(e) });
        }
        done += 1;
        setProgress({ done, total: ids.length });
      }
    };

    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, ids.length) }, () => worker()));

    if (loaded.length > 0) addLoadedRuns(loaded);
    setLoading(false);
    if (errors.length > 0) {
      setLoadErrors(errors);
      setSelected(errors.map((e) => e.id));
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={close}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
        className="animate-rise flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-[var(--shadow-lift)] outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line bg-primary-softer/60 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-base font-semibold leading-tight text-ink">
              Загрузить прогоны из БД
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
              выбери один, несколько или все — карточки появятся на экране с данными из БД
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            disabled={loading}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-sm transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            title="Закрыть"
            aria-label="Закрыть окно загрузки прогонов"
          >
            <X size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
          <p className="min-w-0 text-[11px] text-ink-3">
            {status === "ready"
              ? `Прогонов в БД: ${total}${total > runs.length ? ` · показано ${runs.length}` : ""}${selected.length > 0 ? ` · выбрано ${selected.length}` : ""}`
              : "Список прогонов из БД"}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={toggleAll}
              disabled={status !== "ready" || runs.length === 0 || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {allSelected ? "Снять выбор" : "Выбрать все"}
            </button>
            <button
              type="button"
              onClick={reload}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              title="Обновить список"
              aria-label="Обновить список прогонов"
            >
              <RefreshCw size={12} strokeWidth={2} aria-hidden="true" />
              Обновить
            </button>
          </div>
        </div>

        <div
          className="mx-5 max-h-[48vh] min-h-40 overflow-auto rounded-xl border border-line bg-surface-2/50"
          aria-busy={status === "loading"}
        >
          {status === "loading" ? (
            <div className="flex items-center justify-center gap-2 px-4 py-10 text-xs text-ink-3">
              <Loader2 size={14} strokeWidth={2} className="animate-spin" aria-hidden="true" />
              Загрузка списка из БД…
            </div>
          ) : status === "error" ? (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-10 text-xs text-error" role="alert">
              <span>Не удалось получить список: {listError ?? "неизвестная ошибка"}</span>
              <button
                type="button"
                onClick={reload}
                className="rounded-md border border-error/30 bg-error-soft px-2 py-1 text-[11px] font-medium text-error transition-colors hover:bg-error hover:text-on-error"
              >
                Повторить
              </button>
            </div>
          ) : runs.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-ink-3">В БД пока нет прогонов.</div>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map((run) => {
                const isSelected = selected.includes(run.id);
                const st = dbStatusMeta(run.status);
                const anchorLabel = run.anchor?.topic?.trim() ? run.anchor.topic : run.anchorId;
                const onScreen = onScreenIds.has(run.id);
                return (
                  <li key={run.id}>
                    <label
                      className={cn(
                        "flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors duration-150",
                        isSelected ? "bg-primary-soft/70" : "hover:bg-surface",
                        loading && "cursor-not-allowed opacity-60",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggle(run.id)}
                        disabled={loading}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40",
                          isSelected ? "border-primary bg-primary text-on-primary" : "border-line-strong bg-surface",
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
                          {run.source && run.source !== "dev" ? <Badge tone="violet">{run.source}</Badge> : null}
                          {run.modelProfile ? <Badge tone="neutral">{run.modelProfile}</Badge> : null}
                          {onScreen ? <Badge tone="neutral">на экране</Badge> : null}
                        </span>
                        {run.finalTitle?.trim() ? (
                          <span
                            className="mt-0.5 block truncate text-[11px] font-medium text-ink"
                            title={run.finalTitle}
                          >
                            {run.finalTitle}
                          </span>
                        ) : null}
                        <span className="mt-0.5 block truncate text-[11px] text-ink-2">
                          якорь: <span className="font-mono">{run.anchorId ?? "—"}</span>
                          {anchorLabel && anchorLabel !== run.anchorId ? ` · ${anchorLabel}` : ""}
                        </span>
                        {run.topic?.trim() && run.topic.trim() !== run.finalTitle?.trim() ? (
                          <span className="mt-0.5 block truncate text-[10px] text-ink-3" title={run.topic}>
                            {run.topic}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="text-[10px] tabular-nums text-ink-3">{formatRunDate(run.createdAt)}</span>
                        <span className="text-[11px] font-semibold tabular-nums text-primary">
                          {formatCost(sumStepCosts(run.costs as Partial<Record<string, number>> | null))}
                        </span>
                        {formatDurationMs(run.durationMs) ? (
                          <span className="text-[10px] tabular-nums text-ink-3">
                            {formatDurationMs(run.durationMs)}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {loadErrors.length > 0 ? (
          <div
            role="alert"
            className="mx-5 mt-3 rounded-xl border border-error/25 bg-error-soft px-3 py-2 text-[11px] leading-relaxed text-error"
          >
            <p className="font-semibold">
              Не загрузились {loadErrors.length} {pluralizeRu(loadErrors.length, ["прогон", "прогона", "прогонов"])} —
              остальные уже на экране, попробуй ещё раз:
            </p>
            <ul className="mt-1 space-y-0.5">
              {loadErrors.map((e) => (
                <li key={e.id} className="break-words">
                  <span className="font-mono">{e.id}</span> — {e.error}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-primary-softer/60 px-5 py-3.5">
          <p className="text-[11px] tabular-nums text-ink-3" aria-live="polite">
            {loading
              ? `Загружаю ${progress.done} из ${progress.total}…`
              : `Выбрано ${selected.length} из ${runs.length}`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={close}
              disabled={loading}
              className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={loadSelected}
              disabled={selected.length === 0 || loading}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary shadow-sm transition-colors duration-200 hover:bg-primary-strong hover:shadow-md disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? (
                <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
              ) : (
                <Database size={14} strokeWidth={2.2} aria-hidden="true" />
              )}
              {loading
                ? "Загружаю…"
                : `Загрузить${selected.length > 0 ? ` (${selected.length})` : ""}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
