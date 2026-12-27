// GET costs прогона из PipelineRun + ValidationRun → setRunCosts. Ошибки глотаем: цена не критична.
import { MERGED_COST_STEPS, normalizeFlatStepCosts } from "@/shared/lib/costs";
import { setRunCosts } from "../model/store";
import type { StepCosts } from "../model/types";

function normalizeCosts(raw: unknown): StepCosts {
  return normalizeFlatStepCosts(raw, MERGED_COST_STEPS);
}

export async function fetchRunCosts(runId: string): Promise<void> {
  try {
    const res = await fetch(`/api/pipeline/run?id=${encodeURIComponent(runId)}`);
    if (!res.ok) return;
    const body = (await res.json()) as { costs?: unknown };
    setRunCosts(runId, normalizeCosts(body?.costs));
  } catch {
    /* оставляем прежние costs */
  }
}
