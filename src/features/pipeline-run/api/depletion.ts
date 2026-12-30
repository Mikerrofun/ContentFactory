// Загрузка полной записи DepletionRun + ChunkDepletionLedger из БД: GET /api/depletion?pipelineRunId=.
import { DEPLETION_COST_STEPS, flattenStepCosts } from "@/shared/lib/costs";
import { normalizeStepErrors } from "@/shared/lib/step-errors";
import { DEPLETION_FETCH_ATTEMPTS, DEPLETION_FETCH_RETRY_MS } from "../config";
import { setDepletionData } from "../model/store";
import type {
  DepletionData,
  DepletionFactDiagnosticView,
  DepletionFactMatchesView,
  DepletionLedgerEntryView,
} from "../model/types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function normalizeFactMatches(raw: unknown): DepletionFactMatchesView | null {
  if (!isRecord(raw)) return null;
  const facts: DepletionFactDiagnosticView[] = Array.isArray(raw.facts)
    ? raw.facts.flatMap((f) => {
        if (!isRecord(f)) return [];
        const level =
          f.level === "full" || f.level === "partial" || f.level === "none" ? f.level : "none";
        return [
          {
            index: asNumber(f.index),
            factSim: asNullableNumber(f.factSim),
            pairScore: asNumber(f.pairScore),
            bestPostFact: typeof f.bestPostFact === "string" ? f.bestPostFact : "",
            level,
            decision: typeof f.decision === "string" ? f.decision : "",
          },
        ];
      })
    : [];
  return {
    bodySim: asNullableNumber(raw.bodySim),
    avgFactSim: asNullableNumber(raw.avgFactSim),
    bodyBonus: asNumber(raw.bodyBonus),
    facts,
  };
}

function normalizePlannedFactsUsed(raw: unknown): Record<string, number> | null {
  if (!isRecord(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function normalizeLedgerEntries(raw: unknown): DepletionLedgerEntryView[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isRecord(item) || typeof item.chunkId !== "string") return [];
    const role =
      item.role === "anchor" || item.role === "donor" || item.role === "spice" ? item.role : "donor";
    const tier =
      item.plannedCooldownTier === "high" ||
      item.plannedCooldownTier === "medium" ||
      item.plannedCooldownTier === "soft" ||
      item.plannedCooldownTier === "none"
        ? item.plannedCooldownTier
        : "none";
    const factMatches = normalizeFactMatches(item.factMatches);
    return [
      {
        id: typeof item.id === "string" ? item.id : item.chunkId,
        chunkId: item.chunkId,
        role,
        status: typeof item.status === "string" ? item.status : "pending",
        plannedDelta: asNumber(item.plannedDelta),
        plannedBodyBonus:
          typeof item.plannedBodyBonus === "number" && Number.isFinite(item.plannedBodyBonus)
            ? item.plannedBodyBonus
            : (factMatches?.bodyBonus ?? 0),
        plannedFactsUsed: normalizePlannedFactsUsed(item.plannedFactsUsed),
        plannedBundleHit: item.plannedBundleHit !== false,
        plannedCooldownTier: tier,
        plannedCooldownDays: asNullableNumber(item.plannedCooldownDays),
        plannedCooldownUntil: typeof item.plannedCooldownUntil === "string" ? item.plannedCooldownUntil : null,
        factMatches,
      },
    ];
  });
}

export function normalizeDepletion(raw: unknown): DepletionData | null {
  if (!isRecord(raw)) return null;
  const status = raw.status === "done" ? "done" : "failed";
  const target = raw.target === "cron" || raw.target === "dev" ? raw.target : null;
  const postFacts = Array.isArray(raw.postFacts)
    ? raw.postFacts.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : [];
  const ledgerEntries = normalizeLedgerEntries(raw.ledgerEntries);
  const stepErrors = normalizeStepErrors(raw.stepErrors);
  const error =
    status === "failed"
      ? (stepErrors[0]?.message ?? (typeof raw.error === "string" ? raw.error : "depletion failed"))
      : null;

  return {
    depletionRunId: typeof raw.id === "string" ? raw.id : null,
    target,
    status,
    durationMs: asNullableNumber(raw.durationMs),
    entriesCount: ledgerEntries.length,
    postFacts,
    costs: flattenStepCosts(raw.costs, DEPLETION_COST_STEPS),
    ledgerEntries,
    error,
    fetchState: "loaded",
    fetchError: null,
  };
}

export async function fetchDepletion(runId: string): Promise<void> {
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= DEPLETION_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(`/api/depletion?pipelineRunId=${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { depletion?: unknown };
      const data = normalizeDepletion(body?.depletion);
      if (data) {
        setDepletionData(runId, data, "loaded", null);
        return;
      }
      lastError = "запись DepletionRun ещё не появилась";
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < DEPLETION_FETCH_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, DEPLETION_FETCH_RETRY_MS * attempt));
    }
  }
  setDepletionData(runId, null, "error", lastError);
}
