"use client";
// Аккуратная заглушка для режима без завершённых прогонов (например, Cron до запуска Этапа 5).
import { Inbox } from "lucide-react";
import type { StatsMode } from "../../model/stats.types";

const MODE_COPY: Record<StatsMode, { title: string; subtitle: string; actionLabel?: string; targetMode?: StatsMode }> = {
  cron: {
    title: "Прогонов в режиме Cron пока нет",
    subtitle:
      "Здесь появится продакшн-статистика после запуска автоматического расписания (Этап 5). Переключитесь в Dev, чтобы изучить текущие тестовые прогоны.",
    actionLabel: "Перейти в Dev",
    targetMode: "dev",
  },
  dev: {
    title: "Завершённых прогонов Dev за выбранный срез нет",
    subtitle:
      "Попробуйте расширить период («30д» или «Всё»), сбросить фильтры пиллара/профиля или включить calibration.",
  },
  summary: {
    title: "Завершённых прогонов за выбранный период пока нет",
    subtitle:
      "Как только завершится первый прогон пайплайна, здесь появятся сводные метрики бюджета и сравнение контуров.",
  },
};

export function EmptyModeCard({
  mode,
  onSwitchMode,
}: {
  mode: StatsMode;
  onSwitchMode: (mode: StatsMode) => void;
}) {
  const copy = MODE_COPY[mode];
  return (
    <section className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center shadow-[var(--shadow-card)]">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-2 text-ink-3">
        <Inbox size={20} strokeWidth={1.8} aria-hidden="true" />
      </div>
      <h2 className="mt-4 font-display text-xl font-semibold tracking-tight text-ink">
        {copy.title}
      </h2>
      <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-ink-2">{copy.subtitle}</p>
      {copy.targetMode && copy.actionLabel ? (
        <button
          type="button"
          onClick={() => onSwitchMode(copy.targetMode!)}
          className="mt-4 inline-flex items-center rounded-full bg-primary px-4 py-2 text-xs font-semibold text-on-primary shadow-xs transition-opacity hover:opacity-90"
        >
          {copy.actionLabel}
        </button>
      ) : null}
    </section>
  );
}
