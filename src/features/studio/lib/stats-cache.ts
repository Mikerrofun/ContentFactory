// Версионированный кэш статистики в localStorage (cf.studio.stats.v1, до 12 срезов).
// Политика сброса: при любой смене syncToken все старые срезы кэша очищаются.
import type { StatsDashboardPayload, StatsFilterState } from "../model/stats.types";

const STORAGE_KEY = "cf.studio.stats.v1";
const MAX_CACHE_ENTRIES = 12;

interface CachedDashboardEntry {
  dashboard: StatsDashboardPayload;
  savedAt: number;
}

export interface StatsCacheEnvelope {
  version: 1;
  syncToken: string | null;
  lastSyncedAt: string | null;
  lastFilter?: Partial<StatsFilterState>;
  entries: Record<string, CachedDashboardEntry>;
}

function emptyEnvelope(): StatsCacheEnvelope {
  return {
    version: 1,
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
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyEnvelope();
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { version?: unknown }).version !== 1
    ) {
      return emptyEnvelope();
    }
    const env = parsed as StatsCacheEnvelope;
    return {
      version: 1,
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
  try {
    // Ограничиваем число сохранённых срезов LRU по savedAt (до MAX_CACHE_ENTRIES).
    const sortedEntries = Object.entries(envelope.entries)
      .sort((a, b) => b[1].savedAt - a[1].savedAt)
      .slice(0, MAX_CACHE_ENTRIES);
    const trimmed: StatsCacheEnvelope = {
      ...envelope,
      entries: Object.fromEntries(sortedEntries),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // При QuotaExceededError сбрасываем тяжёлые срезы и сохраняем хотя бы syncToken + последний фильтр.
    try {
      const minimal: StatsCacheEnvelope = {
        version: 1,
        syncToken: envelope.syncToken,
        lastSyncedAt: envelope.lastSyncedAt,
        lastFilter: envelope.lastFilter,
        entries: {},
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(minimal));
    } catch {
      /* localStorage недоступен — продолжаем в памяти */
    }
  }
}

export function getCachedDashboard(filterKey: string): {
  syncToken: string | null;
  lastSyncedAt: string | null;
  dashboard: StatsDashboardPayload | null;
} {
  const env = readStatsCache();
  const hit = env.entries[filterKey];
  return {
    syncToken: env.syncToken,
    lastSyncedAt: env.lastSyncedAt,
    dashboard: hit?.dashboard ?? null,
  };
}

export function invalidateStatsCache(nextSyncToken: string, lastSyncedAt: string, lastFilter: StatsFilterState): void {
  writeStatsCache({
    version: 1,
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
): void {
  const env = readStatsCache();
  // Если syncToken поменялся — сбрасываем все прежние срезы.
  const entries = env.syncToken === syncToken ? { ...env.entries } : {};
  entries[buildFilterCacheKey(filter)] = {
    dashboard,
    savedAt: Date.now(),
  };
  writeStatsCache({
    version: 1,
    syncToken,
    lastSyncedAt: lastSyncedAt ?? env.lastSyncedAt,
    lastFilter: filter,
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
    version: 1,
    syncToken,
    lastSyncedAt,
    lastFilter,
    entries,
  });
}
