// Константы pipeline-run: стор, шаги, подписи, формат цены.
import { sumFlatStepCosts } from "@/shared/lib/costs";
import type { Pillar, StepId, ValidationStepId } from "../model/types";

export const STORAGE_KEY = "cf.pipeline-run.v1";

export const MAX_RUNS = 3;

export const REGEN_FETCH_ATTEMPTS = 3;
export const REGEN_FETCH_RETRY_MS = 600;

export const PUNCT_FETCH_ATTEMPTS = 3;
export const PUNCT_FETCH_RETRY_MS = 600;

export const DEPLETION_FETCH_ATTEMPTS = 3;
export const DEPLETION_FETCH_RETRY_MS = 600;


export const STEP_ORDER: StepId[] = [
  "bundle",
  "eval",
  "assembled",
  "cleaned",
  "drafts",
  "judge",
  "validation",
  "regeneration",
  "validation_after",
  "punctuation",
  "title",
  "final",
  "depletion",
];

export const STEP_LABELS: Record<StepId, string> = {
  bundle: "Bundle · retrieve",
  eval: "Eval · evalKit",
  assembled: "Assembled · G1",
  cleaned: "Cleaned · G2",
  drafts: "Drafts · G3 ×3",
  judge: "Judge · G4/G5",
  validation: "Validation",
  regeneration: "Regeneration",
  validation_after: "Validation · после",
  punctuation: "Punctuation",
  title: "Title",
  final: "Final",
  depletion: "Depletion · износ",
};

// Порядок подэтапов Validation: аналитик, чекеры в порядке запуска, затем синтезатор.
export const VALIDATION_STEP_ORDER: ValidationStepId[] = [
  "analyst",
  "groundedness",
  "compliance",
  "voice_tone",
  "ai_tells",
  "structure",
  "synthesizer",
];

export const VALIDATION_STEP_LABELS: Record<ValidationStepId, string> = {
  analyst: "Аналитик · паспорт текста",
  groundedness: "Сверка фактов с материалами",
  compliance: "Проверка обещаний и ограничений",
  voice_tone: "Тон и разговорность формулировок",
  ai_tells: "Признаки машинного письма",
  structure: "Структурная целостность хода мысли",
  synthesizer: "Сводка замечаний · синтезатор",
};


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

export function sumStepCosts(costs: unknown): number {
  return sumFlatStepCosts(costs);
}

// USD: free → $0, мелкие — 4 знака.
export function formatCost(cost: number | null | undefined): string {
  if (cost == null) return "—";
  if (cost === 0) return "$0";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(3)}`;
}


export function formatPercent(ratio: number | null | undefined): string {
  if (ratio == null) return "—";
  return `${Math.round(ratio * 100)}%`;
}

// Русская форма числительного: 1 прогон / 2 прогона / 5 прогонов.
export function pluralizeRu(n: number, forms: [string, string, string]): string {
  const mod100 = Math.abs(n) % 100;
  const mod10 = mod100 % 10;
  if (mod100 > 10 && mod100 < 20) return forms[2];
  if (mod10 === 1) return forms[0];
  if (mod10 >= 2 && mod10 <= 4) return forms[1];
  return forms[2];
}

export function runsWord(n: number): string {
  return pluralizeRu(n, ["прогон", "прогона", "прогонов"]);
}

export function formatRunsCount(n: number): string {
  return `${n} ${runsWord(n)}`;
}
