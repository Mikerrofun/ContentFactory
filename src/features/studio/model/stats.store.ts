// Внешний клиентский стор статистики (useSyncExternalStore + localStorage v2 по syncToken).
// Реализует экономный 4-шаговый цикл с кэшированием dashboard + defaultRuns и 60s auto-cooldown.
import {
  fetchStatsDashboard,
  fetchStatsRuns,
  requestStatisticsUpdate,
} from "../api/stats.api";
import {
  buildFilterCacheKey,
  getCachedDashboard,
  invalidateStatsCache,
  readStatsCache,
  saveCachedDashboard,
  saveCachedDefaultRuns,
  saveCacheMeta,
} from "../lib/stats-cache";
import type {
  StatsFilterState,
  StatsRunsFilterState,
  StatsStoreSnapshot,
} from "./stats.types";

// Cooldown (60 сек) для автоматической сверки при переходах между вкладками Studio.
// На явный клик по кнопке «Обновить» (auto: false) cooldown не распространяется.
export const AUTO_SYNC_COOLDOWN_MS = 60_000;

const DEFAULT_FILTER: StatsFilterState = {
  mode: "cron",
  period: "7d",
  from: "",
  to: "",
  pillar: "all",
  profile: "all",
  includeCalibration: false,
};

const DEFAULT_RUNS_FILTER: StatsRunsFilterState = {
  status: "all",
  errorCode: "all",
  promptConfigHash: "",
  search: "",
  page: 1,
  limit: 20,
};

const EMPTY_ACTIVE_RUNS = { cron: 0, dev: 0, calibration: 0, total: 0 };

// Начальное состояние одинаково на SSR и первом клиентском рендере; localStorage читается в syncAndLoadStats().
let state: StatsStoreSnapshot = {
  hydrated: false,
  phase: "idle",
  error: null,
  filter: { ...DEFAULT_FILTER },
  runsFilter: { ...DEFAULT_RUNS_FILTER },
  syncToken: null,
  lastSyncedAt: null,
  lastCheckedAtMs: null,
  activeRunsBySource: { ...EMPTY_ACTIVE_RUNS },
  dashboard: null,
  runs: null,
  runsLoading: false,
  runsError: null,
};

const listeners = new Set<() => void>();
let dashboardReqSeq = 0;
let runsReqSeq = 0;

function commit(patch: Partial<StatsStoreSnapshot>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function subscribeStatsStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStatsStoreSnapshot(): StatsStoreSnapshot {
  return state;
}

export function isDefaultRunsFilter(f: StatsRunsFilterState): boolean {
  return (
    f.page === 1 &&
    f.status === "all" &&
    f.errorCode === "all" &&
    f.search.trim() === "" &&
    f.promptConfigHash.trim() === "" &&
    f.limit === DEFAULT_RUNS_FILTER.limit
  );
}

function hydrateFilterFromCache(): StatsFilterState {
  const env = readStatsCache();
  const saved = env.lastFilter;
  if (!saved) return { ...state.filter };
  return {
    mode: saved.mode === "cron" || saved.mode === "dev" || saved.mode === "summary" ? saved.mode : state.filter.mode,
    period:
      saved.period === "7d" ||
      saved.period === "30d" ||
      saved.period === "90d" ||
      saved.period === "all" ||
      saved.period === "custom"
        ? saved.period
        : state.filter.period,
    from: typeof saved.from === "string" ? saved.from : "",
    to: typeof saved.to === "string" ? saved.to : "",
    pillar:
      saved.pillar === "all" ||
      saved.pillar === "proof" ||
      saved.pillar === "method" ||
      saved.pillar === "trust" ||
      saved.pillar === "human"
        ? saved.pillar
        : "all",
    profile: typeof saved.profile === "string" && saved.profile ? saved.profile : "all",
    includeCalibration: Boolean(saved.includeCalibration),
  };
}

export async function loadStatsRuns(): Promise<void> {
  if (state.filter.mode === "summary") {
    commit({ runs: null, runsLoading: false, runsError: null });
    return;
  }
  const seq = ++runsReqSeq;
  const filterSnapshot = state.filter;
  const runsFilterSnapshot = state.runsFilter;
  const tokenSnapshot = state.syncToken;
  commit({ runsLoading: true, runsError: null });
  try {
    const runs = await fetchStatsRuns(filterSnapshot, runsFilterSnapshot);
    if (seq !== runsReqSeq) return;
    if (isDefaultRunsFilter(runsFilterSnapshot) && tokenSnapshot && state.syncToken === tokenSnapshot) {
      saveCachedDefaultRuns(tokenSnapshot, filterSnapshot, runs);
    }
    commit({ runs, runsLoading: false, runsError: null });
  } catch (err) {
    if (seq !== runsReqSeq) return;
    commit({
      runsLoading: false,
      runsError: err instanceof Error ? err.message : "Не удалось загрузить прогоны",
    });
  }
}

// 4-шаговый цикл синхронизации:
// - При повторном монтировании в пределах AUTO_SYNC_COOLDOWN_MS (auto: true) делает 0 запросов.
// - После F5 мгновенно поднимает dashboard + defaultRuns из localStorage и сверяет syncToken через POST /update.
// - При совпадении syncToken и наличии кэша не отправляет ни GET /dashboard, ни GET /runs.
export async function syncAndLoadStats(
  opts: { auto?: boolean; forceRebuild?: boolean } = {},
): Promise<void> {
  // Cooldown действует только для автоматической сверки (useEffect при переходе между вкладками),
  // кнопка «Обновить» (auto: false) всегда запрашивает сервер немедленно.
  if (
    opts.auto &&
    !opts.forceRebuild &&
    state.hydrated &&
    state.dashboard !== null &&
    state.lastCheckedAtMs !== null &&
    Date.now() - state.lastCheckedAtMs < AUTO_SYNC_COOLDOWN_MS
  ) {
    return;
  }

  const seq = ++dashboardReqSeq;

  // Шаг 1: первичная гидратация из localStorage (dashboard + defaultRuns) и запуск сверки.
  if (!state.hydrated) {
    const activeFilter = hydrateFilterFromCache();
    const cached = getCachedDashboard(buildFilterCacheKey(activeFilter));
    commit({
      hydrated: true,
      filter: activeFilter,
      syncToken: cached.syncToken,
      lastSyncedAt: cached.lastSyncedAt,
      dashboard: cached.dashboard,
      runs: activeFilter.mode === "summary" ? null : cached.defaultRuns,
      phase: "syncing",
      error: null,
    });
  } else {
    commit({ phase: "syncing", error: null });
  }

  let updateRes;
  try {
    updateRes = await requestStatisticsUpdate(Boolean(opts.forceRebuild));
  } catch (err) {
    if (seq !== dashboardReqSeq) return;
    commit({
      phase: state.dashboard ? "ready" : "error",
      error: err instanceof Error ? err.message : "Ошибка синхронизации статистики",
    });
    return;
  }

  if (seq !== dashboardReqSeq) return;

  const checkedAt = Date.now();
  const currentFilter = state.filter;
  const filterKey = buildFilterCacheKey(currentFilter);
  const cached = getCachedDashboard(filterKey);
  const tokenMatched =
    !opts.forceRebuild &&
    cached.syncToken !== null &&
    cached.syncToken === updateRes.syncToken;

  // Кэш-хит по syncToken: обновляем только метаданные; GET /dashboard и GET /runs не уходят.
  if (tokenMatched && cached.dashboard) {
    saveCacheMeta(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter);
    const defaultFilterActive = isDefaultRunsFilter(state.runsFilter);
    const nextRuns =
      currentFilter.mode === "summary"
        ? null
        : defaultFilterActive
          ? (cached.defaultRuns ?? state.runs)
          : state.runs;

    commit({
      phase: "ready",
      error: null,
      syncToken: updateRes.syncToken,
      lastSyncedAt: updateRes.lastSyncedAt,
      lastCheckedAtMs: checkedAt,
      activeRunsBySource: updateRes.activeRunsBySource,
      dashboard: cached.dashboard,
      runs: nextRuns,
    });

    if (currentFilter.mode !== "summary" && nextRuns === null) {
      void loadStatsRuns();
    }
    return;
  }

  // syncToken изменился — очищаем устаревший кэш и загружаем свежий срез.
  if (!tokenMatched) {
    invalidateStatsCache(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter);
  }

  commit({
    phase: "loading",
    syncToken: updateRes.syncToken,
    lastSyncedAt: updateRes.lastSyncedAt,
    lastCheckedAtMs: checkedAt,
    activeRunsBySource: updateRes.activeRunsBySource,
  });

  try {
    const dashboard = await fetchStatsDashboard(currentFilter);
    if (seq !== dashboardReqSeq) return;

    saveCachedDashboard(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter, dashboard);
    commit({
      phase: "ready",
      error: null,
      syncToken: updateRes.syncToken,
      lastSyncedAt: updateRes.lastSyncedAt,
      lastCheckedAtMs: checkedAt,
      activeRunsBySource: dashboard.activeRunsBySource,
      dashboard,
    });

    if (currentFilter.mode !== "summary") {
      void loadStatsRuns();
    } else {
      commit({ runs: null, runsLoading: false, runsError: null });
    }
  } catch (err) {
    if (seq !== dashboardReqSeq) return;
    commit({
      phase: "error",
      error: err instanceof Error ? err.message : "Не удалось загрузить данные статистики",
    });
  }
}

export async function updateStatsFilter(patch: Partial<StatsFilterState>): Promise<void> {
  const nextFilter: StatsFilterState = { ...state.filter, ...patch };
  // При смене фильтра дашборда сбрасываем страницу реестра на 1.
  const nextRunsFilter: StatsRunsFilterState = {
    ...state.runsFilter,
    page: 1,
    ...(patch.mode && patch.mode !== state.filter.mode ? { promptConfigHash: "" } : {}),
  };

  const filterKey = buildFilterCacheKey(nextFilter);
  const cached = getCachedDashboard(filterKey);
  const tokenMatched =
    state.syncToken !== null && cached.syncToken === state.syncToken && cached.dashboard !== null;

  if (tokenMatched && cached.dashboard) {
    saveCacheMeta(state.syncToken!, state.lastSyncedAt ?? new Date().toISOString(), nextFilter);
    const canRestoreRuns =
      nextFilter.mode !== "summary" &&
      isDefaultRunsFilter(nextRunsFilter) &&
      cached.defaultRuns !== null;

    commit({
      filter: nextFilter,
      runsFilter: nextRunsFilter,
      dashboard: cached.dashboard,
      runs: nextFilter.mode === "summary" ? null : canRestoreRuns ? cached.defaultRuns : null,
      runsLoading: false,
      runsError: null,
      phase: "ready",
      error: null,
    });

    if (nextFilter.mode !== "summary" && !canRestoreRuns) {
      void loadStatsRuns();
    }
    return;
  }

  const seq = ++dashboardReqSeq;
  commit({
    filter: nextFilter,
    runsFilter: nextRunsFilter,
    phase: "loading",
    error: null,
  });

  try {
    const dashboard = await fetchStatsDashboard(nextFilter);
    if (seq !== dashboardReqSeq) return;
    const token = state.syncToken ?? dashboard.syncToken;
    saveCachedDashboard(token, dashboard.lastSyncedAt, nextFilter, dashboard);
    commit({
      phase: "ready",
      error: null,
      syncToken: token,
      lastSyncedAt: dashboard.lastSyncedAt ?? state.lastSyncedAt,
      activeRunsBySource: dashboard.activeRunsBySource,
      dashboard,
    });
    if (nextFilter.mode !== "summary") {
      void loadStatsRuns();
    } else {
      commit({ runs: null, runsLoading: false, runsError: null });
    }
  } catch (err) {
    if (seq !== dashboardReqSeq) return;
    commit({
      phase: "error",
      error: err instanceof Error ? err.message : "Не удалось загрузить срез статистики",
    });
  }
}

export function updateRunsFilter(patch: Partial<StatsRunsFilterState>): void {
  const resetPage =
    patch.status !== undefined ||
    patch.errorCode !== undefined ||
    patch.promptConfigHash !== undefined ||
    patch.search !== undefined ||
    patch.limit !== undefined;
  const next: StatsRunsFilterState = {
    ...state.runsFilter,
    ...patch,
    page: resetPage ? 1 : (patch.page ?? state.runsFilter.page),
  };
  commit({ runsFilter: next });
  void loadStatsRuns();
}
