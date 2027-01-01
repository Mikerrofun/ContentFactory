"use client";
// Секция #quality: вердикты (Donut + 4 пиллара), 5 чекеров (score + agreedByBoth %),
// синтезатор, аналитический рейтинг Топ-10 маркеров с расшифровкой из issue-markers.ts,
// DraftJudge, EvalRun + бандлы, таблица профилей и сравнение promptConfigHash.
import { motion } from "motion/react";
import {
  describeIssueCode,
  ISSUE_CATEGORY_LABELS,
  ISSUE_CATEGORY_ORDER,
  type IssueCategory,
} from "@/features/statistics/config/issue-markers";
import { formatCents, formatDuration, formatPct, formatScore, formatUsd } from "../../../lib/format";
import type { StatsQualityData } from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";
import { CheckersPairedChart } from "../charts/CheckersPairedChart";
import { DonutBreakdownChart, type DonutSlice } from "../charts/DonutBreakdownChart";
import { PillarVerdictsChart } from "../charts/PillarVerdictsChart";
import { CHART_COLORS } from "../charts/chart-theme";
import { PromptCompareSection } from "./PromptCompareSection";

const CATEGORY_BADGE_STYLES: Record<IssueCategory, { badge: string; bar: string }> = {
  ai_tells: { badge: "bg-warning-soft text-warning", bar: "bg-warning" },
  structure: { badge: "bg-info-soft text-info", bar: "bg-info" },
  groundedness: { badge: "bg-error-soft text-error", bar: "bg-error" },
  compliance: { badge: "bg-plum-soft text-plum", bar: "bg-plum" },
  voice_tone: { badge: "bg-primary-soft text-primary", bar: "bg-primary" },
  other: { badge: "bg-surface-2 text-ink-2", bar: "bg-ink-3" },
};

function formatShortCodeBadge(code: string): string {
  const colonIdx = code.indexOf(":");
  if (colonIdx > 0) return code.slice(0, colonIdx);
  return code;
}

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

  const describedIssues = quality.topIssues.map((item) => ({
    ...item,
    meta: describeIssueCode(item.code),
  }));
  const maxIssueCount = Math.max(...describedIssues.map((i) => i.count), 1);
  const totalShownIssues = describedIssues.reduce((sum, i) => sum + i.count, 0);

  const categoryTotals: Record<Exclude<IssueCategory, "other">, number> = {
    ai_tells: 0,
    structure: 0,
    groundedness: 0,
    compliance: 0,
    voice_tone: 0,
  };
  for (const item of describedIssues) {
    if (item.meta.category !== "other") {
      categoryTotals[item.meta.category] += item.count;
    }
  }

  const evalScales = [
    { id: "coherence", label: "Coherence · Связность", value: quality.eval.coherence },
    { id: "coverage", label: "Coverage · Покрытие темы", value: quality.eval.coverage },
    { id: "legibility", label: "Legibility · Читаемость", value: quality.eval.legibility },
    { id: "noise", label: "Noise · Чистота от шума", value: quality.eval.noise },
  ];

  return (
    <section id="quality" className="scroll-mt-28 space-y-5">
      <SectionTitle
        title="Качество, чекеры и конфигурации промптов"
        subtitle="Вердикты валидации, согласие x2-ансамбля, точные маркеры M01–M22 / C01–C08 и победы инструкций."
      />

      {/* Вердикты: Donut + 4 пиллара */}
      <div className="grid gap-3 lg:grid-cols-2">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Общие вердикты валидации"
            subtitle={`Оценено ${quality.verdicts.scoredTotal} постов${quality.verdicts.none > 0 ? ` · без вердикта ${quality.verdicts.none}` : ""}`}
          />
          <div className="flex-1 p-4">
            <DonutBreakdownChart
              slices={verdictSlices}
              centerLabel="Pass"
              centerValue={formatPct(quality.verdicts.passPct, 1)}
              emptyLabel="Нет вердиктов валидации за период"
            />
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Вердикты по 4 пилларам"
            subtitle="100% распределение pass / warn / fail"
          />
          <div className="flex-1 p-4">
            <PillarVerdictsChart items={quality.byPillar} />
          </div>
        </StudioCard>
      </div>

      {/* 5 чекеров + синтезатор + Топ-10 маркеров */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="5 чекеров валидации: score и согласие ×2"
            subtitle="Средняя оценка и доля находок, подтверждённых обеими моделями ансамбля"
          />
          <div className="flex flex-1 flex-col gap-4 p-4">
            <CheckersPairedChart checkers={quality.checkers} />

            {quality.checkers.some((c) => c.scoreCount > 0 || c.issuesTotal > 0) ? (
              <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/35">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-3">
                      <th className="px-3 py-2">Чекер</th>
                      <th className="px-2.5 py-2 text-right">Score</th>
                      <th className="px-2.5 py-2 text-right">Согласие ×2</th>
                      <th className="px-2.5 py-2 text-right">Находок</th>
                      <th className="px-3 py-2 text-right">Отбр.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70 tabular-nums">
                    {quality.checkers.map((checker) => (
                      <tr key={checker.id} className="transition-colors hover:bg-surface-2/70">
                        <td className="px-3 py-2 font-medium text-ink">{checker.label}</td>
                        <td className="px-2.5 py-2 text-right">
                          <span
                            className={`font-semibold ${
                              checker.avgScore === null
                                ? "text-ink-3"
                                : checker.avgScore < 0.5
                                  ? "text-error"
                                  : checker.avgScore < 0.75
                                    ? "text-warning"
                                    : "text-success"
                            }`}
                          >
                            {checker.avgScore !== null ? formatScore(checker.avgScore) : "—"}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right text-ink-2">
                          {checker.agreedByBothPct !== null ? (
                            <>
                              <span className="font-semibold text-ink">
                                {formatPct(checker.agreedByBothPct, 0)}
                              </span>
                              <span className="ml-1 text-[10px] text-ink-3">
                                ({checker.agreedByBothCount}/{checker.issuesTotal})
                              </span>
                            </>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right text-ink-2">
                          {checker.issuesTotal}
                        </td>
                        <td className="px-3 py-2 text-right text-ink-3">
                          {checker.droppedQuotes > 0 ? checker.droppedQuotes : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs tabular-nums">
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Синтезатор · Degraded
                </p>
                <p
                  className={`mt-1 font-sans text-lg font-semibold tracking-tight ${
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
                <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {quality.synthesizer.avgInputIssues !== null
                    ? quality.synthesizer.avgInputIssues.toFixed(1).replace(".", ",")
                    : "—"}
                </p>
                <p className="text-[10px] text-ink-3">ср. до синтеза</p>
              </div>
              <div className="rounded-xl bg-surface-2/60 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Итоговых находок
                </p>
                <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                  {quality.synthesizer.avgFinalIssues !== null
                    ? quality.synthesizer.avgFinalIssues.toFixed(1).replace(".", ",")
                    : "—"}
                </p>
                <p className="text-[10px] text-ink-3">ср. после дедупа</p>
              </div>
            </div>
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Топ-10 маркеров и проблем"
            subtitle="Точные коды M01–M22 / C01–C08 из checks (за вычетом dropped)"
          />
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
            {describedIssues.length === 0 ? (
              <div className="flex min-h-[200px] flex-1 items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
                Проблемных маркеров не зафиксировано
              </div>
            ) : (
              <div className="relative min-h-[260px] flex-1">
                <ol className="space-y-1.5 lg:absolute lg:inset-0 lg:overflow-y-auto lg:pr-1.5">
                  {describedIssues.map((item) => {
                    const style = CATEGORY_BADGE_STYLES[item.meta.category];
                    const barWidthPct = Math.max(6, Math.round((item.count / maxIssueCount) * 100));
                    return (
                      <li
                        key={item.code}
                        className="rounded-xl border border-line/70 bg-surface-2/35 px-2.5 py-1.5"
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${style.badge}`}
                              >
                                {formatShortCodeBadge(item.code)}
                              </span>
                              <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-3 ring-1 ring-line">
                                {item.meta.checkerLabel}
                                {item.meta.severityLabel ? ` · ${item.meta.severityLabel}` : ""}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs font-medium leading-snug text-ink">
                              {item.meta.title}
                            </p>
                          </div>

                          <div className="shrink-0 text-right text-xs tabular-nums">
                            <span className="font-semibold text-ink">{item.count}×</span>
                            <p className="text-[11px] text-ink-3">{formatPct(item.sharePct, 1)}</p>
                          </div>
                        </div>

                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${barWidthPct}%` }}
                            transition={{ duration: 0.4, ease: "easeOut" }}
                            className={`h-full rounded-full ${style.bar}`}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {/* Компактная сводка распределения по 5 категориям */}
            <div className="mt-auto border-t border-line pt-3">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                Распределение по категориям
              </p>
              <div className="flex flex-wrap gap-1.5">
                {ISSUE_CATEGORY_ORDER.map((cat) => {
                  const cnt = categoryTotals[cat];
                  const share = totalShownIssues > 0 ? (cnt / totalShownIssues) * 100 : 0;
                  const style = CATEGORY_BADGE_STYLES[cat];
                  return (
                    <div
                      key={cat}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-[11px] tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 text-ink-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${style.bar}`} aria-hidden="true" />
                        <span>{ISSUE_CATEGORY_LABELS[cat]}</span>
                      </span>
                      <span className={cnt > 0 ? "font-semibold text-ink" : "text-ink-3"}>
                        {cnt > 0 ? `${cnt} (${formatPct(share, 0)})` : "0"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </StudioCard>
      </div>

      {/* % побед температуры и инструкций DraftJudge + EvalRun + бандлы */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Победы драфтов (DraftJudge): температура и инструкции"
            subtitle={`Всего выборов судьи: ${Math.max(quality.draftAngles.totalWins, quality.draftTemperatures?.totalWins ?? 0)}`}
          />
          <div className="flex-1 space-y-4 p-4">
            {quality.draftAngles.items.length === 0 &&
            (quality.draftTemperatures?.items.length ?? 0) === 0 ? (
              <div className="flex h-[180px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 text-xs text-ink-3">
                Нет данных DraftJudge за выбранный период
              </div>
            ) : (
              <>
                {quality.draftTemperatures && quality.draftTemperatures.items.length > 0 ? (
                  <div>
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                      Победы по температуре
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {quality.draftTemperatures.items.map((item, idx) => {
                        const isLeader = idx === 0 && item.wins > 0;
                        return (
                          <div
                            key={item.temperature}
                            className={`rounded-xl border p-2.5 ${
                              isLeader
                                ? "border-primary/40 bg-primary-softer/55"
                                : "border-line bg-surface-2/40"
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                              <span className="font-mono font-semibold text-ink">{item.label}</span>
                              <span className="shrink-0">
                                <strong
                                  className={`font-semibold ${isLeader ? "text-primary" : "text-ink"}`}
                                >
                                  {formatPct(item.winRatePct, 1)}
                                </strong>
                                <span className="ml-1 text-[11px] text-ink-3">({item.wins}×)</span>
                              </span>
                            </div>
                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${Math.min(100, item.winRatePct)}%` }}
                                transition={{ duration: 0.4, ease: "easeOut" }}
                                className={`h-full rounded-full ${isLeader ? "bg-primary" : "bg-info"}`}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {quality.draftAngles.items.length > 0 ? (
                  <div>
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                      Победы по инструкциям (углам)
                    </p>
                    <ul className="space-y-2.5">
                      {quality.draftAngles.items.map((angle) => (
                        <li
                          key={angle.angleId}
                          className="rounded-xl border border-line bg-surface-2/40 p-3"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-semibold text-ink">
                                {angle.angleId}
                              </span>
                              {angle.byTemperature && angle.byTemperature.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {angle.byTemperature.map((t) => (
                                    <span
                                      key={t.temperature}
                                      className="rounded-full bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2 ring-1 ring-line tabular-nums"
                                    >
                                      t={t.temperature} · {t.wins}×
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                            <span className="shrink-0 text-xs tabular-nums">
                              <strong className="font-semibold text-primary">
                                {formatPct(angle.winRatePct, 1)}
                              </strong>
                              <span className="ml-1.5 text-ink-3">({angle.wins} побед)</span>
                            </span>
                          </div>
                          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${Math.min(100, angle.winRatePct)}%` }}
                              transition={{ duration: 0.42, ease: "easeOut" }}
                              className="h-full rounded-full bg-primary"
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
                  </div>
                ) : null}

                {quality.draftJudgeStats &&
                (quality.draftJudgeStats.pairwiseMatches > 0 ||
                  quality.draftJudgeStats.tiebreakerCount > 0) ? (
                  <div className="space-y-3 border-t border-line pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-ink-3">
                      3-й этап Round-Robin · тай-брейки и попарные винрейты
                    </p>

                    <div className="grid gap-2 sm:grid-cols-3 text-xs tabular-nums">
                      <div className="rounded-xl bg-surface-2/60 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                          Циклы 1:1:1 (шаг 4)
                        </p>
                        <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                          {formatPct(quality.draftJudgeStats.cycleRatePct, 1)}
                        </p>
                        <p className="text-[10px] text-ink-3">
                          {quality.draftJudgeStats.tiebreakerCount} из{" "}
                          {quality.draftJudgeStats.totalJudges} прогонов
                        </p>
                      </div>

                      <div className="rounded-xl bg-surface-2/60 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                          Позиция (left / right)
                        </p>
                        <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                          {quality.draftJudgeStats.bias.leftWinPct !== null
                            ? formatPct(quality.draftJudgeStats.bias.leftWinPct, 1)
                            : "—"}
                        </p>
                        <p className="text-[10px] text-ink-3">
                          L {quality.draftJudgeStats.bias.leftWins} : R{" "}
                          {quality.draftJudgeStats.bias.rightWins}
                        </p>
                      </div>

                      <div className="rounded-xl bg-surface-2/60 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                          Длина (longer / shorter)
                        </p>
                        <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                          {quality.draftJudgeStats.bias.longerWinPct !== null
                            ? formatPct(quality.draftJudgeStats.bias.longerWinPct, 1)
                            : "—"}
                        </p>
                        <p className="text-[10px] text-ink-3">
                          +{quality.draftJudgeStats.bias.longerWins} : −
                          {quality.draftJudgeStats.bias.shorterWins}
                        </p>
                      </div>
                    </div>

                    {quality.draftJudgeStats.byAngle.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                        <span className="text-ink-3 self-center mr-1">углы (попарно):</span>
                        {quality.draftJudgeStats.byAngle.map((item) => (
                          <span
                            key={item.key}
                            className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                          >
                            <span className="font-mono font-semibold text-ink">{item.key}</span>{" "}
                            {formatPct(item.winRatePct, 0)} ({item.wins}/{item.matches})
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {quality.draftJudgeStats.byTemperature.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                        <span className="text-ink-3 self-center mr-1">t (попарно):</span>
                        {quality.draftJudgeStats.byTemperature.map((item) => (
                          <span
                            key={item.key}
                            className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                          >
                            <span className="font-mono font-semibold text-ink">t={item.key}</span>{" "}
                            {formatPct(item.winRatePct, 0)} ({item.wins}/{item.matches})
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {quality.draftJudgeStats.byModel.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                        <span className="text-ink-3 self-center mr-1">модели (попарно):</span>
                        {quality.draftJudgeStats.byModel.map((item) => (
                          <span
                            key={item.key}
                            className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                          >
                            <span className="font-mono font-semibold text-ink">{item.key}</span>{" "}
                            {formatPct(item.winRatePct, 0)} ({item.wins}/{item.matches})
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {quality.draftJudgeStats.headToHeadAngles.length > 0 ? (
                      <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/35">
                        <table className="w-full text-left text-[11px] tabular-nums">
                          <thead>
                            <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-3">
                              <th className="px-2.5 py-1.5">Head-to-head углы</th>
                              <th className="px-2.5 py-1.5 text-right">Счёт</th>
                              <th className="px-2.5 py-1.5 text-right">Win% (A)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line/70">
                            {quality.draftJudgeStats.headToHeadAngles.slice(0, 8).map((row) => (
                              <tr key={`${row.angleA}-${row.angleB}`}>
                                <td className="px-2.5 py-1.5 font-mono text-ink">
                                  {row.angleA} <span className="text-ink-3">vs</span> {row.angleB}
                                </td>
                                <td className="px-2.5 py-1.5 text-right text-ink-2">
                                  {row.winsA} : {row.winsB}{" "}
                                  <span className="text-ink-3">({row.matches})</span>
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-semibold text-ink">
                                  {formatPct(row.winRateAPct, 0)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </StudioCard>

        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="EvalRun (0–3) и полнота бандлов"
            subtitle={`Оценено ${quality.eval.scoredCount} из ${quality.eval.count} · ошибок eval: ${quality.eval.errorCount}`}
          />
          <div className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex flex-1 flex-col justify-center gap-4">
              <div className="flex items-baseline justify-between rounded-xl bg-primary-softer/70 px-3.5 py-2.5">
                <span className="text-xs font-semibold text-ink">Composite Eval Score</span>
                <span className="font-sans text-2xl font-semibold tracking-tight text-primary tabular-nums">
                  {quality.eval.composite !== null
                    ? `${formatScore(quality.eval.composite)} / 3`
                    : "—"}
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
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${pct}%` }}
                          transition={{ duration: 0.42, ease: "easeOut" }}
                          className="h-full rounded-full bg-info"
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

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
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, quality.bundle.truncatedPct)}%` }}
                  transition={{ duration: 0.4, ease: "easeOut" }}
                  className={`h-full rounded-full ${quality.bundle.truncatedPct > 15 ? "bg-warning" : "bg-primary"}`}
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
                  <th className="px-3 py-2.5 text-right">Ср. успешная</th>
                  <th className="px-3 py-2.5 text-right">Эффективная</th>
                  <th className="px-3 py-2.5 text-right">Потери</th>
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
                      {p.avgSuccessCost !== null ? (
                        <span>
                          {formatCents(p.avgSuccessCost)}{" "}
                          <span className="text-[11px] text-ink-3">
                            ({formatUsd(p.avgSuccessCost)})
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-ink">
                      {p.effectiveCost !== null ? (
                        <span>
                          {formatCents(p.effectiveCost)}{" "}
                          <span className="text-[11px] font-normal text-ink-3">
                            ({formatUsd(p.effectiveCost)})
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-3 text-right text-warning">
                      {formatUsd(p.wastedCost)}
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
