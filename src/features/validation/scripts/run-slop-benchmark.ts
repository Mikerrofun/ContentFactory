// Слепой бенчмарк валидаторов (Recall) на синтетических «плохих» постах из data/calibration/slop-benchmark/inputs/.
// Для каждого поста:
//   1. Запускает аналитика (analyzeText) с промптом с диска и словарями маркеров → реальный TextPassport.
//   2. Запускает применимые чекеры параллельно в боевом x2-ансамбле с промптами с диска
//      (compliance, voice_tone, ai_tells, structure; и groundedness при наличии bundleContext).
//   3. Считает computeCheckerVerdict и computeVerdict, ничего не пишет в БД.
//   4. Сохраняет полный отчёт в data/calibration/slop-benchmark/runs/<id>.json.
//
// Запуск:
//   npx tsx src/features/validation/scripts/run-slop-benchmark.ts
//   npx tsx src/features/validation/scripts/run-slop-benchmark.ts --ids=SLOP-01,SLOP-09 --concurrency=2
import "dotenv/config";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { ModelCase } from "@/config/model-registry";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import { buildMarkerRules, type MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";
import {
  AI_TELLS_MAX_TOKENS,
  AI_TELLS_STEP_TIMEOUT_MS,
  ANALYST_MAX_TOKENS,
  ANALYST_STEP_TIMEOUT_MS,
  COMPLIANCE_MAX_TOKENS,
  COMPLIANCE_STEP_TIMEOUT_MS,
  GROUNDEDNESS_MAX_TOKENS,
  GROUNDEDNESS_STEP_TIMEOUT_MS,
  LARGE_INPUT_STREAM_TTFT_MS,
  STRUCTURE_MAX_TOKENS,
  STRUCTURE_STEP_TIMEOUT_MS,
  VOICE_TONE_MAX_TOKENS,
  VOICE_TONE_STEP_TIMEOUT_MS,
} from "../Validation/config/validation.config";
import { analyzeText } from "../Validation/steps/analyst";
import type { TextPassport } from "../Validation/steps/analyst/types";
import { checkGroundedness, GROUNDEDNESS_CHECKER_ID, groundednessEntry } from "../Validation/steps/checkers/groundedness";
import { checkCompliance, COMPLIANCE_CHECKER_ID, complianceEntry } from "../Validation/steps/checkers/compliance";
import { checkVoiceTone, VOICE_TONE_CHECKER_ID, voiceToneEntry } from "../Validation/steps/checkers/voice-tone";
import { checkAiTells, AI_TELLS_CHECKER_ID, aiTellsEntry } from "../Validation/steps/checkers/ai-tells";
import { checkStructure, STRUCTURE_CHECKER_ID, structureEntry } from "../Validation/steps/checkers/structure";
import { computeCheckerVerdict, computeVerdict, type ValidationVerdict } from "../Validation/steps/checkers/verdict";
import type { CheckerEntry } from "../Validation/steps/checkers/types";

const DEFAULT_CONCURRENCY = 2;
const INPUT_DIR = resolve(process.cwd(), "data/calibration/slop-benchmark/inputs");
const OUT_DIR = resolve(process.cwd(), "data/calibration/slop-benchmark/runs");

const DISK_PROMPTS = {
  base: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md"),
  analyst: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Analyst_Prompt.md"),
  groundedness: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Groundedness_Prompt.md"),
  compliance: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Compliance_Prompt.md"),
  voiceTone: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Voice_Tone_Prompt.md"),
  aiTells: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_AI_Tells_Prompt.md"),
  structure: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Structure_Prompt.md"),
  guardrails: resolve(process.cwd(), "docs/Facts:Case:Best/GUARDRAILS.md"),
} as const;

interface CliOptions {
  ids: string[] | null;
  concurrency: number;
}

interface ExpectedDefect {
  id: string;
  shortLabel: string;
  quote: string;
  whyBad: string;
}

interface ShouldNotFlagItem {
  id: string;
  shortLabel: string;
  quote: string;
  whyValid: string;
}

interface SlopInput {
  id: string;
  targetChecker: "ai_tells" | "voice_tone" | "compliance" | "structure" | "groundedness";
  pillar: Pillar;
  topic: string;
  text: string;
  bundleContext: string | null;
  expectedDefects: ExpectedDefect[];
  shouldNotFlag?: ShouldNotFlagItem[];
}

interface CheckerEntryWithVerdict extends CheckerEntry {
  verdict: ValidationVerdict | null;
}

interface SlopRunResult {
  meta: {
    id: string;
    targetChecker: SlopInput["targetChecker"];
    pillar: Pillar;
    topic: string;
    hasBundle: boolean;
    textLength: number;
    bundleLength: number | null;
    runAt: string;
    durationMs: number;
    analystDurationMs: number;
    checkersDurationMs: number;
    analystCost: number;
    checkersCost: number;
    cost: number;
    analystModel: string | null;
    analystError: string | null;
    promptSource: "disk";
    ensembleEnabled: boolean;
  };
  text: string;
  bundleContext: string | null;
  expectedDefects: ExpectedDefect[];
  shouldNotFlag?: ShouldNotFlagItem[];
  passport: TextPassport | null;
  verdict: ValidationVerdict | null;
  checks: CheckerEntryWithVerdict[];
}

interface LoadedPrompts {
  base: { text: string; version: string };
  analyst: { text: string; version: string };
  groundedness: { text: string; version: string };
  compliance: { text: string; version: string };
  voiceTone: { text: string; version: string };
  aiTells: { text: string; version: string };
  structure: { text: string; version: string };
  guardrails: { text: string; version: string };
}

function parseArgs(argv: string[]): CliOptions {
  const idsArg = argv.find((a) => a.startsWith("--ids="));
  const concArg = argv.find((a) => a.startsWith("--concurrency="));

  const ids = idsArg
    ? [...new Set(idsArg.slice("--ids=".length).split(",").map((s) => s.trim()).filter(Boolean))]
    : null;
  const parsedConc = concArg ? Number(concArg.slice("--concurrency=".length)) : DEFAULT_CONCURRENCY;

  return {
    ids: ids && ids.length > 0 ? ids : null,
    concurrency: Number.isInteger(parsedConc) && parsedConc > 0 ? parsedConc : DEFAULT_CONCURRENCY,
  };
}

function loadPromptsFromDisk(): LoadedPrompts {
  const load = (p: string) => ({ text: readFileSync(p, "utf8"), version: "disk" });
  return {
    base: load(DISK_PROMPTS.base),
    analyst: load(DISK_PROMPTS.analyst),
    groundedness: load(DISK_PROMPTS.groundedness),
    compliance: load(DISK_PROMPTS.compliance),
    voiceTone: load(DISK_PROMPTS.voiceTone),
    aiTells: load(DISK_PROMPTS.aiTells),
    structure: load(DISK_PROMPTS.structure),
    guardrails: load(DISK_PROMPTS.guardrails),
  };
}

function loadMarkerRulesFromDisk(): MarkerRule[] {
  const dicts = {
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  };
  return buildMarkerRules(dicts);
}

function loadInputs(ids: string[] | null): SlopInput[] {
  const files = readdirSync(INPUT_DIR)
    .filter((f) => /^SLOP-\d+\.json$/.test(f))
    .sort();

  const all = files.map((f) => JSON.parse(readFileSync(resolve(INPUT_DIR, f), "utf8")) as SlopInput);
  if (!ids) return all;

  const byId = new Map(all.map((item) => [item.id, item]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    console.warn(`[slop-benchmark] не найдены файлы для ids: ${missing.join(", ")}`);
  }
  return ids.map((id) => byId.get(id)).filter((x): x is SlopInput => Boolean(x));
}

async function withStepDeadline<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted) {
      throw new Error(`validation/${label}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function errorCheckerEntry(checkerId: string, error: string, cost: number): CheckerEntry {
  return {
    checkerId,
    round: 1,
    score: null,
    issues: [],
    metrics: {},
    model: null,
    cost,
    promptVersion: "disk",
    basePromptVersion: "disk",
    attempts: 0,
    droppedQuotes: 0,
    error,
  };
}

async function runSinglePost(
  input: SlopInput,
  prompts: LoadedPrompts,
  markerRules: MarkerRule[],
): Promise<SlopRunResult> {
  const t0 = Date.now();
  const runAt = new Date().toISOString();
  const bundleContext = input.bundleContext?.trim() ? input.bundleContext : null;

  // 1. Аналитик (с промптом с диска и словарями маркеров)
  let analystTrackedCost = 0;
  let passport: TextPassport | null = null;
  let analystModel: string | null = null;
  let analystCost = 0;
  let analystError: string | null = null;

  const tAnalyst0 = Date.now();
  try {
    const analystRes = await withStepDeadline("analyst", ANALYST_STEP_TIMEOUT_MS, async (sig) => {
      const chat: ChatFn = async (messages) => {
        const r = await chatWithFallback(messages, {
          case: "analyst",
          temperature: 0,
          maxTokens: ANALYST_MAX_TOKENS,
          responseFormat: { type: "json_object" },
          signal: sig,
          ttftTimeoutMs: LARGE_INPUT_STREAM_TTFT_MS,
        });
        analystTrackedCost += r.cost ?? 0;
        return r;
      };
      return analyzeText(
        { text: input.text, title: null, pillar: input.pillar, topic: input.topic, format: null },
        chat,
        { loadAnalystPrompt: () => Promise.resolve(prompts.analyst) },
        markerRules,
      );
    });
    passport = analystRes.passport;
    analystModel = analystRes.model;
    analystCost = Math.max(analystTrackedCost, analystRes.cost);
  } catch (e) {
    analystError = (e as Error).message;
    analystCost = analystTrackedCost;
    console.error(`[slop-benchmark] ${input.id}/analyst FAIL: ${analystError}`);
    return {
      meta: {
        id: input.id,
        targetChecker: input.targetChecker,
        pillar: input.pillar,
        topic: input.topic,
        hasBundle: Boolean(bundleContext),
        textLength: input.text.length,
        bundleLength: bundleContext ? bundleContext.length : null,
        runAt,
        durationMs: Date.now() - t0,
        analystDurationMs: Date.now() - tAnalyst0,
        checkersDurationMs: 0,
        analystCost,
        checkersCost: 0,
        cost: analystCost,
        analystModel,
        analystError,
        promptSource: "disk",
        ensembleEnabled: true,
      },
      text: input.text,
      bundleContext,
      expectedDefects: input.expectedDefects,
      ...(input.shouldNotFlag ? { shouldNotFlag: input.shouldNotFlag } : {}),
      passport: null,
      verdict: null,
      checks: [],
    };
  }
  const analystDurationMs = Date.now() - tAnalyst0;

  // 2. Все применимые чекеры параллельно в боевом x2-ансамбле с промптами с диска
  const tCheckers0 = Date.now();
  const baseInput = {
    text: input.text,
    passport,
    pillar: input.pillar,
    topic: input.topic,
    format: null,
  };
  const loadBasePrompt = () => Promise.resolve(prompts.base);

  const runOne = async (
    checkerId: string,
    modelCaseA: ModelCase,
    modelCaseB: ModelCase,
    maxTokens: number,
    timeoutMs: number,
    ttftTimeoutMs: number | undefined,
    invoke: (chatA: ChatFn, chatB: ChatFn) => Promise<CheckerEntry>,
  ): Promise<{ entry: CheckerEntry; trackedCost: number }> => {
    let trackedCost = 0;
    const makeChat = (mc: ModelCase, sig: AbortSignal): ChatFn => async (messages) => {
      const r = await chatWithFallback(messages, {
        case: mc,
        temperature: 0,
        maxTokens,
        responseFormat: { type: "json_object" },
        signal: sig,
        ...(ttftTimeoutMs !== undefined ? { ttftTimeoutMs } : {}),
      });
      trackedCost += r.cost ?? 0;
      return r;
    };

    try {
      const entry = await withStepDeadline(checkerId, timeoutMs, async (sig) => {
        const chatA = makeChat(modelCaseA, sig);
        const chatB = makeChat(modelCaseB, sig);
        return invoke(chatA, chatB);
      });
      return { entry, trackedCost };
    } catch (e) {
      const message = (e as Error).message;
      console.error(`[slop-benchmark] ${input.id}/${checkerId} FAIL: ${message}`);
      return { entry: errorCheckerEntry(checkerId, message, trackedCost), trackedCost };
    }
  };

  const checkerTasks: Promise<{ entry: CheckerEntry; trackedCost: number }>[] = [
    runOne(
      COMPLIANCE_CHECKER_ID,
      "compliance",
      "validation_ensemble_b",
      COMPLIANCE_MAX_TOKENS,
      COMPLIANCE_STEP_TIMEOUT_MS,
      undefined,
      async (chatA, chatB) => {
        const res = await checkCompliance(
          baseInput,
          chatA,
          {
            loadCheckerPrompt: () => Promise.resolve(prompts.compliance),
            loadBasePrompt,
            loadGuardrails: () => Promise.resolve(prompts.guardrails),
            chatB,
          },
          1,
        );
        return complianceEntry(1, res);
      },
    ),
    runOne(
      VOICE_TONE_CHECKER_ID,
      "voice_tone",
      "validation_ensemble_b",
      VOICE_TONE_MAX_TOKENS,
      VOICE_TONE_STEP_TIMEOUT_MS,
      undefined,
      async (chatA, chatB) => {
        const res = await checkVoiceTone(
          baseInput,
          chatA,
          {
            loadCheckerPrompt: () => Promise.resolve(prompts.voiceTone),
            loadBasePrompt,
            chatB,
          },
          1,
        );
        return voiceToneEntry(1, res);
      },
    ),
    runOne(
      AI_TELLS_CHECKER_ID,
      "ai_tells",
      "validation_ensemble_b",
      AI_TELLS_MAX_TOKENS,
      AI_TELLS_STEP_TIMEOUT_MS,
      undefined,
      async (chatA, chatB) => {
        const res = await checkAiTells(
          baseInput,
          chatA,
          {
            loadCheckerPrompt: () => Promise.resolve(prompts.aiTells),
            loadBasePrompt,
            chatB,
          },
          1,
        );
        return aiTellsEntry(1, res);
      },
    ),
    runOne(
      STRUCTURE_CHECKER_ID,
      "structure",
      "validation_ensemble_b",
      STRUCTURE_MAX_TOKENS,
      STRUCTURE_STEP_TIMEOUT_MS,
      undefined,
      async (chatA, chatB) => {
        const res = await checkStructure(
          baseInput,
          chatA,
          {
            loadCheckerPrompt: () => Promise.resolve(prompts.structure),
            loadBasePrompt,
            chatB,
          },
          1,
        );
        return structureEntry(1, res);
      },
    ),
  ];

  if (bundleContext) {
    checkerTasks.unshift(
      runOne(
        GROUNDEDNESS_CHECKER_ID,
        "groundedness",
        "groundedness_ensemble_b",
        GROUNDEDNESS_MAX_TOKENS,
        GROUNDEDNESS_STEP_TIMEOUT_MS,
        LARGE_INPUT_STREAM_TTFT_MS,
        async (chatA, chatB) => {
          const res = await checkGroundedness(
            { ...baseInput, bundleContext },
            chatA,
            {
              loadCheckerPrompt: () => Promise.resolve(prompts.groundedness),
              loadBasePrompt,
              chatB,
            },
            1,
          );
          return groundednessEntry(1, res);
        },
      ),
    );
  }

  const results = await Promise.all(checkerTasks);
  const checkersDurationMs = Date.now() - tCheckers0;

  const rawChecks = results.map((r) => r.entry);
  const checks: CheckerEntryWithVerdict[] = rawChecks.map((entry) => ({
    ...entry,
    verdict: computeCheckerVerdict(entry),
  }));
  const verdict = computeVerdict(rawChecks);
  const checkersCost = results.reduce((sum, r) => sum + Math.max(r.trackedCost, r.entry.cost), 0);
  const totalCost = analystCost + checkersCost;
  const durationMs = Date.now() - t0;

  return {
    meta: {
      id: input.id,
      targetChecker: input.targetChecker,
      pillar: input.pillar,
      topic: input.topic,
      hasBundle: Boolean(bundleContext),
      textLength: input.text.length,
      bundleLength: bundleContext ? bundleContext.length : null,
      runAt,
      durationMs,
      analystDurationMs,
      checkersDurationMs,
      analystCost,
      checkersCost,
      cost: totalCost,
      analystModel,
      analystError: null,
      promptSource: "disk",
      ensembleEnabled: true,
    },
    text: input.text,
    bundleContext,
    expectedDefects: input.expectedDefects,
    ...(input.shouldNotFlag ? { shouldNotFlag: input.shouldNotFlag } : {}),
    passport,
    verdict,
    checks,
  };
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

function fmtCell(entry: CheckerEntryWithVerdict | undefined): string {
  if (!entry) return "—";
  if (entry.error) return "ERR";
  const s = entry.score !== null ? entry.score.toFixed(2) : "—";
  return `${s}/${entry.verdict ?? "—"}(${entry.issues.length})`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const inputs = loadInputs(opts.ids);
  if (inputs.length === 0) {
    console.error(`[slop-benchmark] не найдено входных файлов в ${INPUT_DIR}`);
    process.exit(1);
  }

  const prompts = loadPromptsFromDisk();
  const markerRules = loadMarkerRulesFromDisk();
  mkdirSync(OUT_DIR, { recursive: true });

  console.log(
    `[slop-benchmark] старт: постов=${inputs.length}, concurrency=${opts.concurrency}, ids=${inputs.map((i) => i.id).join(",")}`,
  );

  const outputs = await runPool(inputs, opts.concurrency, async (item, idx) => {
    console.log(
      `[slop-benchmark] (${idx + 1}/${inputs.length}) старт ${item.id} [target=${item.targetChecker}, ${item.pillar}, bundle=${Boolean(item.bundleContext)}]`,
    );
    const result = await runSinglePost(item, prompts, markerRules);
    const outPath = resolve(OUT_DIR, `${item.id}.json`);
    writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
    const totalIssues = result.checks.reduce((s, c) => s + c.issues.length, 0);
    const targetCheck = result.checks.find((c) => c.checkerId === item.targetChecker);
    console.log(
      `[slop-benchmark] (${idx + 1}/${inputs.length}) готово ${item.id}: overall=${result.verdict ?? "null"} target=${fmtCell(targetCheck)} totalIssues=${totalIssues} cost=$${result.meta.cost.toFixed(4)} time=${(result.meta.durationMs / 1000).toFixed(1)}s -> ${outPath}`,
    );
    return result;
  });

  console.log("\n=== СВОДКА SLOP-BENCHMARK ===");
  console.log("id | target | groundedness | compliance | voice_tone | ai_tells | structure | overall | cost | time");
  let grandCost = 0;
  for (const r of outputs) {
    const byId = new Map(r.checks.map((c) => [c.checkerId, c]));
    grandCost += r.meta.cost;
    console.log(
      `${r.meta.id} | ${r.meta.targetChecker} | ${fmtCell(byId.get("groundedness"))} | ${fmtCell(byId.get("compliance"))} | ${fmtCell(byId.get("voice_tone"))} | ${fmtCell(byId.get("ai_tells"))} | ${fmtCell(byId.get("structure"))} | ${r.verdict ?? "null"} | $${r.meta.cost.toFixed(4)} | ${(r.meta.durationMs / 1000).toFixed(1)}s`,
    );
  }
  console.log(`Итого по ${outputs.length} постам: cost=$${grandCost.toFixed(4)}, папка=${OUT_DIR}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[slop-benchmark] fatal:", e);
    process.exit(1);
  });
