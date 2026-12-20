// Детерминированный снимок прогона eval (composition/counters/truncated/trace/proxy).
import type { BundleResult } from "../types/retrieval.types";
import type { Trace, TrackerSnapshot } from "./types";

export function buildTrackerSnapshot(result: BundleResult, trace: Trace | null, date: Date): TrackerSnapshot {
  return {
    date: date.toISOString(),
    anchorId: result.anchor.id,
    composition: result.composition,
    counters: result.counters,
    truncated: result.truncated,
    trace,
    proxy: result.proxy,
  };
}