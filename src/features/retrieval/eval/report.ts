// Единый отчёт прогона eval: снимок (composition/counters/truncated/trace) + оценки judge.
// Один файл eval/report/<anchorId>.<datetime>.md. Тихий skip, если папка недоступна.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { EVAL_REPORT_DIR, evalFileName } from "./config";
import { formatMetrics } from "./metrics";
import type { BundleResult } from "../types/retrieval.types";
import type { FinalReport, Trace, TrackerSnapshot } from "./types";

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

function renderTrace(trace: Trace | null): string {
  if (!trace || trace.length === 0) return "(trace отсутствует)";
  return trace
    .map((st) => {
      const items = st.items.map((i) => `${i.id}:${i.type}:${i.score.toFixed(3)}`).join(", ");
      return `- ${st.stage} [${st.items.length}]: ${items || "—"}`;
    })
    .join("\n");
}

function render(s: TrackerSnapshot, report: FinalReport | null, errorMsg?: string): string {
  const head = [
    `# Eval report — якорь ${s.anchorId}`,
    `Дата: ${s.date}`,
    "",
    "=== composition ===",
    "```json",
    JSON.stringify(s.composition, null, 2),
    "```",
    "=== counters ===",
    "```json",
    JSON.stringify(s.counters, null, 2),
    "```",
    "=== proxy ===",
    "```json",
    JSON.stringify(s.proxy, null, 2),
    "```",
    `truncated: ${s.truncated}`,
    "",
    "=== trace ===",
    renderTrace(s.trace),
    "",
  ];
  if (!report) {
    return [...head, "=== error ===", `judge failed: ${errorMsg ?? "unknown"}`, ""].join("\n");
  }
  return [
    ...head,
    "=== metrics ===",
    "```",
    formatMetrics(report.metrics),
    "```",
    `Judge: ${report.judgeModel} (prompt ${report.promptVersion})`,
    `Cost: $${report.cost.toFixed(4)}`,
    "",
    "=== разбор ===",
    `- coherence: ${report.reasoning.coherence}`,
    `- coverage: ${report.reasoning.coverage}`,
    `- legibility: ${report.reasoning.legibility}`,
    `- noise: ${report.reasoning.noise}`,
    "",
  ].join("\n");
}

// Возвращает путь при успехе, иначе null (тихий skip).
export async function writeReport(
  snapshot: TrackerSnapshot,
  report: FinalReport | null,
  errorMsg?: string,
): Promise<string | null> {
  const path = `${EVAL_REPORT_DIR}/${evalFileName(snapshot.anchorId, new Date(snapshot.date))}`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, render(snapshot, report, errorMsg), "utf8");
    return path;
  } catch (e) {
    console.error(`[eval] report skip (запись недоступна): ${(e as Error).message}`);
    return null;
  }
}