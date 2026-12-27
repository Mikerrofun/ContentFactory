"use client";
// Радар моделей со свитчером Все | Base (OpenRouter) | Gemini | ClaudeHub.
// Переключение мгновенное на клиенте по предрассчитанному modelRadar.byProfile.
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ERROR_CATALOG } from "@/shared/lib/error-codes";
import { formatCents, formatMs, formatPct, formatUsd } from "../../../lib/format";
import {
  MODEL_PROFILE_LABELS,
  type ModelRadarRow,
  type StatsModelRadarData,
} from "../../../model/stats.types";
import { StudioCard, StudioCardHeader } from "../../common/StudioCard";

function RateMeter({ valuePct, tone }: { valuePct: number; tone: "error" | "warning" | "primary" }) {
  const barClass =
    tone === "error"
      ? valuePct >= 15
        ? "bg-error"
        : valuePct > 0
          ? "bg-warning"
          : "bg-success/50"
      : tone === "warning"
        ? valuePct >= 20
          ? "bg-warning"
          : "bg-info/80"
        : "bg-primary";

  return (
    <div className="flex items-center justify-end gap-2">
      <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-surface-2 sm:block">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.min(100, Math.max(0, valuePct))}%` }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className={`h-full rounded-full ${barClass}`}
        />
      </div>
      <span className="w-11 text-right tabular-nums">{formatPct(valuePct, 1)}</span>
    </div>
  );
}

export function ModelRadarSection({ modelRadar }: { modelRadar: StatsModelRadarData }) {
  const [selectedProfile, setSelectedProfile] = useState<string>("all");

  const profileTabs = ["all", ...modelRadar.availableProfiles];
  const rows: ModelRadarRow[] =
    selectedProfile === "all"
      ? modelRadar.all
      : (modelRadar.byProfile[selectedProfile] ?? []);

  return (
    <StudioCard>
      <StudioCardHeader
        title="Радар моделей"
        subtitle="Надёжность, фоллбеки, потери и средняя скорость по каждой модели"
        right={
          <div className="inline-flex flex-wrap rounded-lg border border-line bg-surface-2 p-0.5 text-[11px]">
            {profileTabs.map((prof) => {
              const active = prof === selectedProfile;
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
        }
      />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={selectedProfile}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
        >
          {rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-ink-3">
              Нет вызовов моделей для выбранного профиля
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    <th className="px-4 py-2.5">Модель</th>
                    <th className="px-3 py-2.5 text-right">Вызовы</th>
                    <th className="px-3 py-2.5 text-right">Ошибки %</th>
                    <th className="px-3 py-2.5 text-right">Фоллбек %</th>
                    <th className="px-3 py-2.5 text-right">Потери %</th>
                    <th className="px-3 py-2.5 text-right">Попытки</th>
                    <th className="px-3 py-2.5 text-right">Ср. время</th>
                    <th className="px-3 py-2.5 text-right">Цена / вызов</th>
                    <th className="px-4 py-2.5">Топ ошибок</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {rows.map((row) => (
                    <tr key={row.model} className="transition-colors hover:bg-surface-2/60">
                      <td className="max-w-[230px] px-4 py-3">
                        <p className="truncate font-mono text-[11px] font-semibold text-ink" title={row.model}>
                          {row.model}
                        </p>
                        <p className="mt-0.5 text-[10px] text-ink-3">
                          всего {formatCents(row.cost)} ({formatUsd(row.cost)})
                        </p>
                      </td>
                      <td className="px-3 py-3 text-right font-medium text-ink">{row.calls}</td>
                      <td className="px-3 py-3 text-right">
                        <RateMeter valuePct={row.errorRatePct} tone="error" />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <RateMeter valuePct={row.fallbackRatePct} tone="warning" />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <RateMeter valuePct={row.wastedSharePct} tone="error" />
                      </td>
                      <td className="px-3 py-3 text-right text-ink-2">
                        {row.avgAttempts.toFixed(2).replace(".", ",")}
                      </td>
                      <td className="px-3 py-3 text-right text-ink-2">
                        {row.avgDurationMs !== null ? formatMs(row.avgDurationMs) : "—"}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <p className="font-medium text-ink">{formatCents(row.avgCostPerCall)}</p>
                        <p className="text-[10px] text-ink-3">{formatUsd(row.avgCostPerCall)}</p>
                      </td>
                      <td className="px-4 py-3">
                        {row.topErrorCodes.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {row.topErrorCodes.map((e) => (
                              <span
                                key={e.code}
                                title={ERROR_CATALOG[e.code]?.description}
                                className="rounded-md bg-error-soft px-1.5 py-0.5 text-[10px] font-semibold text-error"
                              >
                                {ERROR_CATALOG[e.code]?.label ?? e.code} ×{e.count}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </StudioCard>
  );
}
