"use client";
// Тело страницы /compare: шапка + AI-разбор + side-by-side двух прогонов из БД.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MotionConfig } from "motion/react";
import { ArrowLeft, GitCompareArrows } from "lucide-react";
import { fetchRunFromDb } from "../../api/runs";
import { runFromDbToCompare, type CompareRun } from "../../model/from-db";
import { CompareRunCard } from "./CompareRunCard";
import { AiCompareBlock } from "./AiCompareBlock";
import { ThemeToggle } from "@/shared/components/ThemeToggle";
import { MiniProfile } from "@/features/auth/ui/MiniProfile";

type LoadState =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; a: CompareRun; b: CompareRun };

export function CompareView() {
  const searchParams = useSearchParams();
  const aId = searchParams.get("a")?.trim() ?? "";
  const bId = searchParams.get("b")?.trim() ?? "";
  // Невалидные параметры — ошибка сразу при рендере, без эффекта.
  const paramsError =
    !aId || !bId
      ? "Не заданы id прогонов (нужны ?a=…&b=…)"
      : aId === bId
        ? "Выбран один и тот же прогон дважды — нужны два разных"
        : null;
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (paramsError) return;
    const ctrl = new AbortController();
    Promise.all([fetchRunFromDb(aId, { signal: ctrl.signal }), fetchRunFromDb(bId, { signal: ctrl.signal })])
      .then(([rawA, rawB]) => {
        if (ctrl.signal.aborted) return;
        setState({ phase: "ready", a: runFromDbToCompare(rawA), b: runFromDbToCompare(rawB) });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setState({ phase: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => ctrl.abort();
  }, [aId, bId, retry, paramsError]);

  const effectiveState: LoadState = paramsError ? { phase: "error", message: paramsError } : state;
  const reload = () => {
    setState({ phase: "loading" });
    setRetry((n) => n + 1);
  };

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-3 px-4 py-2.5 md:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Link
              href="/dev"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
              aria-label="Назад к прогонам"
              title="Назад к прогонам"
            >
              <ArrowLeft size={17} strokeWidth={2} aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate font-display text-base font-semibold leading-tight text-ink sm:text-lg">
                Сравнение прогонов <span className="hidden font-normal text-ink-3 sm:inline">· /dev/compare</span>
              </h1>
              <p className="hidden truncate text-[11px] leading-tight text-ink-3 sm:block">
                Side-by-side из БД · AI-разбор GLM 5.3
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden items-center gap-2 text-[11px] text-ink-3 lg:flex">
              <GitCompareArrows size={14} strokeWidth={2} aria-hidden="true" />
              <span className="max-w-[180px] truncate font-mono">{aId || "?"}</span>
              <span aria-hidden="true">↔</span>
              <span className="max-w-[180px] truncate font-mono">{bId || "?"}</span>
            </div>
            <MiniProfile contour="dev" />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 p-4 md:p-6">
        {effectiveState.phase === "loading" ? (
          <div className="grid gap-4 xl:grid-cols-2" aria-busy="true" aria-label="Загрузка прогонов">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="h-96 animate-pulse rounded-2xl border border-line bg-surface-2/60"
              />
            ))}
          </div>
        ) : null}

        {effectiveState.phase === "error" ? (
          <div
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border border-error/30 bg-error-soft/40 px-6 py-8 text-center"
          >
            <p className="text-sm font-medium text-error">Не удалось загрузить прогоны</p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{effectiveState.message}</p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={reload}
                className="rounded-lg border border-error/30 bg-error-soft px-3 py-1.5 text-xs font-medium text-error transition-colors hover:bg-error hover:text-on-error"
              >
                Повторить
              </button>
              <Link
                href="/dev"
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:text-ink"
              >
                К прогонам
              </Link>
            </div>
          </div>
        ) : null}

        {effectiveState.phase === "ready" ? (
          <>
            <AiCompareBlock aId={aId} bId={bId} />
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <CompareRunCard run={effectiveState.a} label="A" />
              <CompareRunCard run={effectiveState.b} label="B" />
            </div>
          </>
        ) : null}
      </div>
    </div>
    </MotionConfig>
  );
}
