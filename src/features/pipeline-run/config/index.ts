// Константы пайплайн-рана: ключ стора, лимиты, легенда пиллар→углы, форматтер валюты, подписи.
import type { Pillar, StepId } from "../model/types";

export const STORAGE_KEY = "cf.pipeline-run.v1";

export const MAX_RUNS = 3;

// Порядок шагов в карточке прогона.
export const STEP_ORDER: StepId[] = [
  "bundle",
  "eval",
  "assembled",
  "cleaned",
  "drafts",
  "judge",
  "title",
  "final",
];

export const STEP_LABELS: Record<StepId, string> = {
  bundle: "Bundle · retrieve",
  eval: "Eval · evalKit",
  assembled: "Assembled · G1",
  cleaned: "Cleaned · G2",
  drafts: "Drafts · G3 ×3",
  judge: "Judge · G4/G5",
  title: "Title · G6",
  final: "Final · G7",
};

// Легенда «пиллар → 3 угла» (статичная, из плана §1.1). Бэкенд также шлёт legend в drafts.
export const PILLAR_LEGEND: Record<Pillar, string[]> = {
  PROOF: ["facts", "scene", "curiosity"],
  METHOD: ["facts", "problem-solution", "anti-myth"],
  TRUST: ["conversational", "problem-solution", "anti-myth"],
  HUMAN: ["scene", "conversational", "curiosity"],
};

export const MODE_LABELS: Record<string, string> = {
  exact: "Exact",
  random: "Random",
  batch: "Batch",
};

// Стоимость шага/итог в USD. free → «$0», мелкие — 4 знака.
export function formatCost(cost: number | null | undefined): string {
  if (cost == null) return "—";
  if (cost === 0) return "$0";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(3)}`;
}

// Доля (0..1) → «N%».
export function formatPercent(ratio: number | null | undefined): string {
  if (ratio == null) return "—";
  return `${Math.round(ratio * 100)}%`;
}