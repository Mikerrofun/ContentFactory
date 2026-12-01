// Tracker-запись: детерминированный снимок (counters + composition + trace).
// Пишем первым и всегда; если папка недоступна/нет прав — тихий skip (не падаем).
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { EVAL_TRACKER_DIR, evalFileName } from "./config";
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
  };
}

function render(s: TrackerSnapshot): string {
  const trace =
    s.trace && s.trace.length > 0
      ? s.trace
          .map((st) => {
            const items = st.items.map((i) => `${i.id}:${i.type}:${i.score.toFixed(3)}`).join(", ");
            return `- ${st.stage} [${st.items.length}]: ${items || "—"}`;
          })
          .join("\n")
      : "(trace отсутствует)";
  return [
    `# Eval tracker — якорь ${s.anchorId}`,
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
    `truncated: ${s.truncated}`,
    "",
    "=== trace ===",
    trace,
    "",
  ].join("\n");
}

// Возвращает путь при успехе, иначе null (тихий skip).
export async function writeTracker(snapshot: TrackerSnapshot): Promise<string | null> {
  const path = `${EVAL_TRACKER_DIR}/${evalFileName(snapshot.anchorId, new Date(snapshot.date))}`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, render(snapshot), "utf8");
    return path;
  } catch (e) {
    console.error(`[eval] tracker skip (запись недоступна): ${(e as Error).message}`);
    return null;
  }
}