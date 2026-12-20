"use client";
// AI-разбор двух прогонов: POST /api/compare → GLM 5.3 Flash.
// Сервер сам собирает полные дампы из БД (как «копировать карточку») и сравнивает.
// Разбор сохраняется в localStorage (cf.compare.v1) — открывается в любой момент
// без повторного вызова GLM; «Сравнить заново» перезаписывает сохранённый.
import { useEffect, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { Loader2, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { requestCompare } from "../../api/runs";
import {
  getSnapshot,
  hydrateFromStorage,
  removeSavedCompare,
  saveCompare,
  selectSavedCompare,
  subscribe,
} from "../../model/compare-store";
import { formatRunDate } from "./db-status";

type LocalState =
  | { phase: "idle" }
  | { phase: "loading"; attempt: number; attempts: number }
  | { phase: "error"; message: string };

export function AiCompareBlock({ aId, bId }: { aId: string; bId: string }) {
  const savedMap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const saved = selectSavedCompare(savedMap, aId, bId);
  const [local, setLocal] = useState<LocalState>({ phase: "idle" });
  const [persistFailed, setPersistFailed] = useState(false);

  // Гидратация только на клиенте — иначе hydration mismatch.
  useEffect(() => {
    hydrateFromStorage();
  }, []);

  const run = async () => {
    setLocal({ phase: "loading", attempt: 1, attempts: 3 });
    try {
      const text = await requestCompare(aId, bId, {
        onAttempt: (attempt, attempts) => setLocal({ phase: "loading", attempt, attempts }),
      });
      const persisted = saveCompare(aId, bId, text);
      setPersistFailed(!persisted);
      setLocal({ phase: "idle" });
    } catch (e) {
      setLocal({ phase: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const removeSaved = () => {
    removeSavedCompare(aId, bId);
    setPersistFailed(false);
  };

  const loading = local.phase === "loading";
  const showDone = !loading && local.phase !== "error" && saved !== null;

  return (
    <section
      aria-label="AI-разбор сравнения"
      className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary"
          >
            <Sparkles size={19} strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold leading-tight text-ink">AI-разбор · GLM 5.3</h2>
            <p className="text-xs text-ink-3">Полные дампы обоих прогонов (как «скачать карточку») → сравнение</p>
          </div>
        </div>
        {showDone ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={removeSaved}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:border-error/40 hover:text-error"
              title="Удалить сохранённый разбор"
              aria-label="Удалить сохранённый разбор"
            >
              <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
              Удалить
            </button>
            <button
              type="button"
              onClick={run}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
            >
              <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
              Сравнить заново
            </button>
          </div>
        ) : null}
      </div>

      <div className="px-5 py-4">
        {local.phase === "idle" && !saved ? (
          <div className="flex flex-wrap items-center gap-4">
            <motion.button
              type="button"
              onClick={run}
              whileTap={{ scale: 0.97, y: 1 }}
              transition={{ type: "spring", stiffness: 500, damping: 32 }}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary shadow-sm transition-colors duration-200 hover:bg-primary-strong hover:shadow-md"
            >
              <Sparkles size={15} strokeWidth={2} aria-hidden="true" />
              Сравнить с GLM 5.3
            </motion.button>
            <p className="max-w-md text-[11px] leading-relaxed text-ink-3">
              Отличия, что стало лучше/хуже, оценка текстов и метрик, итоговый вывод. Запрос тяжёлый — при сбое
              повторим автоматически (до 3 попыток). Разбор сохранится в этом браузере.
            </p>
          </div>
        ) : null}

        {local.phase === "loading" ? (
          <div className="flex items-center gap-3 py-2 text-sm text-ink-2" role="status" aria-live="polite">
            <Loader2 size={18} strokeWidth={2} className="animate-spin text-primary" aria-hidden="true" />
            <span>
              GLM 5.3 сравнивает прогоны…
              <span className="ml-2 text-xs tabular-nums text-ink-3">
                Попытка {local.attempt} из {local.attempts}
              </span>
            </span>
          </div>
        ) : null}

        {local.phase === "error" ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm text-error">Не удалось сравнить: {local.message}</p>
            <button
              type="button"
              onClick={run}
              className="rounded-lg border border-error/30 bg-error-soft px-3 py-1.5 text-xs font-medium text-error transition-colors hover:bg-error hover:text-on-error"
            >
              Повторить
            </button>
            {saved ? (
              <button
                type="button"
                onClick={() => setLocal({ phase: "idle" })}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:text-ink"
              >
                Показать сохранённый
              </button>
            ) : null}
          </div>
        ) : null}

        {showDone && saved ? (
          <div className="animate-reveal">
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{saved.text}</div>
            <p className="mt-4 border-t border-line pt-3 text-[10px] uppercase tracking-[0.08em] text-ink-3">
              {persistFailed
                ? `${saved.model} · разбор не сохранён локально (localStorage недоступен)`
                : `Сохранено локально · ${saved.savedAt ? formatRunDate(saved.savedAt) : "без даты"} · ${saved.model}`}
              {" · разбор носит рекомендательный характер"}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
