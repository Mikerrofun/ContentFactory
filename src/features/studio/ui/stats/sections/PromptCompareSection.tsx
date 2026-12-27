"use client";
// Таблица когорт promptConfigHash + интерактивное сравнение двух хэшей (GET /api/studio/stats/prompt-compare).
import { useState } from "react";
import { GitCompareArrows, Loader2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { describeIssueCode } from "@/features/statistics/config/issue-markers";
import { fetchPromptCompare } from "../../../api/stats.api";
import { formatCents, formatDuration, formatPct, formatScore, formatUsd } from "../../../lib/format";
import type {
  PromptConfigSummaryRow,
  StatsPromptComparePayload,
} from "../../../model/stats.types";
import { StudioCard, StudioCardHeader } from "../../common/StudioCard";

export function PromptCompareSection({
  configs,
  onFilterByHash,
}: {
  configs: ReadonlyArray<PromptConfigSummaryRow>;
  onFilterByHash?: (hash: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<StatsPromptComparePayload | null>(null);

  const toggleSelect = (hash: string) => {
    setSelected((prev) => {
      if (prev.includes(hash)) return prev.filter((h) => h !== hash);
      if (prev.length >= 2) return [prev[1], hash];
      return [...prev, hash];
    });
  };

  const handleCompare = async () => {
    if (selected.length !== 2) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPromptCompare(selected[0], selected[1]);
      setComparison(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сравнить хэши");
    } finally {
      setLoading(false);
    }
  };

  return (
    <StudioCard>
      <StudioCardHeader
        title="Эффект конфигураций промптов (promptConfigHash)"
        subtitle="Выберите 2 хэша, чтобы увидеть изменившиеся файлы и их diffFromPrev"
        right={
          selected.length === 2 ? (
            <button
              type="button"
              onClick={() => void handleCompare()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary shadow-xs transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <GitCompareArrows size={13} aria-hidden="true" />
              )}
              <span>
                Сравнить ({selected[0].slice(0, 6)} vs {selected[1].slice(0, 6)})
              </span>
            </button>
          ) : (
            <span className="text-[11px] text-ink-3">
              Выбрано для сравнения: {selected.length}/2
            </span>
          )
        }
      />

      {configs.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-ink-3">
          Нет зафиксированных конфигураций промптов за период
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                <th className="w-10 px-4 py-2.5 text-center">A/B</th>
                <th className="px-3 py-2.5">Хэш промптов</th>
                <th className="px-3 py-2.5 text-right">Прогоны</th>
                <th className="px-3 py-2.5 text-right">Success</th>
                <th className="px-3 py-2.5 text-right">Pass %</th>
                <th className="px-3 py-2.5 text-right">Score чекеров</th>
                <th className="px-3 py-2.5 text-right">Ср. цена</th>
                <th className="px-3 py-2.5 text-right">Ср. время</th>
                <th className="px-4 py-2.5">Топ проблем</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {configs.map((row) => {
                const idx = selected.indexOf(row.hash);
                const isSelected = idx !== -1;
                const selectable = row.hash !== "unknown";
                return (
                  <tr
                    key={row.hash}
                    className={`transition-colors ${
                      isSelected ? "bg-primary-softer/70" : "hover:bg-surface-2/60"
                    }`}
                  >
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        disabled={!selectable}
                        onClick={() => toggleSelect(row.hash)}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-30 ${
                          isSelected
                            ? "border-primary bg-primary text-on-primary"
                            : "border-line bg-surface text-ink-3 hover:border-primary/50 hover:text-ink"
                        }`}
                        title={selectable ? "Выбрать для сравнения" : "Неизвестная конфигурация"}
                      >
                        {isSelected ? (idx === 0 ? "A" : "B") : "+"}
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onFilterByHash?.(row.hash)}
                          className="font-mono text-[11px] font-semibold text-primary hover:underline"
                          title="Отфильтровать реестр прогонов по этому хэшу"
                        >
                          {row.hash}
                        </button>
                      </div>
                      <p className="mt-0.5 text-[10px] text-ink-3">
                        {row.firstRunAt ? row.firstRunAt.slice(0, 10) : "—"} →{" "}
                        {row.lastRunAt ? row.lastRunAt.slice(0, 10) : "—"}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-ink">
                      {row.runs}{" "}
                      <span className="text-[11px] text-ink-3">({row.generated}✓)</span>
                    </td>
                    <td className="px-3 py-3 text-right text-ink-2">
                      {formatPct(row.successRatePct, 1)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-ink">
                      {row.passPct !== null ? formatPct(row.passPct, 1) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right text-ink-2">
                      {row.avgCheckerScore !== null ? formatScore(row.avgCheckerScore) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-ink">
                      {formatCents(row.avgCost)}{" "}
                      <span className="text-[11px] font-normal text-ink-3">
                        ({formatUsd(row.avgCost)})
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right text-ink-2">
                      {row.avgDurationMs !== null ? formatDuration(row.avgDurationMs / 1000) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {row.topIssues.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {row.topIssues.map((iss) => {
                            const desc = describeIssueCode(iss.code);
                            return (
                              <span
                                key={iss.code}
                                title={`${desc.checkerLabel}: ${desc.title}`}
                                className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2"
                              >
                                {iss.code} ×{iss.count}
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {error ? (
        <div className="border-t border-line bg-error-soft/50 px-4 py-2.5 text-xs text-error">
          {error}
        </div>
      ) : null}

      <AnimatePresence initial={false}>
        {comparison ? (
          <motion.div
            key={`${comparison.hashA}-${comparison.hashB}`}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="overflow-hidden border-t border-line bg-surface-2/40"
          >
            <div className="p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-semibold text-ink">
                    Сравнение <code className="font-mono text-primary">{comparison.hashA}</code> vs{" "}
                    <code className="font-mono text-primary">{comparison.hashB}</code>
                  </h4>
                  <p className="mt-0.5 text-[11px] text-ink-3">
                    Изменено файлов: {comparison.changedFiles.length} · без изменений:{" "}
                    {comparison.unchangedCount}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setComparison(null)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 hover:text-ink"
                  aria-label="Закрыть сравнение"
                >
                  <X size={14} />
                </button>
              </div>

              {comparison.changedFiles.length === 0 ? (
                <p className="mt-3 text-xs text-ink-3">
                  Отличий между снапшотами промптов не найдено.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {comparison.changedFiles.map((file) => (
                    <div
                      key={`${file.registry}:${file.name}`}
                      className="rounded-xl border border-line bg-surface p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          <span className="mr-1.5 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] uppercase text-ink-3">
                            {file.registry}
                          </span>
                          {file.name}
                        </span>
                        <span className="font-mono text-[11px] text-ink-2">
                          v{file.versionA ?? "—"} → v{file.versionB ?? "—"}
                        </span>
                      </div>

                      {file.revisions.length > 0 ? (
                        <div className="mt-2 space-y-2">
                          {file.revisions.map((rev) => (
                            <div key={rev.version} className="rounded-lg bg-surface-2/60 p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-2">
                                <span className="font-semibold text-ink">
                                  v{rev.version} · {rev.changeSource}
                                </span>
                                <span>{rev.createdAt.slice(0, 10)}</span>
                              </div>
                              {rev.comment ? (
                                <p className="mt-1 text-[11px] text-ink-2">{rev.comment}</p>
                              ) : null}
                              {rev.diffFromPrev ? (
                                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-2 font-mono text-[11px] leading-relaxed text-ink-2">
                                  {rev.diffFromPrev}
                                </pre>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </StudioCard>
  );
}
