// Контракты оркестратора Validation (RunValidation) и оболочки паспорта для БД.
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { StepCostEntry, StepCostsMap } from "@/shared/lib/costs";
import type { ValidationStepError } from "@/shared/lib/step-errors";
import type { ValidationStepId } from "@/features/pipeline/events";
import type { PassportMetrics, TextPassport } from "../steps/analyst/types";
import type { CheckerEntry } from "../steps/checkers/types";
import type { ValidationVerdict } from "../steps/checkers/verdict";
import type { ValidationSummary } from "../steps/synthesizer/types";

export type ValidationTargetKind = "generated" | "human_final";

export interface RunValidationInput {
  text: string;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  generatedPostId: string | null;
  pipelineRunId: string | null;
  postId?: string | null;
  targetKind?: ValidationTargetKind;
  bundleContext?: string | null;
}

export interface AnalysisEntry {
  round: number;
  model: string;
  cost: number;
  promptVersion: string;
  passport: TextPassport;
}

export interface RunValidationOutput {
  validationRunId: string | null;
  passport: TextPassport | null;
  metrics: PassportMetrics | null;
  model: string | null;
  cost: number;
  costs?: StepCostsMap<ValidationStepId>;
  durationMs?: number;
  error: string | null;
  stepErrors?: ValidationStepError[];
  checks: CheckerEntry[];
  verdict: ValidationVerdict | null;
  summary?: ValidationSummary | null;
}

export interface ValidationDeps {
  chat?: import("@/features/generation/BodyGeneration/lib/chat-types").ChatFn;
  signal?: AbortSignal;
  loadAnalystPrompt?: () => Promise<{ text: string; version: string }>;
  loadMarkerRules?: () => Promise<import("@/scripts/chunking/lib/markers/regex-markers").MarkerRule[]>;
  extractJsonObject?: (raw: string) => string | null;
  loadGroundednessPrompt?: () => Promise<{ text: string; version: string }>;
  loadCompliancePrompt?: () => Promise<{ text: string; version: string }>;
  loadVoiceTonePrompt?: () => Promise<{ text: string; version: string }>;
  loadAiTellsPrompt?: () => Promise<{ text: string; version: string }>;
  loadStructurePrompt?: () => Promise<{ text: string; version: string }>;
  loadGuardrails?: () => Promise<{ text: string; version: string }>;
  loadSubAgentsBasePrompt?: () => Promise<{ text: string; version: string }>;
  loadSynthesizerPrompt?: () => Promise<{ text: string; version: string }>;
  persistValidationRun?: (
    report: {
      generatedPostId: string | null;
      pipelineRunId: string | null;
      postId?: string | null;
      targetKind?: ValidationTargetKind;
      pillar: Pillar;
      inputText: string;
      analysis: AnalysisEntry[];
      checks: CheckerEntry[];
      verdict: ValidationVerdict | null;
      summary?: ValidationSummary | null;
      costs?: StepCostsMap<ValidationStepId> | null;
      durationMs?: number | null;
      error?: string | null;
      stepErrors?: ValidationStepError[] | null;
    },
  ) => Promise<string | null>;
  recordSubStepCost?: (validationRunId: string, subStep: ValidationStepId, entry: StepCostEntry) => Promise<void>;
  // Устаревший колбэк оставлен только для обратной совместимости старых unit-тестов;
  // в pipeline/index.ts НЕ передаётся, чтобы ValidationRun.costs не дублировались в PipelineRun.costs.
  recordCost?: (step: import("@/features/pipeline/events").CostStep, cost: number) => Promise<void>;
  onEvent?: (evt: import("@/features/pipeline/events").PipelineEvent) => void;
}
