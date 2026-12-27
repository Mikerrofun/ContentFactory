"use client";
// Секция #runs: пагинированный реестр прогонов с фильтрами на StudioSelect,
// анимированным предпросмотром finalBody и переходами в /dev и /dev/compare (для роли dev).
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink, Eye, Loader2, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ERROR_CATALOG, ERROR_CODES, type ErrorCode } from "@/shared/lib/error-codes";
import type { RunStatus } from "@/generated/prisma/client";
import { fetchRunPreview } from "../../../api/stats.api";
import { formatCents, formatDuration, formatUsd } from "../../../lib/format";
import {
  PILLAR_SHORT_LABELS,
  type StatsRunPreviewPayload,
  type StatsRunsFilterState,
  type StatsRunsPagePayload,
} from "../../../model/stats.types";
import { SectionTitle, StudioCard } from "../../common/StudioCard";
import { StudioSelect, type StudioSelectOption } from "../../common/StudioSelect";

const STATUS_BADGE: Record<string, string> = {
  generated: "bg-success-soft text-success",
  failed: "bg-error-soft text-error",
  pending: "bg-surface-2 text-ink-3",
  retrieved: "bg-info-soft text-info",
  evaluated: "bg-info-soft text-info",
};

const VERDICT_BADGE: Record<string, string> = {
  pass: "bg-success-soft text-success",
  warn: "bg-warning-soft text-warning",
  fail: "bg-error-soft text-error",
};

const STATUS_OPTIONS: ReadonlyArray<StudioSelectOption<"all" | RunStatus>> = [
  { value: "all", label: "Все статусы" },
  { value: "generated", label: "generated", hint: "Завершён успешно" },
  { value: "failed", label: "failed", hint: "Упал с ошибкой" },
  { value: "pending", label: "pending", hint: "В очереди / стартовал" },
  { value: "retrieved", label: "retrieved", hint: "Собран бандл" },
  { value: "evaluated", label: "evaluated", hint: "Пройден Eval" },
];

const ERROR_CODE_OPTIONS: ReadonlyArray<StudioSelectOption<"all" | ErrorCode>> = [
  { value: "all", label: "Все коды ошибок" },
  ...ERROR_CODES.map((code) => ({
    value: code,
    label: ERROR_CATALOG[code].label,
    hint: code,
  })),
];

export function RunsRegistrySection({
  runs,
  runsFilter,
  loading,
  error,
  isDev,
  onRunsFilterChange,
}: {
  runs: StatsRunsPagePayload | null;
  runsFilter: StatsRunsFilterState;
  loading: boolean;
  error: string | null;
  isDev: boolean;
  onRunsFilterChange: (patch: Partial<StatsRunsFilterState>) => void;
}) {
  const [searchDraft, setSearchDraft] = useState(runsFilter.search);
  const [preview, setPreview] = useState<StatsRunPreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const modalOpen = previewLoading || preview !== null || previewError !== null;

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPreview(null);
        setPreviewError(null);
        setPreviewLoading(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  const closePreview = () => {
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(false);
  };

  const openPreview = async (runId: string) => {
    setPreviewLoading(true);
    setPreviewError(null);
    setPreview(null);
    try {
      const data = await fetchRunPreview(runId);
      setPreview(data);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Не удалось загрузить предпросмотр");
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <section id="runs" className="scroll-mt-28 space-y-4">
      <SectionTitle
        title="Реестр прогонов"
        subtitle="Фильтрация по статусу, коду ошибки и хэшу конфигурации промптов."
        meta={runs ? <span>Всего: {runs.total}</span> : null}
      />

      <StudioCard>
        {/* Панель фильтров реестра */}
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onRunsFilterChange({ search: searchDraft });
            }}
            className="relative flex min-w-[200px] flex-1 items-center"
          >
            <Search
              size={14}
              className="pointer-events-none absolute left-3 text-ink-3"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Поиск по заголовку, теме, якорю или ID…"
              className="h-8 w-full rounded-full border border-line bg-surface-2 pl-8 pr-3 text-xs text-ink outline-none transition-colors focus:border-primary"
            />
          </form>

          <StudioSelect
            options={STATUS_OPTIONS}
            value={runsFilter.status}
            onChange={(status) => onRunsFilterChange({ status })}
            ariaLabel="Фильтр по статусу"
            menuAlign="right"
          />

          <StudioSelect
            options={ERROR_CODE_OPTIONS}
            value={runsFilter.errorCode}
            onChange={(errorCode) => onRunsFilterChange({ errorCode })}
            ariaLabel="Фильтр по коду ошибки"
            className="max-w-[220px]"
            menuAlign="right"
          />

          {runsFilter.promptConfigHash ? (
            <button
              type="button"
              onClick={() => onRunsFilterChange({ promptConfigHash: "" })}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-primary-soft px-3 text-xs font-medium text-primary"
              title="Сбросить фильтр по promptConfigHash"
            >
              <span>hash: {runsFilter.promptConfigHash}</span>
              <X size={12} />
            </button>
          ) : null}
        </div>

        {/* Таблица */}
        {error ? (
          <div className="p-6 text-center text-xs text-error">{error}</div>
        ) : loading && !runs ? (
          <div className="flex items-center justify-center gap-2 p-8 text-xs text-ink-3">
            <Loader2 size={14} className="animate-spin" />
            Загружаю реестр прогонов…
          </div>
        ) : !runs || runs.items.length === 0 ? (
          <div className="p-8 text-center text-xs text-ink-3">
            Прогоны по заданным фильтрам не найдены
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    <th className="px-4 py-2.5">Дата / ID</th>
                    <th className="px-3 py-2.5">Пост / Тема</th>
                    <th className="px-3 py-2.5">Пиллар · Профиль</th>
                    <th className="px-3 py-2.5">Статус</th>
                    <th className="px-3 py-2.5 text-right">Всего / Потери</th>
                    <th className="px-3 py-2.5">Качество</th>
                    <th className="px-3 py-2.5">Ошибки</th>
                    <th className="px-4 py-2.5 text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {runs.items.map((row) => (
                    <tr key={row.id} className="transition-colors hover:bg-surface-2/60">
                      <td className="whitespace-nowrap px-4 py-3">
                        <p className="font-medium text-ink">
                          {new Intl.DateTimeFormat("ru-RU", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          }).format(new Date(row.createdAt))}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-ink-3">
                          {row.id.slice(0, 10)}…
                          {row.durationMs !== null ? ` · ${formatDuration(row.durationMs / 1000)}` : ""}
                        </p>
                      </td>
                      <td className="max-w-[260px] px-3 py-3">
                        <p className="truncate font-medium text-ink" title={row.finalTitle ?? row.topic ?? ""}>
                          {row.finalTitle || row.topic || "Без заголовка"}
                        </p>
                        {row.promptConfigHash ? (
                          <p className="mt-0.5 font-mono text-[10px] text-ink-3">
                            cfg {row.promptConfigHash}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                          {PILLAR_SHORT_LABELS[row.pillar]}
                        </span>
                        <span className="ml-1.5 text-[11px] text-ink-3">
                          {row.modelProfile ?? "unknown"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            STATUS_BADGE[row.status] ?? "bg-surface-2 text-ink-2"
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <p className="font-semibold text-ink">
                          {formatCents(row.totalCost)}{" "}
                          <span className="font-normal text-[11px] text-ink-3">
                            ({formatUsd(row.totalCost)})
                          </span>
                        </p>
                        {row.wastedCost > 0 ? (
                          <p className="text-[10px] text-warning">
                            потери {formatCents(row.wastedCost)}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {row.verdict ? (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${VERDICT_BADGE[row.verdict]}`}
                            >
                              {row.verdict}
                            </span>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                          {row.regenerationStatus ? (
                            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-2">
                              reg:{row.regenerationStatus}
                            </span>
                          ) : null}
                          {row.punctuationStatus ? (
                            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-2">
                              p:{row.punctuationStatus}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="max-w-[180px] px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {row.pipelineErrorCodes.map((code) => (
                            <span
                              key={`p-${code}`}
                              className="rounded bg-error-soft px-1.5 py-0.5 font-mono text-[10px] text-error"
                              title={`Pipeline: ${ERROR_CATALOG[code]?.label ?? code}`}
                            >
                              P:{code}
                            </span>
                          ))}
                          {row.validationErrorCodes.map((code) => (
                            <span
                              key={`v-${code}`}
                              className="rounded bg-plum-soft px-1.5 py-0.5 font-mono text-[10px] text-plum"
                              title={`Validation: ${ERROR_CATALOG[code]?.label ?? code}`}
                            >
                              V:{code}
                            </span>
                          ))}
                          {row.pipelineErrorCodes.length === 0 &&
                          row.validationErrorCodes.length === 0 ? (
                            <span className="text-ink-3">—</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openPreview(row.id)}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-primary/50 hover:text-primary"
                          >
                            <Eye size={12} aria-hidden="true" />
                            <span>Текст</span>
                          </button>
                          {isDev ? (
                            <>
                              <Link
                                href={`/dev?runId=${encodeURIComponent(row.id)}`}
                                className="inline-flex items-center gap-0.5 rounded-full border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-primary/50 hover:text-primary"
                                title="Открыть в Dev Workbench"
                              >
                                Dev
                                <ExternalLink size={10} />
                              </Link>
                              <Link
                                href={`/dev/compare?ids=${encodeURIComponent(row.id)}`}
                                className="inline-flex items-center rounded-full border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:border-primary/50 hover:text-primary"
                                title="Сравнить прогон"
                              >
                                Diff
                              </Link>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Пагинация */}
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-ink-2">
              <span>
                Страница {runs.page} из {runs.totalPages} · показано {runs.items.length} из {runs.total}
              </span>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={runs.page <= 1 || loading}
                  onClick={() => onRunsFilterChange({ page: runs.page - 1 })}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 font-medium text-ink disabled:opacity-40"
                >
                  <ChevronLeft size={13} />
                  Назад
                </button>
                <button
                  type="button"
                  disabled={runs.page >= runs.totalPages || loading}
                  onClick={() => onRunsFilterChange({ page: runs.page + 1 })}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 font-medium text-ink disabled:opacity-40"
                >
                  Вперёд
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          </>
        )}
      </StudioCard>

      {/* Анимированная модалка предпросмотра прогона */}
      <AnimatePresence>
        {modalOpen ? (
          <motion.div
            key="run-preview-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Предпросмотр прогона"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
            onClick={closePreview}
          >
            <motion.div
              key="run-preview-dialog"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-lift)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] text-ink-3">
                    {preview
                      ? `${preview.id} · ${preview.source} · ${PILLAR_SHORT_LABELS[preview.pillar]}`
                      : "Загрузка…"}
                  </p>
                  <h3 className="mt-1 font-display text-lg font-semibold text-ink">
                    {preview?.finalTitle || preview?.topic || "Предпросмотр прогона"}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closePreview}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-2 hover:text-ink"
                  aria-label="Закрыть"
                >
                  <X size={15} />
                </button>
              </div>

              {previewLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-ink-3">
                  <Loader2 size={15} className="animate-spin" />
                  Загружаю текст поста…
                </div>
              ) : previewError ? (
                <p className="py-8 text-center text-xs text-error">{previewError}</p>
              ) : preview ? (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap gap-2 text-[11px] tabular-nums">
                    <span className="rounded-full bg-surface-2 px-2.5 py-1 text-ink-2">
                      Всего:{" "}
                      <strong className="text-ink">
                        {formatCents(preview.totalCost)} ({formatUsd(preview.totalCost)})
                      </strong>
                    </span>
                    <span className="rounded-full bg-primary-soft px-2.5 py-1 text-primary">
                      Good: {formatUsd(preview.goodCost)}
                    </span>
                    <span className="rounded-full bg-warning-soft px-2.5 py-1 text-warning">
                      Wasted: {formatUsd(preview.wastedCost)}
                    </span>
                    {preview.verdict ? (
                      <span
                        className={`rounded-full px-2.5 py-1 font-semibold ${VERDICT_BADGE[preview.verdict]}`}
                      >
                        verdict: {preview.verdict}
                      </span>
                    ) : null}
                  </div>

                  {preview.finalBody ? (
                    <div className="whitespace-pre-wrap rounded-xl border border-line bg-surface-2/40 p-4 text-sm leading-relaxed text-ink">
                      {preview.finalBody}
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-line p-4 text-xs text-ink-3">
                      Финальный текст поста отсутствует (прогон не дошёл до финала).
                    </p>
                  )}

                  {preview.pipelineErrors.length > 0 || preview.validationErrors.length > 0 ? (
                    <div className="space-y-2 border-t border-line pt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                        Зафиксированные ошибки
                      </p>
                      {[
                        ...preview.pipelineErrors.map((e) => ({ ...e, stream: "Pipeline" })),
                        ...preview.validationErrors.map((e) => ({ ...e, stream: "Validation" })),
                      ].map((err, i) => (
                        <div key={i} className="rounded-lg bg-error-soft/50 p-2.5 text-xs">
                          <p className="font-semibold text-error">
                            [{err.stream} · {err.step}] {ERROR_CATALOG[err.code]?.label ?? err.code}
                          </p>
                          <p className="mt-0.5 text-ink-2">{err.message}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
