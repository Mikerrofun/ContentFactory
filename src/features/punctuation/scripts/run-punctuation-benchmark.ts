// Калибровка этапа Punctuation на JSON-бенчмарке (по умолчанию punctuation-benchmarkv2.json).
// Гоняет ТОЛЬКО этот этап (без пайплайна и БД), профиль base, промпт с диска.
// Запуск: npx tsx src/features/punctuation/scripts/run-punctuation-benchmark.ts [--benchmark path] [--limit N] [--out path]
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { runWithModelProfile } from "@/shared/lib/llm/model-profile-context";
import { chatWithFallback } from "@/shared/lib/llm";
import type { ChatFn, ChatMessage, ChatResult } from "@/shared/lib/llm/types";
import {
  PUNCTUATION_MAX_REJECTED_RATIO,
  PUNCTUATION_MAX_TOKENS,
  PUNCTUATION_TEMPERATURE,
  applyAndGuardEdits,
  parsePunctuationResponse,
  runPunctuation,
} from "@/features/punctuation";
import type { PunctuationEdit, RawLlmPunctuationEdit } from "@/features/punctuation";
import { splitParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";

const ROOT = process.cwd();
const DEFAULT_BENCHMARK_PATH = path.join(ROOT, "data/calibration/punctuation-benchmark/benckmark/punctuation-benchmarkv2.json");
const PROMPT_PATH = path.join(ROOT, "docs/Info_ForGeneration/generation/punctuation/Punctuation_Prompt.md");
const DEFAULT_OUT_DIR = path.join(ROOT, "data/calibration/punctuation-benchmark/runs");

interface ExpectedEdit {
  category: "punctuation" | "orthography";
  find: string;
  replace: string;
}

interface BenchmarkCase {
  id: string;
  text: string;
  expected: { edits: ExpectedEdit[] };
}

interface ParsedAttempt {
  attempt: number;
  rawEdits: RawLlmPunctuationEdit[];
  applied: PunctuationEdit[];
  rejected: PunctuationEdit[];
}

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function buildGoldText(source: string, edits: ExpectedEdit[]): { gold: string; invalidSpans: number[] } {
  const invalidSpans: number[] = [];
  const spans: Array<{ start: number; end: number; replacement: string; index: number }> = [];
  for (const [index, edit] of edits.entries()) {
    const start = source.indexOf(edit.find);
    if (start < 0) {
      invalidSpans.push(index + 1);
      continue;
    }
    spans.push({ start, end: start + edit.find.length, replacement: edit.replace, index });
  }
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i].start < spans[i - 1].end) invalidSpans.push(spans[i].index + 1);
  }
  let gold = source;
  for (const span of [...spans].reverse()) {
    gold = gold.slice(0, span.start) + span.replacement + gold.slice(span.end);
  }
  return { gold, invalidSpans };
}

// Текст до LLM на каждой попытке восстанавливается из сообщений, реально ушедших в модель,
// чтобы реплей гвардов считался по тому же входу (stateful-ретрай меняет текст).
function reconstructWorkingText(messages: ChatMessage[]): string | null {
  const user = messages.find((m) => m.role === "user");
  if (!user) return null;
  const match = user.content.match(/^\[P1\] /m);
  if (!match || match.index === undefined) return null;
  return splitParagraphs(user.content.slice(match.index).replace(/^\[P\d+\] /gm, "")).join("\n\n");
}

function sameEdit(actual: { find: string; replace: string }, expected: ExpectedEdit): boolean {
  return normalize(actual.find) === normalize(expected.find) && normalize(actual.replace) === normalize(expected.replace);
}


async function runCase(
  benchmarkCase: BenchmarkCase,
  systemPrompt: string,
  promptVersion: string,
): Promise<Record<string, unknown>> {
  const attempts: ParsedAttempt[] = [];
  let totalCost = 0;
  let model: string | null = null;

  const chat: ChatFn = async (messages: ChatMessage[]): Promise<ChatResult> => {
    const result = await chatWithFallback(messages, {
      case: "punctuation",
      temperature: PUNCTUATION_TEMPERATURE,
      maxTokens: PUNCTUATION_MAX_TOKENS,
      responseFormat: { type: "json_object" },
    });
    totalCost += result.cost ?? 0;
    model = result.model;

    const workingText = reconstructWorkingText(messages) ?? benchmarkCase.text;
    const parsed = parsePunctuationResponse(result.text);
    const replay = parsed.ok
      ? applyAndGuardEdits(workingText, parsed.edits, attempts.length + 1)
      : null;
    attempts.push({
      attempt: attempts.length + 1,
      rawEdits: parsed.ok ? parsed.edits : [],
      applied: replay?.appliedEdits ?? [],
      rejected: replay?.rejectedEdits ?? [],
    });
    return result;
  };

  const result = await runWithModelProfile("base", () =>
    runPunctuation(
      { pipelineRunId: `calib:${benchmarkCase.id}`, pillar: "PROOF", text: benchmarkCase.text },
      {
        chat,
        loadPrompt: async () => ({ text: systemPrompt, version: promptVersion }),
        persist: async () => `calib:${benchmarkCase.id}`,
      },
    ),
  );

  const { gold, invalidSpans } = buildGoldText(benchmarkCase.text, benchmarkCase.expected.edits);
  const agentText = result.correctedText ?? benchmarkCase.text;
  const appliedEdits = result.diff?.edits ?? [];

  const perExpected = benchmarkCase.expected.edits.map((expected, idx) => {
    const fixPresent = agentText.includes(expected.replace);
    const oldPresent = agentText.includes(expected.find);
    const matchedApplied = appliedEdits.filter((e) => sameEdit(e, expected));
    const matchedRaw = attempts.flatMap((a) => a.rawEdits).filter((e) => sameEdit(e, expected));
    const rejectedForSpan = attempts.flatMap((a) =>
      a.rejected.filter((r) => normalize(r.find) === normalize(expected.find) || normalize(r.replace) === normalize(expected.replace)),
    );
    const status = fixPresent && !oldPresent ? "fixed" : oldPresent ? "missed" : "changed_differently";
    return {
      index: idx + 1,
      category: expected.category,
      find: expected.find,
      replace: expected.replace,
      benchmarkSpanValid: !invalidSpans.includes(idx + 1),
      status,
      matchedAppliedCount: matchedApplied.length,
      matchedRawCount: matchedRaw.length,
      rejectedEdits: rejectedForSpan.map((r) => ({
        reason: r.rejectReason,
        detail: r.rejectDetail,
        find: r.find,
        replace: r.replace,
      })),
    };
  });

  const perApplied = appliedEdits.map((edit) => {
    const matchedIdx = benchmarkCase.expected.edits.findIndex((e) => sameEdit(edit, e));
    return {
      source: edit.source,
      paragraph: edit.paragraph,
      category: edit.category,
      find: edit.find,
      replace: edit.replace,
      reason: edit.reason,
      matchesExpected: matchedIdx >= 0 ? matchedIdx + 1 : null,
    };
  });

  const fixedCount = perExpected.filter((e) => e.status === "fixed").length;
  const expectedCount = benchmarkCase.expected.edits.length;
  const llmApplied = perApplied.filter((e) => e.source === "llm" && e.matchesExpected !== null).length;
  const llmAppliedTotal = perApplied.filter((e) => e.source === "llm").length;
  const precision = llmAppliedTotal === 0 ? (expectedCount === 0 ? 1 : 0) : llmApplied / llmAppliedTotal;
  const recall = expectedCount === 0 ? 1 : fixedCount / expectedCount;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    id: benchmarkCase.id,
    benchmark: { expectedCount, goldText: gold, invalidSpans },
    agent: {
      status: result.status,
      error: result.error,
      model,
      attempts: result.attempts,
      cost: result.cost,
      costMeasured: totalCost,
      durationMs: result.durationMs,
      promptVersion: result.promptVersion,
      score: result.score,
      errorCount: result.errorCount,
      correctedText: result.correctedText,
      diff: result.diff,
    },
    attempts,
    evaluation: {
      exactMatch: agentText === gold,
      normalizedMatch: normalize(agentText) === normalize(gold),
      expectedFixed: fixedCount,
      expectedMissed: perExpected.filter((e) => e.status === "missed").length,
      expectedChangedDifferently: perExpected.filter((e) => e.status === "changed_differently").length,
      precision: Math.round(precision * 1000) / 1000,
      recall: Math.round(recall * 1000) / 1000,
      f1: Math.round(f1 * 1000) / 1000,
      unexpectedAppliedEdits: perApplied.filter((e) => e.source === "llm" && e.matchesExpected === null).length,
      rawEditsProposed: attempts.flatMap((a) => a.rawEdits).length,
      rawEditsRejected: attempts.flatMap((a) => a.rejected).length,
      perExpected,
      perApplied,
    },
  };
}

async function main(): Promise<void> {
  const benchmarkPath = arg("--benchmark")
    ? path.resolve(ROOT, arg("--benchmark")!)
    : DEFAULT_BENCHMARK_PATH;
  const benchmark = JSON.parse(readFileSync(benchmarkPath, "utf8")) as BenchmarkCase[];
  const promptText = readFileSync(PROMPT_PATH, "utf8").trim();
  const promptVersion = `disk-${createHash("sha256").update(promptText).digest("hex").slice(0, 12)}`;
  const limit = Number(arg("--limit") ?? "0") || 0;
  const cases = limit > 0 ? benchmark.slice(0, limit) : benchmark;

  const results: Array<Record<string, unknown>> = [];
  for (const benchmarkCase of cases) {
    process.stderr.write(`[calib] run ${benchmarkCase.id} ...\n`);
    try {
      const result = await runCase(benchmarkCase, promptText, promptVersion);
      results.push(result);
      const ev = result.evaluation as { expectedFixed: number; f1: number };
      const ag = result.agent as { status: string; attempts: number; score: number };
      process.stderr.write(
        `[calib] ${benchmarkCase.id} DONE: fixed=${ev.expectedFixed}, f1=${ev.f1}, status=${ag.status}, score=${ag.score}\n`,
      );
    } catch (err) {
      results.push({ id: benchmarkCase.id, error: (err as Error).message });
      process.stderr.write(`[calib] ${benchmarkCase.id} ERROR: ${(err as Error).message}\n`);
    }
  }

  const allExpected = cases.reduce((sum, c) => sum + c.expected.edits.length, 0);
  const fixedTotal = results.reduce(
    (sum, r) => sum + ((r.evaluation as { expectedFixed?: number } | undefined)?.expectedFixed ?? 0),
    0,
  );
  const summary = {
    profile: "base",
    promptVersion,
    promptPath: PROMPT_PATH,
    benchmarkPath,
    casesTotal: cases.length,
    expectedTotal: allExpected,
    fixedTotal,
    recallTotal: allExpected === 0 ? 1 : Math.round((fixedTotal / allExpected) * 1000) / 1000,
    exactMatches: results.filter((r) => (r.evaluation as { exactMatch?: boolean } | undefined)?.exactMatch).length,
    normalizedMatches: results.filter((r) => (r.evaluation as { normalizedMatch?: boolean } | undefined)?.normalizedMatch).length,
    totalCost: results.reduce((sum, r) => sum + ((r.agent as { cost?: number } | undefined)?.cost ?? 0), 0),
    maxRejectedRatio: PUNCTUATION_MAX_REJECTED_RATIO,
    maxTokens: PUNCTUATION_MAX_TOKENS,
    temperature: PUNCTUATION_TEMPERATURE,
  };

  const outPath = arg("--out") ?? path.join(DEFAULT_OUT_DIR, `base-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2), "utf8");
  process.stderr.write(`[calib] saved -> ${outPath}\n`);
  process.stdout.write(`${outPath}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
