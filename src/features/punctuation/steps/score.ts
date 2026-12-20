// Шаг 5: детерминированный расчёт diff-сводки, errorCount, score (0.00..1.00) и status.
// В финальном diff.edits хранятся ТОЛЬКО применённые правки (суммарно по всем раундам ретрая).
import {
  PUNCTUATION_SCORE_MAX,
  PUNCTUATION_SCORE_MIN,
  PUNCTUATION_SCORE_PENALTIES,
} from "../config/punctuation.config";
import type {
  PunctuationDiff,
  PunctuationDiffSummary,
  PunctuationEdit,
  PunctuationStatus,
} from "../types/punctuation.types";

export interface PunctuationScoreResult {
  status: Exclude<PunctuationStatus, "failed">;
  diff: PunctuationDiff;
  errorCount: number;
  score: number;
}

export function buildDiffSummary(
  appliedEdits: PunctuationEdit[],
  unresolvedRejected = 0,
): PunctuationDiffSummary {
  const summary: PunctuationDiffSummary = {
    applied: 0,
    rejected: Math.max(0, unresolvedRejected),
    byCategory: {
      punctuation: 0,
      orthography: 0,
      typography: 0,
    },
    bySource: {
      rule: 0,
      llm: 0,
    },
  };

  for (const edit of appliedEdits) {
    if (edit.status !== "applied") continue;
    summary.applied += 1;
    summary.byCategory[edit.category] += 1;
    summary.bySource[edit.source] += 1;
  }

  return summary;
}

export function scorePunctuationEdits(
  edits: PunctuationEdit[],
  unresolvedRejected = 0,
): PunctuationScoreResult {
  const appliedOnly = edits.filter((e) => e.status === "applied");
  const summary = buildDiffSummary(appliedOnly, unresolvedRejected);
  const diff: PunctuationDiff = { edits: appliedOnly, summary };

  if (summary.applied === 0) {
    return {
      status: "clean",
      diff,
      errorCount: 0,
      score: PUNCTUATION_SCORE_MAX,
    };
  }

  const rawPenalty =
    summary.byCategory.orthography * PUNCTUATION_SCORE_PENALTIES.orthography +
    summary.byCategory.punctuation * PUNCTUATION_SCORE_PENALTIES.punctuation +
    summary.byCategory.typography * PUNCTUATION_SCORE_PENALTIES.typography;

  const clamped = Math.max(
    PUNCTUATION_SCORE_MIN,
    Math.min(PUNCTUATION_SCORE_MAX, PUNCTUATION_SCORE_MAX - rawPenalty),
  );
  const score = Math.round(clamped * 100) / 100;
  const errorCount = summary.byCategory.punctuation + summary.byCategory.orthography;

  return {
    status: "done",
    diff,
    errorCount,
    score,
  };
}
