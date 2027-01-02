"use client";
// Карточка статистики DraftJudge (Round-Robin ×3): свитчер профилей (Все | Base | Gemini | ClaudeHub),
// баллы 2/1/0 (Кондорсе 2/1/1), попарные винрейты, Pass% валидации и матрица связок Угол × Температура.
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { formatPct } from "../../../lib/format";
import {
  MODEL_PROFILE_LABELS,
  type DraftJudgeStageStats,
  type DraftPairScoreItem,
  type DraftScoreStatItem,
  type StatsDraftJudgeData,
} from "../../../model/stats.types";
import { StudioCard, StudioCardHeader } from "../../common/StudioCard";

type IntersectionTab = "angle_temp" | "model_temp" | "model_angle" | "h2h" | "tiebreaker";

const INTERSECTION_TABS: ReadonlyArray<{ id: IntersectionTab; label: string }> = [
  { id: "angle_temp", label: "Угол × t" },
  { id: "model_temp", label: "Модель × t" },
  { id: "model_angle", label: "Модель × Угол" },
  { id: "h2h", label: "Head-to-Head углов" },
  { id: "tiebreaker", label: "Тай-брейк (шаг 4)" },
];

function formatAvgPoints(val: number): string {
  return val.toFixed(2).replace(".", ",");
}

function ValidationPassCell({ item }: { item: { validation: DraftScoreStatItem["validation"] } }) {
  if (item.validation.passPct === null) {
    return <span className="text-ink-3">—</span>;
  }
  const cls =
    item.validation.passPct >= 75
      ? "text-success"
      : item.validation.passPct >= 50
        ? "text-warning"
        : "text-error";
  return (
    <span
      className={`font-semibold ${cls}`}
      title={`Pass: ${item.validation.pass}, Warn: ${item.validation.warn}, Fail: ${item.validation.fail}`}
    >
      {formatPct(item.validation.passPct, 0)}
      <span className="ml-0.5 text-[10px] font-normal text-ink-3">({item.validation.total})</span>
    </span>
  );
}

function CompactAxisTable({
  title,
  items,
  formatKey,
}: {
  title: string;
  items: DraftScoreStatItem[];
  formatKey: (key: string) => string;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface-2/35">
      <div className="border-b border-line px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">{title}</p>
      </div>
      {items.length === 0 ? (
        <div className="px-3 py-4 text-center text-[11px] text-ink-3">Нет данных</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                <th className="px-3 py-1.5">Параметр</th>
                <th className="px-2 py-1.5 text-right" title="Средний балл за участие (сумма баллов / n, шкала 0..2)">
                  Ср. балл
                </th>
                <th className="px-2 py-1.5 text-right" title="Попарный винрейт (шаги 1..3)">
                  Win%
                </th>
                <th className="px-2 py-1.5 text-right" title="Места: 1-е (2б) / 2-е (1б) / 3-е (0б)">
                  1 / 2 / 3
                </th>
                <th className="px-2 py-1.5 text-right" title="Доля прогонов с 0 баллов (проиграл обоим)">
                  0 б.%
                </th>
                <th className="px-2 py-1.5 text-right" title="Pass% валидации, когда этот вариант победил">
                  Pass%
                </th>
                <th className="px-3 py-1.5 text-right">n</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {items.map((item, idx) => {
                const isLeader = idx === 0 && !item.lowSample && item.avgPoints > 1.0;
                const isWeak = !item.lowSample && item.zeroPct >= 40;
                return (
                  <tr
                    key={item.key}
                    className={`transition-colors hover:bg-surface-2/70 ${item.lowSample ? "opacity-75" : ""}`}
                    title={item.lowSample ? "Мало данных (меньше 3 участий)" : undefined}
                  >
                    <td className="max-w-[165px] px-3 py-2">
                      <span className="block truncate font-mono text-[11px] font-semibold text-ink" title={item.key}>
                        {formatKey(item.key)}
                      </span>
                    </td>
                    <td
                      className="px-2 py-2 text-right"
                      title={`Сумма баллов: ${item.points} б. за ${item.appearances} уч. (${item.points} / ${item.appearances} = ${formatAvgPoints(item.avgPoints)})`}
                    >
                      <span
                        className={`font-semibold ${
                          isLeader ? "text-primary" : isWeak ? "text-error" : "text-ink"
                        }`}
                      >
                        {formatAvgPoints(item.avgPoints)}
                      </span>
                      <span className="ml-1 text-[10px] text-ink-3">({item.points}б)</span>
                    </td>
                    <td className="px-2 py-2 text-right text-ink-2">
                      {formatPct(item.winRatePct, 0)}
                      <span className="ml-1 text-[10px] text-ink-3">
                        ({item.wins}/{item.matches})
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right text-[11px] text-ink-2">
                      <span className="font-semibold text-success">{item.first}</span>
                      <span className="text-ink-3">/</span>
                      <span>{item.second}</span>
                      <span className="text-ink-3">/</span>
                      <span className={item.third > 0 ? "font-semibold text-error" : "text-ink-3"}>
                        {item.third}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <span className={isWeak ? "font-semibold text-error" : "text-ink-3"}>
                        {formatPct(item.zeroPct, 0)}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <ValidationPassCell item={item} />
                    </td>
                    <td className="px-3 py-2 text-right text-ink-3">
                      {item.appearances}
                      {item.lowSample ? "*" : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AngleTempMatrix({
  angles,
  temperatures,
  pairs,
}: {
  angles: DraftScoreStatItem[];
  temperatures: DraftScoreStatItem[];
  pairs: DraftPairScoreItem[];
}) {
  const pairMap = new Map<string, DraftPairScoreItem>();
  for (const p of pairs) {
    pairMap.set(`${p.primary}::${p.secondary}`, p);
  }

  const tempCols = [...new Set([...temperatures.map((t) => t.key), ...pairs.map((p) => p.secondary)])].sort(
    (a, b) => {
      const na = Number.parseFloat(a);
      const nb = Number.parseFloat(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b);
    },
  );
  const angleRows = [
    ...angles.map((a) => a.key),
    ...[...new Set(pairs.map((p) => p.primary))].filter((k) => !angles.some((a) => a.key === k)),
  ];

  const reliablePairs = pairs.filter((p) => p.appearances >= 2);
  const topPairs = (reliablePairs.length > 0 ? reliablePairs : pairs).slice(0, 3);
  const worstPairs = [...(reliablePairs.length > 0 ? reliablePairs : pairs)]
    .sort((a, b) => b.zeroPct - a.zeroPct || a.avgPoints - b.avgPoints || b.appearances - a.appearances)
    .filter((p) => p.third > 0 || p.avgPoints < 1)
    .slice(0, 3);

  if (angleRows.length === 0 || tempCols.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-surface-2/40 py-6 text-center text-xs text-ink-3">
        Нет связок угол × температура за выбранный срез
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/30">
        <table className="w-full text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-3">
              <th className="px-3 py-2">Угол \ Температура</th>
              {tempCols.map((t) => (
                <th key={t} className="px-3 py-2 text-center font-mono">
                  t = {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {angleRows.map((angle) => (
              <tr key={angle}>
                <td className="px-3 py-2 font-mono text-[11px] font-semibold text-ink">{angle}</td>
                {tempCols.map((temp) => {
                  const cell = pairMap.get(`${angle}::${temp}`);
                  if (!cell) {
                    return (
                      <td key={temp} className="px-2 py-2 text-center text-[11px] text-ink-3">
                        —
                      </td>
                    );
                  }
                  const toneClass = cell.lowSample
                    ? "border-dashed border-line bg-surface/60 text-ink-2"
                    : cell.avgPoints >= 1.35
                      ? "border-success/35 bg-success/10 text-ink"
                      : cell.avgPoints <= 0.65 || cell.zeroPct >= 50
                        ? "border-error/35 bg-error/10 text-ink"
                        : "border-line bg-surface text-ink";
                  return (
                    <td key={temp} className="px-2 py-1.5 text-center">
                      <div
                        className={`rounded-lg border px-2 py-1.5 transition-colors ${toneClass}`}
                        title={[
                          `${angle} × t=${temp}`,
                          `Ср. балл: ${formatAvgPoints(cell.avgPoints)} / 2.00 (${cell.points} б. за ${cell.appearances} уч.)`,
                          `Попарно: ${formatPct(cell.winRatePct, 1)} (${cell.wins}/${cell.matches})`,
                          `Места 1/2/3: ${cell.first}/${cell.second}/${cell.third} (0 б.: ${formatPct(cell.zeroPct, 0)})`,
                          cell.validation.passPct !== null
                            ? `Валидация победителя: Pass ${formatPct(cell.validation.passPct, 0)} (${cell.validation.pass}/${cell.validation.total})`
                            : null,
                          cell.lowSample ? "Мало данных (n < 3)" : null,
                        ]
                          .filter(Boolean)
                          .join("\n")}
                      >
                        <div className="flex items-baseline justify-center gap-1.5">
                          <span className="font-semibold">{formatPct(cell.winRatePct, 0)}</span>
                          <span className="text-[10px] text-ink-3">
                            {formatAvgPoints(cell.avgPoints)}б
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-ink-3">
                          {cell.first}/{cell.second}/{cell.third} · n={cell.appearances}
                          {cell.lowSample ? "*" : ""}
                        </div>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(topPairs.length > 0 || worstPairs.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2 text-[11px] tabular-nums">
          {topPairs.length > 0 ? (
            <div className="rounded-xl border border-line bg-surface-2/40 px-3 py-2">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-success">
                Лучшие связки (сглаженный рейтинг)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {topPairs.map((p) => (
                  <span
                    key={`${p.primary}::${p.secondary}`}
                    className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                  >
                    <span className="font-mono font-semibold text-ink">
                      {p.primary} · t={p.secondary}
                    </span>{" "}
                    {formatAvgPoints(p.avgPoints)}б · {formatPct(p.winRatePct, 0)} (n={p.appearances})
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {worstPairs.length > 0 ? (
            <div className="rounded-xl border border-line bg-surface-2/40 px-3 py-2">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-error">
                Проигрывающие связки (чаще 0 б.)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {worstPairs.map((p) => (
                  <span
                    key={`${p.primary}::${p.secondary}`}
                    className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                  >
                    <span className="font-mono font-semibold text-ink">
                      {p.primary} · t={p.secondary}
                    </span>{" "}
                    0б: {formatPct(p.zeroPct, 0)} · {formatAvgPoints(p.avgPoints)}б (n={p.appearances})
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function PairScoreTable({
  items,
  primaryHeader,
  secondaryHeader,
  formatSecondary,
}: {
  items: DraftPairScoreItem[];
  primaryHeader: string;
  secondaryHeader: string;
  formatSecondary?: (v: string) => string;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-surface-2/40 py-6 text-center text-xs text-ink-3">
        Нет данных по этому пересечению
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/35">
      <table className="w-full text-left text-xs tabular-nums">
        <thead>
          <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
            <th className="px-3 py-2">{primaryHeader}</th>
            <th className="px-2.5 py-2">{secondaryHeader}</th>
            <th className="px-2.5 py-2 text-right">Ср. балл</th>
            <th className="px-2.5 py-2 text-right">Попарно Win%</th>
            <th className="px-2.5 py-2 text-right">1 / 2 / 3</th>
            <th className="px-2.5 py-2 text-right">0 б.%</th>
            <th className="px-2.5 py-2 text-right">Pass%</th>
            <th className="px-3 py-2 text-right">n</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {items.map((item) => (
            <tr
              key={`${item.primary}::${item.secondary}`}
              className={`transition-colors hover:bg-surface-2/70 ${item.lowSample ? "opacity-75" : ""}`}
            >
              <td className="max-w-[200px] px-3 py-2 font-mono text-[11px] font-semibold text-ink">
                <span className="block truncate" title={item.primary}>
                  {item.primary}
                </span>
              </td>
              <td className="px-2.5 py-2 font-mono text-[11px] text-ink-2">
                {formatSecondary ? formatSecondary(item.secondary) : item.secondary}
              </td>
              <td className="px-2.5 py-2 text-right font-semibold text-ink">
                {formatAvgPoints(item.avgPoints)}
              </td>
              <td className="px-2.5 py-2 text-right text-ink-2">
                {formatPct(item.winRatePct, 0)}{" "}
                <span className="text-[10px] text-ink-3">
                  ({item.wins}/{item.matches})
                </span>
              </td>
              <td className="px-2.5 py-2 text-right text-[11px] text-ink-2">
                <span className="font-semibold text-success">{item.first}</span>/
                <span>{item.second}</span>/
                <span className={item.third > 0 ? "font-semibold text-error" : "text-ink-3"}>
                  {item.third}
                </span>
              </td>
              <td className="px-2.5 py-2 text-right text-ink-3">{formatPct(item.zeroPct, 0)}</td>
              <td className="px-2.5 py-2 text-right">
                <ValidationPassCell item={item} />
              </td>
              <td className="px-3 py-2 text-right text-ink-3">
                {item.appearances}
                {item.lowSample ? "*" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TiebreakerSummary({ data }: { data: DraftJudgeStageStats }) {
  if (data.tiebreakerCount === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-surface-2/40 py-6 text-center text-xs text-ink-3">
        Циклов Кондорсе (1:1:1 · шаг 4) за выбранный срез ещё не было
      </div>
    );
  }
  const posTotal = data.bias.tiebreakerPosTotal;
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <div className="grid gap-2 sm:grid-cols-3">
        {[
          { label: "Позиция #1 (leftLabel)", wins: data.bias.tiebreakerPos1Wins },
          { label: "Позиция #2 (rightLabel)", wins: data.bias.tiebreakerPos2Wins },
          { label: "Позиция #3 (thirdLabel)", wins: data.bias.tiebreakerPos3Wins },
        ].map((p) => (
          <div key={p.label} className="rounded-xl border border-line bg-surface-2/50 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              {p.label}
            </p>
            <p className="mt-1 font-sans text-base font-semibold text-ink">
              {posTotal > 0 ? formatPct((p.wins / posTotal) * 100, 1) : "—"}
              <span className="ml-1.5 text-[11px] font-normal text-ink-3">({p.wins} побед)</span>
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-2 sm:grid-cols-3 text-[11px]">
        {[
          { title: "Победы в шаге 4 · Углы", list: data.tiebreaker.byAngle, fmt: (k: string) => k },
          {
            title: "Победы в шаге 4 · Температуры",
            list: data.tiebreaker.byTemperature,
            fmt: (k: string) => `t=${k}`,
          },
          { title: "Победы в шаге 4 · Модели", list: data.tiebreaker.byModel, fmt: (k: string) => k },
        ].map((group) => (
          <div key={group.title} className="rounded-xl border border-line bg-surface-2/35 p-2.5">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              {group.title}
            </p>
            {group.list.length === 0 ? (
              <span className="text-ink-3">—</span>
            ) : (
              <div className="flex flex-wrap gap-1">
                {group.list.map((item) => (
                  <span
                    key={item.key}
                    className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-line text-ink-2"
                  >
                    <span className="font-mono font-semibold text-ink">{group.fmt(item.key)}</span>{" "}
                    ×{item.wins}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function DraftJudgeStatsCard({ stats }: { stats: StatsDraftJudgeData | null | undefined }) {
  const [selectedProfile, setSelectedProfile] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<IntersectionTab>("angle_temp");

  const availableProfiles = Array.isArray(stats?.availableProfiles) ? stats.availableProfiles : [];
  const byProfile = stats?.byProfile ?? {};
  const fallbackEmpty: DraftJudgeStageStats = {
    totalJudges: 0,
    tiebreakerCount: 0,
    cycleRatePct: 0,
    pairwiseMatches: 0,
    bias: {
      leftWins: 0,
      rightWins: 0,
      leftWinPct: null,
      longerWins: 0,
      shorterWins: 0,
      longerWinPct: null,
      tiebreakerPos1Wins: 0,
      tiebreakerPos2Wins: 0,
      tiebreakerPos3Wins: 0,
      tiebreakerPosTotal: 0,
    },
    byAngle: [],
    byTemperature: [],
    byModel: [],
    angleByTemperature: [],
    modelByTemperature: [],
    modelByAngle: [],
    headToHeadAngles: [],
    tiebreaker: { byAngle: [], byTemperature: [], byModel: [] },
  };
  const allStats = stats?.all ?? fallbackEmpty;

  const profileTabs = ["all", ...availableProfiles];
  const effectiveProfile =
    selectedProfile !== "all" && byProfile[selectedProfile] ? selectedProfile : "all";
  const current: DraftJudgeStageStats =
    effectiveProfile === "all" ? allStats : byProfile[effectiveProfile];

  return (
    <StudioCard>
      <StudioCardHeader
        title="Турнир драфтов (DraftJudge · Round-Robin ×3)"
        subtitle="Баллы 2 / 1 / 0 (при цикле Кондорсе 2 / 1 / 1), попарные винрейты, связки и Pass% валидации · * n < 3"
        right={
          profileTabs.length > 1 ? (
            <div className="inline-flex flex-wrap rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
              {profileTabs.map((prof) => {
                const active = prof === effectiveProfile;
                return (
                  <button
                    key={prof}
                    type="button"
                    onClick={() => setSelectedProfile(prof)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      active ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                    }`}
                  >
                    {MODEL_PROFILE_LABELS[prof] ?? prof}
                  </button>
                );
              })}
            </div>
          ) : null
        }
      />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={effectiveProfile}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          className="space-y-4 p-4"
        >
          {current.totalJudges === 0 ? (
            <div className="flex min-h-[160px] items-center justify-center rounded-xl border border-dashed border-line bg-surface-2/40 px-4 text-center text-xs text-ink-3">
              Нет Round-Robin прогонов DraftJudge (3 попарных шага) для выбранного профиля и периода
            </div>
          ) : (
            <>
              {/* 4 KPI-карточки турнира и контроля bias */}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs tabular-nums">
                <div className="rounded-xl bg-surface-2/60 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Турниров Round-Robin
                  </p>
                  <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                    {current.totalJudges}
                  </p>
                  <p className="text-[10px] text-ink-3">{current.pairwiseMatches} попарных матчей</p>
                </div>

                <div className="rounded-xl bg-surface-2/60 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Циклы Кондорсе (шаг 4)
                  </p>
                  <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                    {formatPct(current.cycleRatePct, 1)}
                  </p>
                  <p className="text-[10px] text-ink-3">
                    {current.tiebreakerCount} из {current.totalJudges} прогонов
                  </p>
                </div>

                <div className="rounded-xl bg-surface-2/60 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Позиция (L / R · шаг 4)
                  </p>
                  <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                    {current.bias.leftWinPct !== null ? formatPct(current.bias.leftWinPct, 1) : "—"}
                  </p>
                  <p className="text-[10px] text-ink-3">
                    L {current.bias.leftWins} : R {current.bias.rightWins}
                    {current.bias.tiebreakerPosTotal > 0
                      ? ` · ш.4: ${current.bias.tiebreakerPos1Wins}/${current.bias.tiebreakerPos2Wins}/${current.bias.tiebreakerPos3Wins}`
                      : ""}
                  </p>
                </div>

                <div className="rounded-xl bg-surface-2/60 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Длина (longer / shorter)
                  </p>
                  <p className="mt-1 font-sans text-lg font-semibold tracking-tight text-ink">
                    {current.bias.longerWinPct !== null ? formatPct(current.bias.longerWinPct, 1) : "—"}
                  </p>
                  <p className="text-[10px] text-ink-3">
                    +{current.bias.longerWins} : −{current.bias.shorterWins}
                  </p>
                </div>
              </div>

              {/* Температуры и Модели бок о бок */}
              <div className="grid gap-3 lg:grid-cols-2">
                <CompactAxisTable
                  title="Температуры (баллы и места)"
                  items={current.byTemperature}
                  formatKey={(k) => `t = ${k}`}
                />
                <CompactAxisTable
                  title="Модели драфтов (баллы и места)"
                  items={current.byModel}
                  formatKey={(k) => k}
                />
              </div>

              {/* Полная таблица углов подачи */}
              <div className="overflow-hidden rounded-xl border border-line bg-surface-2/35">
                <div className="border-b border-line px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Углы подачи — рейтинг по баллам (сортировка со сглаживанием малых выборок)
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                        <th className="px-3 py-2">Угол</th>
                        <th className="px-2.5 py-2 text-right">Ср. балл (0–2)</th>
                        <th className="px-2.5 py-2 text-right">Попарно Win%</th>
                        <th className="px-2.5 py-2 text-right">1-е (2б)</th>
                        <th className="px-2.5 py-2 text-right">2-е (1б)</th>
                        <th className="px-2.5 py-2 text-right">3-е (0б)</th>
                        <th className="px-2.5 py-2 text-right">Pass% вал.</th>
                        <th className="px-3 py-2 text-right">Участий</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/70">
                      {current.byAngle.map((angle, idx) => {
                        const isLeader = idx === 0 && !angle.lowSample && angle.avgPoints > 1.0;
                        const isWeak = !angle.lowSample && angle.zeroPct >= 40;
                        return (
                          <tr
                            key={angle.key}
                            className={`transition-colors hover:bg-surface-2/70 ${angle.lowSample ? "opacity-75" : ""}`}
                          >
                            <td className="max-w-[320px] px-3 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px] font-semibold text-ink">
                                  {angle.key}
                                </span>
                                {angle.lowSample ? (
                                  <span className="rounded bg-surface px-1.5 py-0.5 text-[9px] text-ink-3 ring-1 ring-line">
                                    мало данных
                                  </span>
                                ) : null}
                              </div>
                              {angle.instruction ? (
                                <p
                                  className="mt-0.5 truncate text-[11px] text-ink-3"
                                  title={angle.instruction}
                                >
                                  {angle.instruction}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-2.5 py-2.5 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-surface sm:block">
                                  <div
                                    className={`h-full rounded-full ${
                                      isLeader ? "bg-primary" : isWeak ? "bg-error" : "bg-info"
                                    }`}
                                    style={{ width: `${Math.min(100, angle.scorePct)}%` }}
                                  />
                                </div>
                                <span
                                  className={`font-semibold ${
                                    isLeader ? "text-primary" : isWeak ? "text-error" : "text-ink"
                                  }`}
                                >
                                  {formatAvgPoints(angle.avgPoints)}
                                </span>
                              </div>
                              <p className="text-[10px] text-ink-3">{angle.points} б.</p>
                            </td>
                            <td className="px-2.5 py-2.5 text-right text-ink-2">
                              <span className="font-semibold text-ink">
                                {formatPct(angle.winRatePct, 0)}
                              </span>
                              <span className="ml-1 text-[10px] text-ink-3">
                                ({angle.wins}/{angle.matches})
                              </span>
                            </td>
                            <td className="px-2.5 py-2.5 text-right font-semibold text-success">
                              {angle.first}
                            </td>
                            <td className="px-2.5 py-2.5 text-right text-ink-2">{angle.second}</td>
                            <td className="px-2.5 py-2.5 text-right">
                              <span className={isWeak ? "font-semibold text-error" : "text-ink-2"}>
                                {angle.third}
                              </span>
                              <span className="ml-1 text-[10px] text-ink-3">
                                ({formatPct(angle.zeroPct, 0)})
                              </span>
                            </td>
                            <td className="px-2.5 py-2.5 text-right">
                              <ValidationPassCell item={angle} />
                            </td>
                            <td className="px-3 py-2.5 text-right text-ink-3">
                              {angle.appearances}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Вкладки пересечений и тай-брейков */}
              <div className="space-y-3 border-t border-line pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Связки, пересечения и тай-брейки
                  </p>
                  <div className="inline-flex flex-wrap rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
                    {INTERSECTION_TABS.map((tab) => {
                      const active = tab.id === activeTab;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveTab(tab.id)}
                          className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                            active ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {activeTab === "angle_temp" ? (
                  <AngleTempMatrix
                    angles={current.byAngle}
                    temperatures={current.byTemperature}
                    pairs={current.angleByTemperature}
                  />
                ) : activeTab === "model_temp" ? (
                  <PairScoreTable
                    items={current.modelByTemperature}
                    primaryHeader="Модель"
                    secondaryHeader="Температура"
                    formatSecondary={(v) => `t = ${v}`}
                  />
                ) : activeTab === "model_angle" ? (
                  <PairScoreTable
                    items={current.modelByAngle}
                    primaryHeader="Модель"
                    secondaryHeader="Угол"
                  />
                ) : activeTab === "h2h" ? (
                  current.headToHeadAngles.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line bg-surface-2/40 py-6 text-center text-xs text-ink-3">
                      Нет личных встреч углов за выбранный срез
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/35">
                      <table className="w-full text-left text-xs tabular-nums">
                        <thead>
                          <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-3">
                            <th className="px-3 py-2">Head-to-head углы</th>
                            <th className="px-3 py-2 text-right">Счёт (матчи)</th>
                            <th className="px-3 py-2 text-right">Win% (A)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/70">
                          {current.headToHeadAngles.slice(0, 15).map((row) => (
                            <tr key={`${row.angleA}-${row.angleB}`}>
                              <td className="px-3 py-2 font-mono text-[11px] text-ink">
                                {row.angleA} <span className="text-ink-3">vs</span> {row.angleB}
                              </td>
                              <td className="px-3 py-2 text-right text-ink-2">
                                {row.winsA} : {row.winsB}{" "}
                                <span className="text-ink-3">({row.matches})</span>
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-ink">
                                {formatPct(row.winRateAPct, 0)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : (
                  <TiebreakerSummary data={current} />
                )}
              </div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </StudioCard>
  );
}
