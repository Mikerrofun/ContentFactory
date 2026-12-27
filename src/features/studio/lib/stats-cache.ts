// Версионированный кэш статистики в localStorage (cf.studio.stats.v2, до 12 срезов LRU).
// Хранит dashboard и первую страницу реестра (defaultRuns) под единым syncToken;
// при любой смене syncToken все старые срезы кэша очищаются целиком.
import type {
  StatsDashboardPayload,
  StatsFilterState,
  StatsRunsPagePayload,
} from "../model/stats.types";

export const STATS_CACHE_STORAGE_KEY = "cf.studio.stats.v2";
const CACHE_VERSION = 2;
const MAX_CACHE_ENTRIES = 12;

export interface CachedDashboardEntry {
  dashboard: StatsDashboardPayload;
  defaultRuns?: StatsRunsPagePayload;
  savedAt: number;
}

export interface StatsCacheEnvelope {
  version: 2;
  syncToken: string | null;
  lastSyncedAt: string | null;
  lastFilter?: Partial<StatsFilterState>;
  entries: Record<string, CachedDashboardEntry>;
}

function emptyEnvelope(): StatsCacheEnvelope {
  return {
    version: CACHE_VERSION,
    syncToken: null,
    lastSyncedAt: null,
    entries: {},
  };
}

export function buildFilterCacheKey(filter: StatsFilterState): string {
  const parts = [
    filter.mode,
    filter.period,
    filter.period === "custom" ? filter.from : "",
    filter.period === "custom" ? filter.to : "",
    filter.mode === "summary" ? "all" : filter.pillar,
    filter.mode === "summary" ? "all" : filter.profile,
    filter.mode === "dev" && filter.includeCalibration ? "cal1" : "cal0",
  ];
  return parts.join("|");
}

export function readStatsCache(): StatsCacheEnvelope {
  if (typeof window === "undefined") return emptyEnvelope();
  try {
    const raw = window.localStorage.getItem(STATS_CACHE_STORAGE_KEY);
    if (!raw) return emptyEnvelope();
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { version?: unknown }).version !== CACHE_VERSION
    ) {
      return emptyEnvelope();
    }
    const env = parsed as StatsCacheEnvelope;
    return {
      version: CACHE_VERSION,
      syncToken: typeof env.syncToken === "string" ? env.syncToken : null,
      lastSyncedAt: typeof env.lastSyncedAt === "string" ? env.lastSyncedAt : null,
      lastFilter: env.lastFilter,
      entries: typeof env.entries === "object" && env.entries !== null ? env.entries : {},
    };
  } catch {
    return emptyEnvelope();
  }
}

function writeStatsCache(envelope: StatsCacheEnvelope): void {
  if (typeof window === "undefined") return;
  const sortedEntries = Object.entries(envelope.entries)
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, MAX_CACHE_ENTRIES);

  const tryPersist = (entries: Array<[string, CachedDashboardEntry]>): boolean => {
    try {
      const payload: StatsCacheEnvelope = {
        ...envelope,
        version: CACHE_VERSION,
        entries: Object.fromEntries(entries),
      };
      window.localStorage.setItem(STATS_CACHE_STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  if (tryPersist(sortedEntries)) return;

  // При переполнении квоты сначала отбрасываем defaultRuns со старых срезов, затем со всех,
  // затем сокращаем число дашбордов по LRU, и только в крайнем случае сохраняем метаданные.
  const withoutOldRuns = sortedEntries.map(
    ([k, entry], idx): [string, CachedDashboardEntry] =>
      idx < 2 ? [k, entry] : [k, { dashboard: entry.dashboard, savedAt: entry.savedAt }],
  );
  if (tryPersist(withoutOldRuns)) return;

  const withoutAnyRuns = sortedEntries
    .slice(0, 6)
    .map(([k, entry]): [string, CachedDashboardEntry] => [
      k,
      { dashboard: entry.dashboard, savedAt: entry.savedAt },
    ]);
  if (tryPersist(withoutAnyRuns)) return;

  tryPersist([]);
}

export function getCachedDashboard(filterKey: string): {
  syncToken: string | null;
  lastSyncedAt: string | null;
  dashboard: StatsDashboardPayload | null;
  defaultRuns: StatsRunsPagePayload | null;
} {
  const env = readStatsCache();
  const hit = env.entries[filterKey];
  return {
    syncToken: env.syncToken,
    lastSyncedAt: env.lastSyncedAt,
    dashboard: hit?.dashboard ?? null,
    defaultRuns: hit?.defaultRuns ?? null,
  };
}

export function invalidateStatsCache(
  nextSyncToken: string,
  lastSyncedAt: string,
  lastFilter: StatsFilterState,
): void {
  writeStatsCache({
    version: CACHE_VERSION,
    syncToken: nextSyncToken,
    lastSyncedAt,
    lastFilter,
    entries: {},
  });
}

export function saveCachedDashboard(
  syncToken: string,
  lastSyncedAt: string | null,
  filter: StatsFilterState,
  dashboard: StatsDashboardPayload,
  defaultRuns?: StatsRunsPagePayload,
): void {
  const env = readStatsCache();
  // Если syncToken поменялся — сбрасываем все прежние срезы (dashboard + defaultRuns).
  const sameToken = env.syncToken === syncToken;
  const entries = sameToken ? { ...env.entries } : {};
  const key = buildFilterCacheKey(filter);
  const existingRuns = sameToken ? entries[key]?.defaultRuns : undefined;
  const nextRuns = defaultRuns ?? existingRuns;

  entries[key] = {
    dashboard,
    ...(nextRuns ? { defaultRuns: nextRuns } : {}),
    savedAt: Date.now(),
  };
  writeStatsCache({
    version: CACHE_VERSION,
    syncToken,
    lastSyncedAt: lastSyncedAt ?? env.lastSyncedAt,
    lastFilter: filter,
    entries,
  });
}

export function saveCachedDefaultRuns(
  syncToken: string,
  filter: StatsFilterState,
  defaultRuns: StatsRunsPagePayload,
): void {
  const env = readStatsCache();
  if (env.syncToken !== syncToken) return;
  const key = buildFilterCacheKey(filter);
  const existing = env.entries[key];
  if (!existing) return;

  const entries = {
    ...env.entries,
    [key]: {
      ...existing,
      defaultRuns,
      savedAt: Date.now(),
    },
  };
  writeStatsCache({
    version: CACHE_VERSION,
    syncToken,
    lastSyncedAt: env.lastSyncedAt,
    lastFilter: env.lastFilter ?? filter,
    entries,
  });
}

export function saveCacheMeta(
  syncToken: string,
  lastSyncedAt: string,
  lastFilter: StatsFilterState,
): void {
  const env = readStatsCache();
  const entries = env.syncToken === syncToken ? env.entries : {};
  writeStatsCache({
    version: CACHE_VERSION,
    syncToken,
    lastSyncedAt,
    lastFilter,
    entries,
  });
}
