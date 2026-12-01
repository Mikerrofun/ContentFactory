// Слой записи eval-прогона в БД (EvalRun). Только запись, без бизнес-логики.
// Best-effort: сбой логируется и НЕ роняет retrieve.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../lib/prisma";
import { toEvalRunRow } from "./types";
import type { FinalReport, TrackerSnapshot } from "./types";

// Одна строка на прогон: снимок всегда; метрики — при успехе (report), иначе null + error.
export async function saveEvalRun(
  snapshot: TrackerSnapshot,
  report: FinalReport | null,
  errorMsg?: string,
): Promise<void> {
  try {
    await prisma.evalRun.create({ data: toEvalRunRow(snapshot, report, errorMsg) as unknown as Prisma.EvalRunCreateInput });
  } catch (e) {
    console.error(`[eval] db write failed: ${(e as Error).message}`);
  }
}