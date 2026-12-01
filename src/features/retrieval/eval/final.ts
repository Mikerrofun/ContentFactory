// Final-запись: tracker-снимок + 5 метрик + разбор модели.
// Без git/configHash (на хосте доступа нет; запись в БД — следующая итерация).
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { EVAL_FINAL_DIR, evalFileName } from "./config";
import { formatMetrics } from "./metrics";
import type { FinalReport } from "./types";

function render(r: FinalReport): string {
  const s = r.tracker;
  return [
    `# Eval final — якорь ${s.anchorId}`,
    `Дата: ${s.date}`,
    `Judge: ${r.judgeModel} (prompt ${r.promptVersion})`,
    "",
    "=== metrics ===",
    "```",
    formatMetrics(r.metrics),
    "```",
    "",
    "=== разбор ===",
    `- coherence: ${r.reasoning.coherence}`,
    `- coverage: ${r.reasoning.coverage}`,
    `- legibility: ${r.reasoning.legibility}`,
    `- noise: ${r.reasoning.noise}`,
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
  ].join("\n");
}

// Возвращает путь при успехе, иначе null (тихий skip).
export async function writeFinal(report: FinalReport): Promise<string | null> {
  const path = `${EVAL_FINAL_DIR}/${evalFileName(report.tracker.anchorId, new Date(report.tracker.date))}`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, render(report), "utf8");
    return path;
  } catch (e) {
    console.error(`[eval] final skip (запись недоступна): ${(e as Error).message}`);
    return null;
  }
}