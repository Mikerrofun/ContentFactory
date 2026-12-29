import type { DepletionThresholdsSnapshot } from "@/features/depletion/types/depletion.types";
import type { StepCostEntry } from "@/shared/lib/costs";
import type {
  CalibrationCliOptions,
  CalibrationSummary,
  QuantileSummary,
  SampleCalibrationReport,
  VerdictDistributions,
} from "../types";

const LINE = "=".repeat(100);
const SUBLINE = "-".repeat(100);

function fmtNum(v: number | null | undefined, digits = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

function fmtUsd(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "$0.000000";
  return `$${v.toFixed(6)}`;
}

function fmtStepCost(label: string, entry: StepCostEntry | undefined | null): string {
  if (!entry) return `${label}: —`;
  const model = entry.model ?? "unknown";
  const fb = entry.fallback ? " FALLBACK" : "";
  const waste = entry.wastedCost > 0 ? ` wasted=${fmtUsd(entry.wastedCost)}` : "";
  return `${label}: ${fmtUsd(entry.cost)}${waste} | model=${model}${fb} | att=${entry.attempts ?? 0} | ${entry.durationMs ?? 0}ms`;
}

function fmtQuantileRow(label: string, q: QuantileSummary): string {
  return [
    label.padEnd(10),
    `n=${String(q.count).padStart(3)}`,
    `min=${fmtNum(q.min)}`,
    `p10=${fmtNum(q.p10)}`,
    `p25=${fmtNum(q.p25)}`,
    `med=${fmtNum(q.median)}`,
    `p75=${fmtNum(q.p75)}`,
    `p90=${fmtNum(q.p90)}`,
    `max=${fmtNum(q.max)}`,
    `mean=${fmtNum(q.mean)}`,
  ].join(" | ");
}

export function formatRunHeader(
  thresholds: DepletionThresholdsSnapshot,
  opts: CalibrationCliOptions,
  sampleCount: number,
): string {
  const tiers = thresholds.cooldownTiers
    .map((t) => `${t.tier}>=${t.minDelta}→${t.days}d`)
    .join(", ");
  return [
    LINE,
    "DEPLETION CALIBRATION RUN  [PROFILE: base | READ-ONLY: 0 DB WRITES]",
    LINE,
    `Samples: ${sampleCount} | checkTruncated: ${opts.checkTruncated} | saveJson: ${opts.saveJsonPath ?? "off"}`,
    `Weights: W_FACT=${thresholds.wFact}, W_BODY=${thresholds.wBody} | prefilterTau=${thresholds.prefilterTau} | maxCheckerCandidates=${thresholds.maxCheckerCandidates}`,
    `PostFacts: ${thresholds.postFactsMin}..${thresholds.postFactsMax} | bodyHighTau(knowledge=${thresholds.bodyHighTauByType.knowledge}, case=${thresholds.bodyHighTauByType.case}) (+${thresholds.bodyHighBonus}) | presenceStep=${thresholds.presencePenaltyStep} (donorCap=${thresholds.donorPresencePenaltyCap})`,
    `Cooldowns: ${tiers} | spice=${thresholds.spiceCooldownTier} (${thresholds.spiceCooldownDays}d)`,
    LINE,
  ].join("\n");
}

export function formatSampleReport(report: SampleCalibrationReport, index: number, total: number): string {
  const out: string[] = [];
  out.push("");
  out.push(LINE);
  out.push(
    `[${index + 1}/${total}] ${report.sampleId} (${report.origin}) | anchor=${report.anchorId} (${report.anchorType ?? "unknown"}) | ${report.durationMs}ms`,
  );
  out.push(`Title: ${report.finalTitle}`);
  out.push(
    `Stats: core=${report.stats.coreChunksCount}, spice=${report.stats.spiceChunksCount}, factsChecked=${report.stats.factsChecked}, sentToLlm=${report.stats.sentToLlm}, truncated=${report.stats.truncatedCapCount}, vecReject=${report.stats.vectorRejected} | main(F=${report.stats.fullHits}, P=${report.stats.partialHits}, N=${report.stats.noneHits}) | tail(F=${report.stats.tailFullHits}, P=${report.stats.tailPartialHits}, N=${report.stats.tailNoneHits})`,
  );

  const diagWarnings: string[] = [];
  if (report.bundleDiagnostics.missingIds.length > 0) {
    diagWarnings.push(`missingInDb=${report.bundleDiagnostics.missingIds.join(",")}`);
  }
  if (report.bundleDiagnostics.coreWithoutFacts.length > 0) {
    diagWarnings.push(`noFacts=${report.bundleDiagnostics.coreWithoutFacts.join(",")}`);
  }
  if (report.bundleDiagnostics.coreWithoutFactEmbeddings.length > 0) {
    diagWarnings.push(`noFactEmb=${report.bundleDiagnostics.coreWithoutFactEmbeddings.join(",")}`);
  }
  if (report.bundleDiagnostics.coreWithoutChunkEmbedding.length > 0) {
    diagWarnings.push(`noChunkEmb=${report.bundleDiagnostics.coreWithoutChunkEmbedding.join(",")}`);
  }
  if (diagWarnings.length > 0) {
    out.push(`Diagnostics: ${diagWarnings.join(" | ")}`);
  }

  out.push(`  ${fmtStepCost("post_facts", report.costs.post_facts)}`);
  out.push(`  ${fmtStepCost("embeddings", report.costs.embeddings)}`);
  out.push(`  ${fmtStepCost("fact_judge", report.costs.fact_judge)}`);
  if (report.tailCheckCost && (report.tailCheckCost.attempts ?? 0) > 0) {
    out.push(`  ${fmtStepCost("tail_check", report.tailCheckCost)}`);
  }

  if (report.error) {
    out.push(`ERROR [${report.error.step}]: ${report.error.message}`);
    out.push(LINE);
    return out.join("\n");
  }

  out.push("");
  out.push(`Post Facts (${report.postFacts.length}):`);
  report.postFacts.forEach((f, idx) => {
    out.push(`  ${idx + 1}. ${f}`);
  });

  out.push("");
  out.push("Core Chunks Depletion Plan:");
  out.push(
    "  chunkId     | type      | role   | nF | bodySim | avgFSim | bBonus | fRatio | presPen | delta  | cooldown   | F/P/N | trunc/rej | tail(F/P/N)",
  );
  for (const p of report.corePlans) {
    const cd = `${p.plannedCooldownTier}(${p.plannedCooldownDays}d)`.padEnd(10);
    const fpn = `${p.counts.full}/${p.counts.partial}/${p.counts.none}`.padEnd(5);
    const tr = `${p.counts.truncatedCap}/${p.counts.vectorReject}`.padEnd(9);
    const tFpn = `${p.counts.tailFull}/${p.counts.tailPartial}/${p.counts.tailNone}`;
    out.push(
      `  ${p.chunkId.padEnd(11)} | ${p.chunkType.padEnd(9)} | ${p.role.padEnd(6)} | ${String(p.factsCount).padStart(2)} | ${fmtNum(p.bodySim).padStart(7)} | ${fmtNum(p.avgFactSim).padStart(7)} | ${fmtNum(p.bodyBonus, 2).padStart(6)} | ${fmtNum(p.factsRatio).padStart(6)} | ${fmtNum(p.presencePenalty, 2).padStart(7)} | ${fmtNum(p.plannedDelta).padStart(6)} | ${cd} | ${fpn} | ${tr} | ${tFpn}`,
    );
  }

  out.push("");
  out.push(`All Fact Pairs (${report.allPairs.length}, rank 1..${report.allPairs.length}):`);
  for (const pair of report.allPairs) {
    const pid = (pair.pairId ?? "—").padEnd(3);
    const verdictStr = pair.verdict ?? "—";
    const tailStr = pair.tailVerdict ? ` | tailVerdict=${pair.tailVerdict}` : "";
    out.push(
      `  #${String(pair.rank).padStart(2, "0")} [${pid}] ${pair.chunkId} (${pair.role}) f#${pair.factIndex} | fSim=${fmtNum(pair.factSim)} bSim=${fmtNum(pair.bodySim)} score=${fmtNum(pair.pairScore)} | ${pair.decision} | verdict=${verdictStr}${tailStr}`,
    );
    out.push(`      chunkFact:    ${pair.chunkFact}`);
    out.push(`      bestPostFact: ${pair.bestPostFact}`);
  }

  out.push("");
  if (report.spicePlans.length > 0) {
    const spices = report.spicePlans
      .map((s) => `${s.chunkId}(${s.chunkType}:${s.plannedCooldownTier}/${s.plannedCooldownDays}d)`)
      .join(", ");
    out.push(`Spice Plans (${report.spicePlans.length}): ${spices}`);
  } else {
    out.push("Spice Plans (0): none");
  }

  out.push(SUBLINE);
  return out.join("\n");
}

function formatVerdictBlock(title: string, dist: VerdictDistributions): string[] {
  return [
    title,
    `  ${fmtQuantileRow("full", dist.full)}`,
    `  ${fmtQuantileRow("partial", dist.partial)}`,
    `  ${fmtQuantileRow("none", dist.none)}`,
  ];
}

export function formatCalibrationSummary(summary: CalibrationSummary): string {
  const out: string[] = [];
  out.push("");
  out.push(LINE);
  out.push("CALIBRATION SUMMARY");
  out.push(LINE);
  out.push(
    `Samples: ${summary.samplesSucceeded}/${summary.samplesTotal} succeeded (failed=${summary.samplesFailed}) | Total pairs=${summary.totalPairs} | mainChecked=${summary.mainCheckedPairs} | tailChecked=${summary.tailCheckedPairs}`,
  );

  out.push("");
  out.push(...formatVerdictBlock("pairScore (main window 1..25):", summary.pairScoreMain));
  out.push(...formatVerdictBlock("factSim   (main window 1..25):", summary.factSimMain));
  out.push("");
  out.push(...formatVerdictBlock("pairScore (ALL checked, main + tail):", summary.pairScoreAllChecked));
  out.push(...formatVerdictBlock("factSim   (ALL checked, main + tail):", summary.factSimAllChecked));

  out.push("");
  out.push("Rank Buckets (main + tail verdicts):");
  out.push("  bucket | total | checked | full | partial | none | unchecked");
  for (const b of summary.rankBuckets) {
    out.push(
      `  ${b.label.padEnd(6)} | ${String(b.total).padStart(5)} | ${String(b.checked).padStart(7)} | ${String(b.full).padStart(4)} | ${String(b.partial).padStart(7)} | ${String(b.none).padStart(4)} | ${String(b.unchecked).padStart(9)}`,
    );
  }

  out.push("");
  out.push("What-If DEPLETION_PREFILTER_TAU Simulation:");
  out.push(
    "  tau  | rej  | rej%   | kept | avg/post | max | >25 | lostMain(P/F) | lostAll(P/F) | stillTrunc(P/F)",
  );
  for (const r of summary.prefilterWhatIf) {
    out.push(
      `  ${r.tau.toFixed(2)} | ${String(r.rejectedTotal).padStart(4)} | ${r.rejectedPct.toFixed(1).padStart(5)}% | ${String(r.keptTotal).padStart(4)} | ${r.avgKeptPerPost.toFixed(2).padStart(8)} | ${String(r.maxKeptPerPost).padStart(3)} | ${String(r.postsHittingCap).padStart(3)} | ${`${r.lostPartialMain}/${r.lostFullMain}`.padStart(13)} | ${`${r.lostPartialAll}/${r.lostFullAll}`.padStart(12)} | ${`${r.tailStillTruncatedPartial}/${r.tailStillTruncatedFull}`.padStart(15)}`,
    );
  }

  out.push("");
  out.push("bodySim by Group & BODY_HIGH_TAU_BY_TYPE Trigger Count:");
  for (const g of summary.bodySimByGroup) {
    out.push(
      `  ${g.group.padEnd(17)} | ${fmtQuantileRow("bodySim", g.stats)} | bonus=${g.bonusTriggered} (0-fact=${g.bonusWithZeroFacts})`,
    );
  }

  out.push("");
  out.push("plannedDelta & Cooldown Distribution by Role:");
  for (const r of summary.depletionByRole) {
    const cd = `none=${r.cooldownCounts.none}, soft=${r.cooldownCounts.soft}, medium=${r.cooldownCounts.medium}, high=${r.cooldownCounts.high}`;
    out.push(
      `  ${r.role.padEnd(6)} | ${fmtQuantileRow("delta", r.plannedDelta)} | ${cd} | 0-fact-cd=${r.zeroFactWithCooldown}`,
    );
  }

  out.push("");
  out.push("Economics & Reliability (profile: base):");
  out.push(
    `  Prod cost (post_facts + embeddings + fact_judge): total=${fmtUsd(summary.prodTotalCost)} | avg=${fmtUsd(summary.prodAvgCostPerPost)} | min=${fmtUsd(summary.prodMinCostPerPost)} | max=${fmtUsd(summary.prodMaxCostPerPost)} | wasted=${fmtUsd(summary.prodWastedCost)}`,
  );
  if (summary.tailTotalCost > 0) {
    out.push(`  Extra tail_check cost (--check-truncated):        total=${fmtUsd(summary.tailTotalCost)}`);
  }
  for (const s of summary.costsByStep) {
    if (s.calls === 0) continue;
    const modelsStr = Object.entries(s.models)
      .map(([m, c]) => `${m}×${c}`)
      .join(", ");
    out.push(
      `  ${s.step.padEnd(10)} | calls=${s.calls} | total=${fmtUsd(s.totalCost)} | avg=${fmtUsd(s.avgCost)} | wasted=${fmtUsd(s.wastedCost)} | att=${s.totalAttempts} (retries=${s.retriesCount}, fb=${s.fallbackCount}) | avgMs=${s.avgDurationMs} | models=[${modelsStr}]`,
    );
  }

  out.push(LINE);
  return out.join("\n");
}
