"use client";
// AI-разбор двух прогонов: POST /api/compare → GLM 5.3 Flash.
// Сервер сам собирает полные дампы из БД (как «копировать карточку») и сравнивает.
import { useState } from "react";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { requestCompare } from "../../api/runs";

type CompareState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "done"; text: string };

export function AiCompareBlock({ aId, bId }: { aId: string; bId: string }) {
  const [state, setState] = useState<CompareState>({ phase: "idle" });

  const run = async () => {
    setState({ phase: "loading" });
    try {
      const text = await requestCompare(aId, bId);
      setState({ phase: "done", text });
    } catch (e) {
      setState({ phase: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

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
            <p className="text-xs text-ink-3">Полные дампы обоих прогонов (как «копировать карточку») → сравнение</p>
          </div>
        </div>
        {state.phase === "done" ? (
          <button
            type="button"
            onClick={run}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
          >
            <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
            Сравнить заново
          </button>
        ) : null}
      </div>

      <div className="px-5 py-4">
        {state.phase === "idle" ? (
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={run}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-200 hover:bg-primary-strong hover:shadow-md active:translate-y-px"
            >
              <Sparkles size={15} strokeWidth={2} aria-hidden="true" />
              Сравнить с GLM 5.3
            </button>
            <p className="max-w-md text-[11px] leading-relaxed text-ink-3">
              Отличия, что стало лучше/хуже, оценка текстов и метрик, итоговый вывод. Запрос может занять до 2 минут.
            </p>
          </div>
        ) : null}

        {state.phase === "loading" ? (
          <div className="flex items-center gap-3 py-2 text-sm text-ink-2" role="status" aria-live="polite">
            <Loader2 size={18} strokeWidth={2} className="animate-spin text-primary" aria-hidden="true" />
            <span>GLM 5.3 сравнивает прогоны…</span>
          </div>
        ) : null}

        {state.phase === "error" ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm text-error">Не удалось сравнить: {state.message}</p>
            <button
              type="button"
              onClick={run}
              className="rounded-lg border border-error/30 bg-error-soft px-3 py-1.5 text-xs font-medium text-error transition-colors hover:bg-error hover:text-white"
            >
              Повторить
            </button>
          </div>
        ) : null}

        {state.phase === "done" ? (
          <div>
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{state.text}</div>
            <p className="mt-4 border-t border-line pt-3 text-[10px] uppercase tracking-[0.08em] text-ink-3">
              Сгенерировано GLM 5.3 Flash · разбор носит рекомендательный характер
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
