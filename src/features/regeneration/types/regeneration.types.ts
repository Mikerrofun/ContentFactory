// Контракты этапа перегенерации (Regeneration). Чистые структуры — без БД/сети.
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type {
  WinnerProblemCategory,
  WinnerProblemsSummary,
  WinnerSpecificProblem,
} from "@/features/generation/Generation/steps/judge/types";
import type { ClaimRecord } from "@/features/validation/Validation/steps/analyst/types";
import type { ValidationVerdict } from "@/features/validation/Validation/steps/checkers/verdict";
import type { SynthesizedIssue, ValidationSummary } from "@/features/validation/Validation/steps/synthesizer/types";
import type { MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import type { REGENERATION_FIX_ACTIONS } from "../config/regeneration.config";

export type RegenerationStatus = "done" | "skipped" | "failed";
export type RegenerationMode = "surgical" | "deep";
export type RegenerationContextKind = "full" | "anchor" | "none";
export type RegenerationFixAction = (typeof REGENERATION_FIX_ACTIONS)[number];

export interface RegenerationFixItem {
  id: string;
  claimId?: string;
  paragraph: string;
  severity: SynthesizedIssue["severity"];
  action: RegenerationFixAction;
  note: string;
}

export type RegenerationGuardWarningKind =
  | "short_high_quote_survived"
  | "medium_groundedness_quote_survived"
  | "high_token_overlap";

export interface RegenerationGuardWarning {
  kind: RegenerationGuardWarningKind;
  id: string;
  paragraph: string;
  severity: SynthesizedIssue["severity"];
  quote: string;
  message: string;
  overlap?: number;
}

export interface PreparedRegenerationIssue extends SynthesizedIssue {
  id: string;
  claimType?: ClaimRecord["type"];
  claimText?: string;
}

export interface PreparedJudgeNote extends WinnerSpecificProblem {
  id: string;
}

export type { WinnerProblemCategory, WinnerProblemsSummary, WinnerSpecificProblem };

export interface BestExample {
  id: string;
  text: string;
  pillar: string | null;
}

export interface UsedPromptFile {
  name: string;
  version: string;
}

export interface ParagraphDiffItem {
  index: number; // 1-based порядковый номер блока в diff
  status: "unchanged" | "modified" | "added" | "removed";
  before: string | null;
  after: string | null;
}

export interface RegenerationDiff {
  paragraphs: ParagraphDiffItem[];
  changedParagraphs: number;
  totalParagraphs: number;
  editRatio: number;
  wordEditRatio?: number;
  lenBefore: number;
  lenAfter: number;
  antiCountBefore: number;
  antiCountAfter: number;
  usedFiles: UsedPromptFile[];
}

export interface PreparedRegenerationInput {
  pillar: Pillar;
  topic: string | null;
  oldText: string;
  mode: RegenerationMode;
  hasGroundednessIssues: boolean;
  usedFullBundle: boolean;
  contextKind: RegenerationContextKind;
  contextText: string | null;
  issues: PreparedRegenerationIssue[];
  judgeSpecificNotes: PreparedJudgeNote[];
  judgeGeneralNotes: string[];
  bestExamples: BestExample[];
}

export interface RunRegenerationInput {
  pipelineRunId: string | null;
  generatedPostId?: string | null;
  pillar: Pillar;
  topic: string | null;
  oldText: string;
  verdict: ValidationVerdict | null;
  summary: ValidationSummary | null;
  claims?: ClaimRecord[];
  bundleContext?: string | null;
  markerRules?: MarkerRule[];
  winnerProblemsSummary?: WinnerProblemsSummary | null;
}

export interface RunRegenerationOutput {
  regenerationRunId: string | null;
  status: RegenerationStatus;
  mode: RegenerationMode | null;
  usedFullBundle: boolean;
  oldText: string;
  regeneratedText: string | null;
  diff: RegenerationDiff | null;
  inputIssues: SynthesizedIssue[];
  fixes?: RegenerationFixItem[] | null;
  parseWarnings?: string[];
  guardWarnings?: RegenerationGuardWarning[];
  bestExampleIds: string[];
  model: string | null;
  fallback?: boolean;
  promptVersion: string | null;
  cost: number;
  goodCost?: number;
  wastedCost?: number;
  attempts: number;
  durationMs?: number;
  error: string | null;
}

export interface PersistRegenerationInput {
  pipelineRunId: string | null;
  pillar: Pillar;
  status: RegenerationStatus;
  mode: RegenerationMode | null;
  usedFullBundle: boolean;
  oldText: string;
  regeneratedText: string | null;
  diff: RegenerationDiff | null;
  inputIssues: SynthesizedIssue[];
  fixes?: RegenerationFixItem[] | null;
  bestExampleIds: string[];
  model: string | null;
  promptVersion: string | null;
}

export interface RegenerationDeps {
  chat?: ChatFn;
  signal?: AbortSignal;
  loadRegenerationPrompt?: () => Promise<{ text: string; version: string }>;
  loadGuardrails?: () => Promise<{ text: string; version: string }>;
  loadBestExamples?: (ids: readonly string[]) => Promise<BestExample[]>;
  loadMarkerRules?: () => Promise<MarkerRule[]>;
  loadWinnerProblemsSummary?: (generatedPostId: string) => Promise<WinnerProblemsSummary | null>;
  persistRegenerationRun?: (record: PersistRegenerationInput) => Promise<string | null>;
}
