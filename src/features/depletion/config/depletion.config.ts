// Все пороги, коэффициенты, тиры cooldown и пути к промптам контура Depletion (Этап 3).
import type { CoreType } from "@/features/retrieval/types/retrieval.types";
import type { CooldownTier, DepletionThresholdsSnapshot, FactUsageLevel } from "../types/depletion.types";

export const DEPLETION_MODEL_CASE = "depletion_facts" as const;
export const DEPLETION_TEMPERATURE = 0;

export const POST_FACTS_MIN = 5;
export const POST_FACTS_MAX = 12;

// Калибровочная гипотеза V2 против V1 (0.70 / 0.30): проверяется на аудите V2.
export const W_FACT = 0.75;
export const W_BODY = 0.25;

// Префильтр шума включён по итогам калибровочного аудита V1.
export const DEPLETION_PREFILTER_TAU = 0.5;
export const MAX_CHECKER_CANDIDATES = 25;

export const FACT_LEVEL_WEIGHTS: Readonly<Record<FactUsageLevel, number>> = {
  none: 0,
  partial: 0.5,
  full: 1.0,
};

export const PRESENCE_PENALTY_STEP = 0.03;
// Потолок ограничивает только штраф донора за накопленные bundleHits (не factsRatio и не bodyBonus).
export const DONOR_PRESENCE_PENALTY_CAP = 0.35;

export const BODY_HIGH_TAU_BY_TYPE: Readonly<Record<CoreType, number>> = {
  knowledge: 0.78,
  case: 0.84,
};

export function getBodyHighTau(type: CoreType): number {
  return BODY_HIGH_TAU_BY_TYPE[type];
}

export const BODY_HIGH_BONUS = 0.1;

export interface CooldownTierRule {
  tier: CooldownTier;
  minDelta: number;
  days: number;
}

// Единый контракт длительности тиров для ядра и специй.
export const COOLDOWN_TIER_DAYS: Readonly<Record<CooldownTier, number>> = {
  none: 0,
  soft: 4,
  medium: 7,
  high: 12,
};

// Порядок от старшего к младшему для однозначного выбора по plannedDelta.
export const COOLDOWN_TIERS: readonly CooldownTierRule[] = [
  { tier: "high", minDelta: 0.5, days: COOLDOWN_TIER_DAYS.high },
  { tier: "medium", minDelta: 0.3, days: COOLDOWN_TIER_DAYS.medium },
  { tier: "soft", minDelta: 0.18, days: COOLDOWN_TIER_DAYS.soft },
  { tier: "none", minDelta: 0, days: COOLDOWN_TIER_DAYS.none },
];

export const SPICE_COOLDOWN_TIER: CooldownTier = "soft";
export const SPICE_COOLDOWN_DAYS = COOLDOWN_TIER_DAYS[SPICE_COOLDOWN_TIER];

export const PENDING_LEASE_DAYS = 21;
export const EXPIRED_COOLDOWN_SWEEP_COOLDOWN_MS = 60_000;

export const DEPLETION_PROMPT_PATHS = {
  postFacts: "docs/Info_ForGeneration/validation/depletion/Depletion_Post_Facts_Prompt.md",
  factChecker: "docs/Info_ForGeneration/validation/depletion/Depletion_Fact_Checker_Prompt.md",
} as const;

export function buildThresholdsSnapshot(): DepletionThresholdsSnapshot {
  return {
    postFactsMin: POST_FACTS_MIN,
    postFactsMax: POST_FACTS_MAX,
    wFact: W_FACT,
    wBody: W_BODY,
    prefilterTau: DEPLETION_PREFILTER_TAU,
    maxCheckerCandidates: MAX_CHECKER_CANDIDATES,
    factLevelWeights: { ...FACT_LEVEL_WEIGHTS },
    presencePenaltyStep: PRESENCE_PENALTY_STEP,
    donorPresencePenaltyCap: DONOR_PRESENCE_PENALTY_CAP,
    bodyHighTauByType: { ...BODY_HIGH_TAU_BY_TYPE },
    bodyHighBonus: BODY_HIGH_BONUS,
    cooldownTiers: COOLDOWN_TIERS.map((r) => ({ ...r })),
    spiceCooldownTier: SPICE_COOLDOWN_TIER,
    spiceCooldownDays: SPICE_COOLDOWN_DAYS,
    pendingLeaseDays: PENDING_LEASE_DAYS,
  };
}
