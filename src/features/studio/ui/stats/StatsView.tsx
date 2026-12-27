"use client";
// Тонкий контейнер вкладки «Статистика» User Studio:
// подписывается на stats.store.ts через useSyncExternalStore и запускает 4-шаговый цикл обновления.
import { useEffect, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useSession } from "@/features/auth/model/use-session";
import { StudioPageHeader } from "../common/StudioPageHeader";
import { RESERVED_LEARNING_SLOTS } from "../../model/stats.types";
import {
  getStatsStoreSnapshot,
  subscribeStatsStore,
  syncAndLoadStats,
  updateRunsFilter,
  updateStatsFilter,
} from "../../model/stats.store";
import { EmptyModeCard } from "./EmptyModeCard";
import { ReservedSection } from "./ReservedSection";
import { StatsAnchorNav } from "./StatsAnchorNav";
import { StatsControls } from "./StatsControls";
import { EconomicsSection } from "./sections/EconomicsSection";
import { InventorySection } from "./sections/InventorySection";
import { QualitySection } from "./sections/QualitySection";
import { ReliabilitySection } from "./sections/ReliabilitySection";
import { RunsRegistrySection } from "./sections/RunsRegistrySection";
import { SummaryOverviewSection } from "./sections/SummaryOverviewSection";

const VIEW_TRANSITION = { duration: 0.2, ease: "easeOut" } as const;

export function StatsView() {
  const { data: sessionData } = useSession();
  const isDev = Boolean(sessionData?.authenticated && sessionData.role === "dev");
  const snap = useSyncExternalStore(
    subscribeStatsStore,
    getStatsStoreSnapshot,
    getStatsStoreSnapshot,
  );

  useEffect(() => {
    void syncAndLoadStats({ auto: true });
  }, []);

  const dashboard = snap.dashboard;
  const isDetailed = snap.filter.mode !== "summary";

  const handleFilterByHash = (hash: string) => {
    updateRunsFilter({ promptConfigHash: hash });
    const runsEl = document.getElementById("runs");
    if (runsEl) runsEl.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const viewKey = !dashboard
    ? "loading"
    : dashboard.isEmpty
      ? `empty-${snap.filter.mode}`
      : snap.filter.mode === "summary"
        ? "summary"
        : `detailed-${snap.filter.mode}`;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <StudioPageHeader
          eyebrow={<span>User Studio · Аналитика конвейера</span>}
          title="Статистика конвейера"
          description="Расходы и потери, раздельные ошибки пайплайна и валидации, радар моделей, маркеры качества и запас базы знаний."
        />

        <StatsControls
          filter={snap.filter}
          phase={snap.phase}
          lastSyncedAt={snap.lastSyncedAt}
          activeRunsBySource={snap.activeRunsBySource}
          onFilterChange={(patch) => void updateStatsFilter(patch)}
          onRefresh={() => void syncAndLoadStats({ auto: false })}
        />

        {snap.error ? (
          <div
            role="alert"
            className="rounded-2xl border border-error/30 bg-error-soft px-4 py-3 text-xs text-error"
          >
            {snap.error}
          </div>
        ) : null}

        {isDetailed && dashboard && !dashboard.isEmpty ? <StatsAnchorNav /> : null}

        <AnimatePresence mode="wait" initial={false}>
          {!dashboard ? (
            <motion.div
              key={viewKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={VIEW_TRANSITION}
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-2xl border border-line bg-surface p-10 text-xs text-ink-3 shadow-[var(--shadow-card)]"
            >
              <Loader2 size={22} className="animate-spin text-primary" aria-hidden="true" />
              <p>
                {snap.phase === "syncing"
                  ? "Проверяем свежесть роллапов и базы знаний…"
                  : "Загружаем данные статистики…"}
              </p>
            </motion.div>
          ) : dashboard.isEmpty ? (
            <motion.div
              key={viewKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={VIEW_TRANSITION}
              className="space-y-8"
            >
              <EmptyModeCard
                mode={snap.filter.mode}
                onSwitchMode={(mode) => void updateStatsFilter({ mode })}
              />
              <InventorySection inventory={dashboard.inventory} />
              {isDetailed ? <ReservedSection reserved={RESERVED_LEARNING_SLOTS} /> : null}
            </motion.div>
          ) : snap.filter.mode === "summary" && dashboard.summary ? (
            <motion.div
              key={viewKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={VIEW_TRANSITION}
            >
              <SummaryOverviewSection
                summary={dashboard.summary}
                inventory={dashboard.inventory}
                periodLabel={dashboard.periodLabel}
                onSelectMode={(mode) => void updateStatsFilter({ mode })}
              />
            </motion.div>
          ) : (
            <motion.div
              key={viewKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={VIEW_TRANSITION}
              className="space-y-10"
            >
              {dashboard.economics ? (
                <EconomicsSection
                  economics={dashboard.economics}
                  mode={snap.filter.mode}
                  periodLabel={dashboard.periodLabel}
                  revisionMarkers={dashboard.revisionMarkers}
                />
              ) : null}

              {dashboard.reliability && dashboard.modelRadar ? (
                <ReliabilitySection
                  reliability={dashboard.reliability}
                  modelRadar={dashboard.modelRadar}
                  isDev={isDev}
                />
              ) : null}

              {dashboard.quality ? (
                <QualitySection quality={dashboard.quality} onFilterByHash={handleFilterByHash} />
              ) : null}

              <InventorySection inventory={dashboard.inventory} />

              <RunsRegistrySection
                runs={snap.runs}
                runsFilter={snap.runsFilter}
                loading={snap.runsLoading}
                error={snap.runsError}
                isDev={isDev}
                onRunsFilterChange={updateRunsFilter}
              />

              <ReservedSection reserved={RESERVED_LEARNING_SLOTS} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
