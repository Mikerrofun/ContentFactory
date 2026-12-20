// GET costs прогона из PipelineRun → setRunCosts. Ошибки глотаем: цена не критична.
import { setRunCosts } from "../model/store";
import type { StepCosts } from "../model/types";

const COST_KEYS = ["eval", "cleaned", "drafts", "judge", "validation", "regeneration", "punctuation", "title"] as const;

function normalizeCosts(raw: unknown): StepCosts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: StepCosts = {};
  for (const key of COST_KEYS) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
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
