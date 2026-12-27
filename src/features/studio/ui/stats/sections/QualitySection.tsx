"use client";
// Секция #quality: вердикты (Donut + 4 пиллара), 5 чекеров (score + agreedByBoth %),
// синтезатор, Топ-10 маркеров, % побед инструкций DraftJudge (с текстом winnerInstruction),
// 4 шкалы EvalRun + truncated %, таблица профилей и сравнение promptConfigHash.
import { formatDuration, formatPct, formatScore, formatUsd } from "../../../lib/format";
import type { StatsQualityData } from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { CheckersPairedChart } from "../charts/CheckersPairedChart";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { PillarVerdictsChart } from "../charts/PillarVerdictsChart";
import {
  RankedHorizontalBarChart,
  type RankedBarItem,
} from "../charts/RankedHorizontalBarChart";
import { CHART_COLORS } from "../charts/chart-theme";
import { PromptCompareSection } from "./PromptCompareSection";

export function QualitySection({
  quality,
  onFilterByHash,
}: {
  quality: StatsQualityData;
  onFilterByHash?: (hash: string) => void;
}) {
  const verdictSlices: DonutSlice[] = [
    {
      id: "pass",
      label: "Pass (прошёл)",
      value: quality.verdicts.pass,
      sharePct: quality.verdicts.passPct,
      formattedValue: `${quality.verdicts.pass} шт.`,
      color: CHART_COLORS.success,
    },
    {
      id: "warn",
      label: "Warn (замечания)",
      value: quality.verdicts.warn,
      sharePct: quality.verdicts.warnPct,
      formattedValue: `${quality.verdicts.warn} шт.`,
      color: CHART_COLORS.warning,
    },
    {
      id: "fail",
      label: "Fail (провал)",
      value: quality.verdicts.fail,
      sharePct: quality.verdicts.failPct,
      formattedValue: `${quality.verdicts.fail} шт.`,
      color: CHART_COLORS.error,
    },
  ];

  const topIssueBars: RankedBarItem[] = quality.topIssues.map((item) => ({
    id: item.code,
    label: item.code,
    value: item.count,
    formattedValue: `${item.count}× (${formatPct(item.sharePct, 1)})`,
  }));

  const evalScales = [
    { id: "coherence", label: "Coherence · Связность", value: quality.eval.coherence },
    { id: "coverage", label: "Coverage · Покрытие темы", value: quality.eval.coverage },
    { id: "legibility", label: "Legibility · Читаемость", value: quality.eval.legibility },
    { id: "noise", label: "Noise · Чистота от шума", value: quality.eval.noise },
  ];

  return (
    <section id="quality" className="scroll-mt-28 space-y-5">
      <SectionTitle
        title="Качество, чекеры, инструкции драфтов и промпты"
        subtitle="Вердикты валидации, согласие x2-ансамбля, победы инструкций DraftJudge и сравнение версий промптов."
      />

      {/* Вердикты: Donut + 4 пиллара */}
      <div className="grid gap-3 lg:grid-cols-2">
        <StudioCard>
          <StudioCardHeader
            title="Общие вердикты валидации"
            subtitle={`Оценено ${quality.verdicts.scoredTotal} постов${quality.verdicts.none > 0 ? ` · без вердикта ${quality.verdicts.none}` : ""}`}
          />
          <div className="p-4">
            <DonutBreakdownChart
              slices={verdictSlices}
              centerLabel="Pass"
              centerValue={formatPct(quality.verdicts.passPct, 1)}
              emptyLabel="Нет вердиктов валидации за период"
            />
          </div>
        </StudioCard>

        <StudioCard>
          <StudioCardHeader
            title="Вердикты по 4 пилларам"
            subtitle="100% распределение pass / warn / fail внутри каждого пиллара"
          />
          <div className="p-4">
            <PillarVerdictsChart items={quality.byPillar} />
          </div>
        </StudioCard>
      </div>

      {/* 5 чекеров + синтезатор + Топ-10 маркеров */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <StudioCard>
          <StudioCardHeader
            title="5 чекеров валидации: score и согласие ×2"
            subtitle="Средняя оценка и доля находок, подтверждённых обеими моделями ансамбля (agreedByBoth %)"
          />
          <div className="space-y-4 p-4">
            <CheckersPairedChart checkers={quality.checkers} />

            <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs tabular-nums">
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Синтезатор · Degraded
                </p>
                <p
                  className={`mt-1 font-display text-lg font-semibold ${
                    quality.synthesizer.degradedPct > 5 ? "text-warning" : "text-ink"
                  }`}
                >
                  {formatPct(quality.synthesizer.degradedPct, 1)}
                </p>
                <p className="text-[10px] text-ink-3">
                  {quality.synthesizer.degradedCount} из {quality.synthesizer.runs}
                </p>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Входных находок
                </p>
                <p className="mt-1 font-display text-lg font-semibold text-ink">
                  {quality.synthesizer.avgInputIssues !== null
                    ? quality.synthesizer.avgInputIssues.toFixed(1).replace(".", ",")
                    : "—"}
                </p>
                <p className="text-[10px] text-ink-3">ср. на пост до синтеза</p>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Итоговых находок
                </p>
                <p className="mt-1 font-display text-lg font-semibold text-ink">
                  {quality.synthesizer.avgFinalIssues !== null
                    ? quality.synthesizer.avgFinalIssues.toFixed(1).replace(".", ",")
                    : "—"}
                </p>
                <p className="text-[10px] text-ink-3">ср. после дедупа</p>
              </div>
            </div>
          </div>
        </StudioCard>

        <StudioCard>
          <StudioCardHeader
            title="Топ-10 маркеров и проблем"
            subtitle="Нормализованные коды M01..M22, C01..C08 и checker:severity из summary"
          />
          <div className="p-4">
            <RankedHorizontalBarChart
              items={topIssueBars}
              color={CHART_COLORS.warning}
              yAxisWidth={120}
              emptyLabel="Проблемных маркеров не зафиксировано"
            />
          </div>
        </StudioCard>
      </div>

      {/* % побед инструкций DraftJudge + EvalRun + бандлы */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <StudioCard>
          <StudioCardHeader
            title="Победы инструкций черновиков (DraftJudge)"
            subtitle={`Всего выборов судьи: ${quality.draftAngles.totalWins} · реагирует на фильтр пиллара`}
          />
          <div className="p-4">
            {quality.draftAngles.items.length === 0 ? (
              <div className="flex h-[180px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
                Нет данных DraftJudge за выбранный период
              </div>
            ) : (
              <ul className="space-y-3">
                {quality.draftAngles.items.map((angle) => (
                  <li
                    key={angle.angleId}
                    className="rounded-xl border border-line bg-surface-2/40 p-3"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-xs font-semibold text-ink">
                        {angle.angleId}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums">
                        <strong className="font-semibold text-primary">
                          {formatPct(angle.winRatePct, 1)}
                        </strong>
                        <span className="ml-1.5 text-ink-3">({angle.wins} побед)</span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${Math.min(100, angle.winRatePct)}%` }}
                      />
                    </div>
                    {angle.instruction ? (
                      <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
                        {angle.instruction}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </StudioCard>

        <StudioCard>
          <StudioCardHeader
            title="EvalRun (0–3) и полнота бандлов"
            subtitle={`Оценено ${quality.eval.scoredCount} из ${quality.eval.count} · ошибок eval: ${quality.eval.errorCount}`}
          />
          <div className="space-y-4 p-4">
            <div className="flex items-baseline justify-between rounded-xl bg-primary-softer/70 px-3.5 py-2.5">
              <span className="text-xs font-semibold text-ink">Composite Eval Score</span>
              <span className="font-display text-2xl font-semibold text-primary tabular-nums">
                {quality.eval.composite !== null ? `${formatScore(quality.eval.composite)} / 3` : "—"}
              </span>
            </div>

            <ul className="space-y-2.5">
              {evalScales.map((s) => {
                const pct = s.value !== null ? Math.min(100, Math.round((s.value / 3) * 100)) : 0;
                return (
                  <li key={s.id}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-ink-2">{s.label}</span>
                      <span className="font-semibold tabular-nums text-ink">
                        {s.value !== null ? formatScore(s.value) : "—"}
                        <span className="text-[10px] font-normal text-ink-3"> / 3</span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-info"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="border-t border-line pt-3">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-ink-2">Обрезанные бандлы (truncated)</span>
                <span className="font-semibold tabular-nums text-ink">
                  {formatPct(quality.bundle.truncatedPct, 1)}{" "}
                  <span className="font-normal text-ink-3">
                    ({quality.bundle.truncatedCount} / {quality.bundle.count})
                  </span>
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={`h-full rounded-full ${quality.bundle.truncatedPct > 15 ? "bg-warning" : "bg-primary"}`}
                  style={{ width: `${Math.min(100, quality.bundle.truncatedPct)}%` }}
                />
              </div>
            </div>
          </div>
        </StudioCard>
      </div>

      {/* Сравнительная таблица профилей Base vs Gemini vs ClaudeHub */}
      <StudioCard>
        <StudioCardHeader
          title="Сравнение профилей моделей"
          subtitle="Base (OpenRouter) vs Gemini vs ClaudeHub по надёжности, скорости, цене и Pass %"
        />
        {quality.profiles.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-ink-3">Нет данных по профилям</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  <th className="px-4 py-2.5">Профиль</th>
                  <th className="px-3 py-2.5 text-right">Прогоны</th>
                  <th className="px-3 py-2.5 text-right">Success Rate</th>
                  <th className="px-3 py-2.5 text-right">Pass %</th>
                  <th className="px-3 py-2.5 text-right">Ср. успешная $</th>
                  <th className="px-3 py-2.5 text-right">Эффективная $</th>
                  <th className="px-3 py-2.5 text-right">Потери $</th>
                  <th className="px-4 py-2.5 text-right">Ср. время</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {quality.profiles.map((p) => (
                  <tr key={p.profile} className="transition-colors hover:bg-surface-2/60">
                    <td className="px-4 py-3 font-semibold text-ink">{p.label}</td>
                    <td className="px-3 py-3 text-right text-ink-2">
                      {p.runs} <span className="text-[11px] text-ink-3">({p.generatedRuns}✓)</span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-ink">
                      {formatPct(p.successRatePct, 1)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-success">
                      {p.passPct !== null ? formatPct(p.passPct, 1) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right text-ink-2">
                      {p.avgSuccessCost !== null ? formatUsd(p.avgSuccessCost, 3) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-ink">
                      {p.effectiveCost !== null ? formatUsd(p.effectiveCost, 3) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right text-warning">
                      {formatUsd(p.wastedCost, 3)}
                    </td>
                    <td className="px-4 py-3 text-right text-ink-2">
                      {p.avgDurationMs !== null ? formatDuration(p.avgDurationMs / 1000) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StudioCard>

      {/* Таблица и дифф promptConfigHash */}
      <PromptCompareSection configs={quality.promptConfigs} onFilterByHash={onFilterByHash} />
    </section>
  );
}
