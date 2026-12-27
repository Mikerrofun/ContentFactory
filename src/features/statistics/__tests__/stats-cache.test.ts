import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFilterCacheKey,
  getCachedDashboard,
  invalidateStatsCache,
  saveCachedDashboard,
} from "@/features/studio/lib/stats-cache";
import type { StatsDashboardPayload, StatsFilterState } from "@/features/studio/model/stats.types";

function makeMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, v);
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

function makeFilter(overrides: Partial<StatsFilterState> = {}): StatsFilterState {
  return {
    mode: "cron",
    period: "7d",
    from: "",
    to: "",
    pillar: "all",
    profile: "all",
    includeCalibration: false,
    ...overrides,
  };
}

function makeDashboard(syncToken: string): StatsDashboardPayload {
  return {
    mode: "cron",
    period: "7d",
    periodLabel: "7 дней",
    fromDate: "2026-12-21",
    toDate: "2026-12-27",
    syncToken,
    lastSyncedAt: "2026-12-27T20:00:00.000Z",
    activeRunsBySource: { cron: 0, dev: 0, calibration: 0, total: 0 },
    isEmpty: true,
    summary: null,
    economics: null,
    reliability: null,
    modelRadar: null,
    quality: null,
    revisionMarkers: [],
    inventory: null,
  };
}

test("stats-cache stores entries by filterKey, invalidates all old entries on syncToken change, and enforces 12-entry LRU", () => {
  const storage = makeMockStorage();
  (globalThis as unknown as { window: { localStorage: ReturnType<typeof makeMockStorage> } }).window = {
    localStorage: storage,
  };

  try {
    const f1 = makeFilter({ mode: "cron", period: "7d" });
    const f2 = makeFilter({ mode: "dev", period: "30d", includeCalibration: true });
    assert.notEqual(buildFilterCacheKey(f1), buildFilterCacheKey(f2));

    saveCachedDashboard("tok_v1", "2026-12-27T20:00:00.000Z", f1, makeDashboard("tok_v1"));
    saveCachedDashboard("tok_v1", "2026-12-27T20:00:00.000Z", f2, makeDashboard("tok_v1"));

    const hit1 = getCachedDashboard(buildFilterCacheKey(f1));
    assert.equal(hit1.syncToken, "tok_v1");
    assert.equal(hit1.dashboard?.syncToken, "tok_v1");

    // Invalidate on syncToken change clears old cached dashboards
    invalidateStatsCache("tok_v2", "2026-12-27T20:05:00.000Z", f1);
    const afterInv = getCachedDashboard(buildFilterCacheKey(f1));
    assert.equal(afterInv.syncToken, "tok_v2");
    assert.equal(afterInv.dashboard, null);

    // LRU cap <= 12 entries
    const periods: Array<StatsFilterState["period"]> = ["7d", "30d", "90d", "all"];
    const pillars: Array<StatsFilterState["pillar"]> = ["all", "proof", "method", "trust"];
    let count = 0;
    for (const period of periods) {
      for (const pillar of pillars) {
        count += 1;
        const f = makeFilter({ period, pillar });
        saveCachedDashboard("tok_v2", "2026-12-27T20:05:00.000Z", f, makeDashboard("tok_v2"));
      }
    }
    assert.equal(count, 16);
    const raw = JSON.parse(storage.getItem("cf.studio.stats.v1")!);
    assert.equal(Object.keys(raw.entries).length, 12);
  } finally {
    delete (globalThis as unknown as { window?: unknown }).window;
  }
});
