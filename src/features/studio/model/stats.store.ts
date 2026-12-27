// Внешний клиентский стор статистики (useSyncExternalStore + localStorage по syncToken).
// Реализует строгий 4-шаговый цикл: запрос сделать → бэк делает → запрос на получение → обновление UI.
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
  saveCacheMeta,
} from "../lib/stats-cache";
import type {
  StatsFilterState,
  StatsRunsFilterState,
  StatsStoreSnapshot,
} from "./stats.types";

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

// Начальное состояние одинаково на SSR и первом клиентском рендере; localStorage читается в initStatsStore().
let state: StatsStoreSnapshot = {
  hydrated: false,
  phase: "idle",
  error: null,
  filter: { ...DEFAULT_FILTER },
  runsFilter: { ...DEFAULT_RUNS_FILTER },
  syncToken: null,
  lastSyncedAt: null,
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
  commit({ runsLoading: true, runsError: null });
  try {
    const runs = await fetchStatsRuns(state.filter, state.runsFilter);
    if (seq !== runsReqSeq) return;
    commit({ runs, runsLoading: false, runsError: null });
  } catch (err) {
    if (seq !== runsReqSeq) return;
    commit({
      runsLoading: false,
      runsError: err instanceof Error ? err.message : "Не удалось загрузить прогоны",
    });
  }
}

// Полный 4-шаговый цикл:
// 1) Мгновенная отрисовка кэша (если есть) + POST /api/studio/stats/update («запрос сделать»)
// 2) Бэкенд проверяет маркеры и при необходимости пересчитывает роллапы/снапшоты
// 3) Сравнение syncToken: при совпадении и наличии кэша GET /dashboard пропускается; иначе GET /dashboard (+ /runs)
// 4) Запись нового среза в стор и localStorage → реактивное обновление UI.
export async function syncAndLoadStats(opts: { forceRebuild?: boolean } = {}): Promise<void> {
  const seq = ++dashboardReqSeq;

  // Шаг 1: поднимаем кэш из localStorage (если ещё не гидратирован) и отправляем запрос на обновление.
  let activeFilter = state.filter;
  if (!state.hydrated) {
    activeFilter = hydrateFilterFromCache();
    const cached = getCachedDashboard(buildFilterCacheKey(activeFilter));
    commit({
      hydrated: true,
      filter: activeFilter,
      syncToken: cached.syncToken,
      lastSyncedAt: cached.lastSyncedAt,
      dashboard: cached.dashboard,
      phase: "syncing",
      error: null,
    });
  } else {
    commit({ phase: "syncing", error: null });
  }

  let updateRes;
  try {
    // Шаги 1 → 2: бэкенд сам решает, нужен ли пересчёт, и возвращает актуальный syncToken.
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

  const currentFilter = state.filter;
  const filterKey = buildFilterCacheKey(currentFilter);
  const cached = getCachedDashboard(filterKey);
  const tokenMatched =
    !opts.forceRebuild &&
    cached.syncToken !== null &&
    cached.syncToken === updateRes.syncToken;

  // Шаг 3 (ветка кэш-хит): syncToken совпал и срез под текущий фильтр уже есть → GET /dashboard не уходит!
  if (tokenMatched && cached.dashboard) {
    saveCacheMeta(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter);
    commit({
      phase: "ready",
      error: null,
      syncToken: updateRes.syncToken,
      lastSyncedAt: updateRes.lastSyncedAt,
      activeRunsBySource: updateRes.activeRunsBySource,
      dashboard: cached.dashboard,
    });
    if (currentFilter.mode !== "summary" && state.runs === null) {
      void loadStatsRuns();
    }
    return;
  }

  // Шаг 3 (ветка обновления): при смене syncToken сбрасываем устаревший кэш и запрашиваем свежие данные.
  if (!tokenMatched) {
    invalidateStatsCache(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter);
  }

  commit({
    phase: "loading",
    syncToken: updateRes.syncToken,
    lastSyncedAt: updateRes.lastSyncedAt,
    activeRunsBySource: updateRes.activeRunsBySource,
  });

  try {
    const dashboard = await fetchStatsDashboard(currentFilter);
    if (seq !== dashboardReqSeq) return;

    // Шаг 4: сохраняем данные под актуальным syncToken в localStorage и обновляем UI.
    saveCachedDashboard(updateRes.syncToken, updateRes.lastSyncedAt, currentFilter, dashboard);
    commit({
      phase: "ready",
      error: null,
      syncToken: updateRes.syncToken,
      lastSyncedAt: updateRes.lastSyncedAt,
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
    commit({
      filter: nextFilter,
      runsFilter: nextRunsFilter,
      dashboard: cached.dashboard,
      phase: "ready",
      error: null,
    });
    if (nextFilter.mode !== "summary") {
      void loadStatsRuns();
    } else {
      commit({ runs: null, runsLoading: false, runsError: null });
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
