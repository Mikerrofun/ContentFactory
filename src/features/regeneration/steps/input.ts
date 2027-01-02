// Подготовка входа перегенерации: выбор режима (surgical/deep) и условная подача бандла/якоря.
import { splitAnchorFromBundle } from "@/shared/lib/prompt-sections";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { normalizeWinnerProblemsSummary } from "@/features/generation/Generation/steps/judge/winner-summary";
import type { ClaimRecord } from "@/features/validation/Validation/steps/analyst/types";
import type { ValidationVerdict } from "@/features/validation/Validation/steps/checkers/verdict";
import type { SynthesizedIssue } from "@/features/validation/Validation/steps/synthesizer/types";
import {
  REGENERATOR_DEEP_ISSUES_THRESHOLD,
  REGENERATOR_DEEP_TOTAL_ISSUES_THRESHOLD,
} from "../config/regeneration.config";
import type {
  BestExample,
  PreparedJudgeNote,
  PreparedRegenerationInput,
  PreparedRegenerationIssue,
  RegenerationContextKind,
  RegenerationMode,
  WinnerProblemsSummary,
} from "../types/regeneration.types";

export function hasGroundednessIssues(issues: readonly SynthesizedIssue[]): boolean {
  return issues.some((issue) => issue.checkers.includes("groundedness"));
}

export function selectRegenerationMode(
  verdict: ValidationVerdict | null,
  issues: readonly SynthesizedIssue[],
): RegenerationMode {
  if (verdict === "fail") return "deep";

  const seriousCount = issues.filter(
    (i) => i.severity === "high" || i.severity === "medium",
  ).length;
  if (seriousCount >= REGENERATOR_DEEP_ISSUES_THRESHOLD) return "deep";

  if (issues.length >= REGENERATOR_DEEP_TOTAL_ISSUES_THRESHOLD) return "deep";

  const hasMediumStructure = issues.some(
    (i) => i.checkers.includes("structure") && i.severity === "medium",
  );
  if (hasMediumStructure) return "deep";

  const hasMediumCompliance = issues.some(
    (i) => i.checkers.includes("compliance") && i.severity === "medium",
  );
  if (hasMediumCompliance) return "deep";

  const agreedSeriousCount = issues.filter(
    (i) => i.agreedByBoth && i.severity !== "low",
  ).length;
  if (agreedSeriousCount >= 2) return "deep";

  const agreedLowCount = issues.filter(
    (i) => i.agreedByBoth && i.severity === "low",
  ).length;
  if (agreedLowCount >= 3) return "deep";

  return "surgical";
}

export function prepareRegenerationInput(params: {
  pillar: Pillar;
  topic: string | null;
  oldText: string;
  verdict: ValidationVerdict | null;
  issues: SynthesizedIssue[];
  claims?: ClaimRecord[];
  bundleContext?: string | null;
  bestExamples: BestExample[];
  winnerProblemsSummary?: WinnerProblemsSummary | null;
}): PreparedRegenerationInput {
  const claimById = new Map<string, ClaimRecord>();
  for (const claim of params.claims ?? []) {
    const key = claim.id.trim();
    if (key) claimById.set(key, claim);
  }

  // Сохраняем исходный список замечаний синтезатора сверху вниз (P1 -> Pn),
  // присваивая локальный детерминированный ID F1..Fn (не конфликтует с P1, C1 и слитыми sourceIds).
  const issues: PreparedRegenerationIssue[] = params.issues.map((issue, idx) => {
    const claim = issue.claimId ? claimById.get(issue.claimId.trim()) : undefined;
    const enriched: PreparedRegenerationIssue = {
      ...issue,
      id: `F${idx + 1}`,
    };
    if (claim) {
      enriched.claimType = claim.type;
      enriched.claimText = claim.text;
    }
    return enriched;
  });
  const groundedness = hasGroundednessIssues(issues);
  const mode = selectRegenerationMode(params.verdict, issues);
  const needsFullBundle = groundedness || mode === "deep";

  const trimmedBundle = params.bundleContext?.trim() ?? "";
  let contextKind: RegenerationContextKind = "none";
  let contextText: string | null = null;
  let usedFullBundle = false;

  if (trimmedBundle) {
    if (needsFullBundle) {
      contextKind = "full";
      contextText = trimmedBundle;
      usedFullBundle = true;
    } else {
      const { anchorPrefix } = splitAnchorFromBundle(trimmedBundle);
      if (anchorPrefix.trim()) {
        contextKind = "anchor";
        contextText = anchorPrefix.trim();
        usedFullBundle = false;
      } else {
        // Если маркеры якоря в бандле отсутствуют, безопаснее отдать бандл целиком, чем потерять фактуру.
        contextKind = "full";
        contextText = trimmedBundle;
        usedFullBundle = true;
      }
    }
  }

  // Заметки судьи намеренно НЕ смешиваются с issues и не влияют на selectRegenerationMode,
  // hasGroundednessIssues, Number-Lock, requiresEdit и expectedIssues.
  const normalizedJudgeSummary = normalizeWinnerProblemsSummary(params.winnerProblemsSummary);
  const judgeSpecificNotes: PreparedJudgeNote[] = (normalizedJudgeSummary?.specific ?? []).map(
    (item, idx) => ({
      id: `J${idx + 1}`,
      ...item,
    }),
  );
  const judgeGeneralNotes = normalizedJudgeSummary?.general_notes ?? [];

  return {
    pillar: params.pillar,
    topic: params.topic,
    oldText: params.oldText,
    mode,
    hasGroundednessIssues: groundedness,
    usedFullBundle,
    contextKind,
    contextText,
    issues,
    judgeSpecificNotes,
    judgeGeneralNotes,
    bestExamples: params.bestExamples,
  };
}
