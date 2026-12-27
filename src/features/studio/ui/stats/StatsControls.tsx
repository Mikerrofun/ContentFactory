"use client";
// Верхняя панель управления вкладкой «Статистика»:
// 3 режима (Cron / Dev + calibration / Общий), фильтры периода/пиллара/профиля,
// индикатор свежести, активные прогоны и кнопка запуска 4-шагового цикла обновления.
import { Activity, CalendarRange, RefreshCw } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { PillTabs, type PillTabOption } from "../common/PillTabs";
import {
  MODEL_PROFILE_LABELS,
  PILLAR_SHORT_LABELS,
  type ActiveRunsBySource,
  type PillarFilter,
  type StatsFilterState,
  type StatsMode,
  type StatsPeriod,
  type StatsSyncPhase,
} from "../../model/stats.types";

const MODE_OPTIONS: ReadonlyArray<PillTabOption<StatsMode>> = [
  { id: "cron", label: "Cron", hint: "Подробная статистика продакшн-контура" },
  { id: "dev", label: "Dev", hint: "Подробная статистика разработки и отладки" },
  { id: "summary", label: "Общий", hint: "Краткая сводка бюджета и сравнение контуров" },
];

const PERIOD_OPTIONS: ReadonlyArray<PillTabOption<StatsPeriod>> = [
  { id: "7d", label: "7д", hint: "Последние 7 дней" },
  { id: "30d", label: "30д", hint: "Последние 30 дней" },
  { id: "90d", label: "90д", hint: "Последние 90 дней" },
  { id: "all", label: "Всё", hint: "Весь доступный период" },
  { id: "custom", label: "Даты", hint: "Свой диапазон дат" },
];

const PILLAR_OPTIONS: ReadonlyArray<{ id: PillarFilter; label: string }> = [
  { id: "all", label: "Все пиллары" },
  { id: "proof", label: PILLAR_SHORT_LABELS.proof },
  { id: "method", label: PILLAR_SHORT_LABELS.method },
  { id: "trust", label: PILLAR_SHORT_LABELS.trust },
  { id: "human", label: PILLAR_SHORT_LABELS.human },
];

const PROFILE_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: MODEL_PROFILE_LABELS.all },
  { id: "base", label: MODEL_PROFILE_LABELS.base },
  { id: "gemini", label: MODEL_PROFILE_LABELS.gemini },
  { id: "claudehub", label: MODEL_PROFILE_LABELS.claudehub },
];

function formatSyncTime(iso: string | null): string {
  if (!iso) return "не синхронизировано";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "недавно";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function StatsControls({
  filter,
  phase,
  lastSyncedAt,
  activeRunsBySource,
  onFilterChange,
  onRefresh,
}: {
  filter: StatsFilterState;
  phase: StatsSyncPhase;
  lastSyncedAt: string | null;
  activeRunsBySource: ActiveRunsBySource;
  onFilterChange: (patch: Partial<StatsFilterState>) => void;
  onRefresh: () => void;
}) {
  const isBusy = phase === "syncing" || phase === "loading";
  const detailed = filter.mode !== "summary";

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)] sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <PillTabs
            options={MODE_OPTIONS}
            value={filter.mode}
            onChange={(mode) => onFilterChange({ mode })}
            ariaLabel="Режим статистики"
          />

          {filter.mode === "dev" ? (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:border-primary/40 hover:text-ink">
              <input
                type="checkbox"
                checked={filter.includeCalibration}
                onChange={(e) => onFilterChange({ includeCalibration: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-line-strong accent-primary"
              />
              <span>+ calibration</span>
            </label>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeRunsBySource.total > 0 ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-info-soft px-2.5 py-1 text-[11px] font-semibold text-info"
              title={`В работе: Cron ${activeRunsBySource.cron}, Dev ${activeRunsBySource.dev}, Calibration ${activeRunsBySource.calibration}`}
            >
              <Activity size={12} strokeWidth={2.2} className="animate-pulse" aria-hidden="true" />
              В работе: {activeRunsBySource.total}
            </span>
          ) : null}

          <span className="hidden text-[11px] text-ink-3 sm:inline">
            {phase === "syncing"
              ? "Проверяю свежесть…"
              : phase === "loading"
                ? "Загружаю срез…"
                : `Обновлено: ${formatSyncTime(lastSyncedAt)}`}
          </span>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isBusy}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-60",
            )}
          >
            <RefreshCw
              size={13}
              strokeWidth={2}
              className={cn(isBusy && "animate-spin text-primary")}
              aria-hidden="true"
            />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <PillTabs
            options={PERIOD_OPTIONS}
            value={filter.period}
            onChange={(period) => onFilterChange({ period })}
            ariaLabel="Период статистики"
          />

          {filter.period === "custom" ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface-2/60 px-2.5 py-1 text-xs">
              <CalendarRange size={13} className="text-ink-3" aria-hidden="true" />
              <input
                type="date"
                value={filter.from}
                onChange={(e) => onFilterChange({ from: e.target.value })}
                aria-label="Дата с"
                className="bg-transparent text-xs font-medium text-ink outline-none"
              />
              <span className="text-ink-3">—</span>
              <input
                type="date"
                value={filter.to}
                onChange={(e) => onFilterChange({ to: e.target.value })}
                aria-label="Дата по"
                className="bg-transparent text-xs font-medium text-ink outline-none"
              />
            </div>
          ) : null}
        </div>

        {detailed ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filter.pillar}
              onChange={(e) => onFilterChange({ pillar: e.target.value as PillarFilter })}
              aria-label="Фильтр по пиллару"
              className="h-8 rounded-full border border-line bg-surface-2 px-3 text-xs font-medium text-ink outline-none transition-colors hover:border-primary/40 focus:border-primary"
            >
              {PILLAR_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={filter.profile}
              onChange={(e) => onFilterChange({ profile: e.target.value })}
              aria-label="Фильтр по профилю моделей"
              className="h-8 rounded-full border border-line bg-surface-2 px-3 text-xs font-medium text-ink outline-none transition-colors hover:border-primary/40 focus:border-primary"
            >
              {PROFILE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
    </div>
  );
}
