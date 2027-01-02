import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFilterCacheKey,
  getCachedDashboard,
  invalidateStatsCache,
  saveCachedDashboard,
  saveCachedDefaultRuns,
  STATS_CACHE_STORAGE_KEY,
} from "@/features/studio/lib/stats-cache";
import type {
  StatsDashboardPayload,
  StatsFilterState,
  StatsRunsPagePayload,
} from "@/features/studio/model/stats.types";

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

function makeRunsPage(total = 1): StatsRunsPagePayload {
  return {
    items: [
      {
        id: "run_1",
        createdAt: "2026-12-27T18:00:00.000Z",
        source: "cron",
        modelProfile: "base",
        pillar: "proof",
        anchorId: "CASE_0001",
        topic: "Тема",
        finalTitle: "Заголовок",
        hasFinalBody: true,
        status: "generated",
        durationMs: 65000,
        totalCost: 0.14,
        wastedCost: 0.01,
        verdict: "pass",
        regenerationStatus: "done",
        punctuationStatus: "clean",
        promptConfigHash: "aabbcc",
        pipelineErrorCodes: [],
        validationErrorCodes: [],
      },
    ],
    total,
    page: 1,
    limit: 20,
    totalPages: 1,
  };
}

test("stats-cache v3 stores dashboard + defaultRuns by filterKey, invalidates both on syncToken change, and enforces 12-entry LRU", () => {
  const storage = makeMockStorage();
  (globalThis as unknown as { window: { localStorage: ReturnType<typeof makeMockStorage> } }).window = {
    localStorage: storage,
  };

  try {
    assert.equal(STATS_CACHE_STORAGE_KEY, "cf.studio.stats.v3");

    const f1 = makeFilter({ mode: "cron", period: "7d" });
    const f2 = makeFilter({ mode: "dev", period: "30d", includeCalibration: true });
    assert.notEqual(buildFilterCacheKey(f1), buildFilterCacheKey(f2));

    saveCachedDashboard("tok_v1", "2026-12-27T20:00:00.000Z", f1, makeDashboard("tok_v1"));
    saveCachedDefaultRuns("tok_v1", f1, makeRunsPage(5));
    saveCachedDashboard("tok_v1", "2026-12-27T20:00:00.000Z", f2, makeDashboard("tok_v1"), makeRunsPage(2));

    const hit1 = getCachedDashboard(buildFilterCacheKey(f1));
    assert.equal(hit1.syncToken, "tok_v1");
    assert.equal(hit1.dashboard?.syncToken, "tok_v1");
    assert.equal(hit1.defaultRuns?.total, 5);

    const hit2 = getCachedDashboard(buildFilterCacheKey(f2));
    assert.equal(hit2.defaultRuns?.total, 2);

    // Updating dashboard under the same syncToken preserves defaultRuns
    saveCachedDashboard("tok_v1", "2026-12-27T20:01:00.000Z", f1, makeDashboard("tok_v1"));
    assert.equal(getCachedDashboard(buildFilterCacheKey(f1)).defaultRuns?.total, 5);

    // Invalidate on syncToken change clears both dashboard and defaultRuns
    invalidateStatsCache("tok_v2", "2026-12-27T20:05:00.000Z", f1);
    const afterInv = getCachedDashboard(buildFilterCacheKey(f1));
    assert.equal(afterInv.syncToken, "tok_v2");
    assert.equal(afterInv.dashboard, null);
    assert.equal(afterInv.defaultRuns, null);

    // LRU cap <= 12 entries
    const periods: Array<StatsFilterState["period"]> = ["7d", "30d", "90d", "all"];
    const pillars: Array<StatsFilterState["pillar"]> = ["all", "proof", "method", "trust"];
    let count = 0;
    for (const period of periods) {
      for (const pillar of pillars) {
        count += 1;
        const f = makeFilter({ period, pillar });
        saveCachedDashboard("tok_v2", "2026-12-27T20:05:00.000Z", f, makeDashboard("tok_v2"), makeRunsPage(count));
      }
    }
    assert.equal(count, 16);
    const raw = JSON.parse(storage.getItem("cf.studio.stats.v3")!);
    assert.equal(raw.version, 3);
    assert.equal(Object.keys(raw.entries).length, 12);
  } finally {
    delete (globalThis as unknown as { window?: unknown }).window;
  }
});
