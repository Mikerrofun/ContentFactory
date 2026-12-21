// Калибровочный мульти-прогон 4 субагентов-чекеров (compliance, voice_tone, ai_tells, structure)
// на эталонных постах BEST из БД (BestPassport + Chunk) в боевом x2-ансамбле,
// но ВСЕ промпты чекеров и GUARDRAILS читаются ХАРДКОДОМ из локальных .md-файлов (БД ValidationFiles НЕ используется).
// Не запускает аналитика и синтезатор, не пишет в ValidationRun; сохраняет по 1 JSON-файлу на пост
// в data/calibration/best-runs/<chunkId>.json.
//
// Запуск:
//   npx tsx src/shared/lib/test-runs/calibrate-best-checkers-from-files.ts --ids=BEST-0001,BEST-0003,...
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prisma } from "@/db/prisma";
import { chatWithFallback, type ChatFn } from "@/shared/lib/llm";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { ModelCase } from "@/config/model-registry";
import { BODY_MARKER_RE } from "@/scripts/chunking/best/config";
import {
  AI_TELLS_MAX_TOKENS,
  AI_TELLS_STEP_TIMEOUT_MS,
  COMPLIANCE_MAX_TOKENS,
  COMPLIANCE_STEP_TIMEOUT_MS,
  STRUCTURE_MAX_TOKENS,
  STRUCTURE_STEP_TIMEOUT_MS,
  VOICE_TONE_MAX_TOKENS,
  VOICE_TONE_STEP_TIMEOUT_MS,
} from "@/features/validation/Validation/config/validation.config";
import { checkCompliance, COMPLIANCE_CHECKER_ID, complianceEntry } from "@/features/validation/Validation/steps/checkers/compliance";
import { checkVoiceTone, VOICE_TONE_CHECKER_ID, voiceToneEntry } from "@/features/validation/Validation/steps/checkers/voice-tone";
import { checkAiTells, AI_TELLS_CHECKER_ID, aiTellsEntry } from "@/features/validation/Validation/steps/checkers/ai-tells";
import { checkStructure, STRUCTURE_CHECKER_ID, structureEntry } from "@/features/validation/Validation/steps/checkers/structure";
import { computeCheckerVerdict, computeVerdict, type ValidationVerdict } from "@/features/validation/Validation/steps/checkers/verdict";
import type { CheckerEntry } from "@/features/validation/Validation/steps/checkers/types";
import type { TextPassport } from "@/features/validation/Validation/steps/analyst/types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];
const ROUND_ROBIN_ORDER: Pillar[] = ["HUMAN", "METHOD", "PROOF", "TRUST"];
const DEFAULT_LIMIT = 10;
const DEFAULT_CONCURRENCY = 2;
const OUT_DIR = resolve(process.cwd(), "data/calibration/best-runs");

// Слот B (Прогон 2) у каждого чекера — свой кейс реестра.
const ENSEMBLE_B_CASE: Partial<Record<ModelCase, ModelCase>> = {
  groundedness: "groundedness_ensemble_b",
  compliance: "compliance_ensemble_b",
  voice_tone: "voice_tone_ensemble_b",
  ai_tells: "ai_tells_ensemble_b",
  structure: "structure_ensemble_b",
};

const PROMPT_PATHS = {
  base: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md"),
  guardrails: resolve(process.cwd(), "docs/Facts:Case:Best/GUARDRAILS.md"),
  compliance: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Compliance_Prompt.md"),
  voice_tone: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Voice_Tone_Prompt.md"),
  ai_tells: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_AI_Tells_Prompt.md"),
  structure: resolve(process.cwd(), "docs/Info_ForGeneration/Validation_Structure_Prompt.md"),
} as const;

interface PromptAsset {
  text: string;
  version: string;
}

interface DiskPrompts {
  base: PromptAsset;
  guardrails: PromptAsset;
  compliance: PromptAsset;
  voice_tone: PromptAsset;
  ai_tells: PromptAsset;
  structure: PromptAsset;
}

function loadDiskPrompts(): DiskPrompts {
  const load = (key: keyof typeof PROMPT_PATHS): PromptAsset => {
    const filePath = PROMPT_PATHS[key];
    const text = readFileSync(filePath, "utf8");
    return { text, version: `file:${key}` };
  };
  return {
    base: load("base"),
    guardrails: load("guardrails"),
    compliance: load("compliance"),
    voice_tone: load("voice_tone"),
    ai_tells: load("ai_tells"),
    structure: load("structure"),
  };
}

interface CliOptions {
  limit: number;
  ids: string[] | null;
  concurrency: number;
}

interface BestTarget {
  chunkId: string;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  inputHash: string;
  text: string;
  passport: TextPassport;
  passportModel: string | null;
  passportPromptVersion: string | null;
}

interface CheckerEntryWithVerdict extends CheckerEntry {
  verdict: ValidationVerdict | null;
}

interface CalibrationPostResult {
  meta: {
    chunkId: string;
    pillar: Pillar;
    topic: string | null;
    format: string | null;
    inputHash: string;
    passportModel: string | null;
    passportPromptVersion: string | null;
    runAt: string;
    durationMs: number;
    totalCost: number;
    ensembleEnabled: boolean;
    promptSource: "disk-files";
  };
  text: string;
  verdict: ValidationVerdict | null;
  checks: CheckerEntryWithVerdict[];
}

function parseArgs(argv: string[]): CliOptions {
  const idsArg = argv.find((a) => a.startsWith("--ids="));
  const limitArg = argv.find((a) => a.startsWith("--limit="));
  const concArg = argv.find((a) => a.startsWith("--concurrency="));

  const ids = idsArg
    ? [...new Set(idsArg.slice("--ids=".length).split(",").map((s) => s.trim()).filter(Boolean))]
    : null;
  const parsedLimit = limitArg ? Number(limitArg.slice("--limit=".length)) : DEFAULT_LIMIT;
  const parsedConc = concArg ? Number(concArg.slice("--concurrency=".length)) : DEFAULT_CONCURRENCY;

  return {
    ids: ids && ids.length > 0 ? ids : null,
    limit: Number.isInteger(parsedLimit) && parsedLimit > 0 ? parsedLimit : DEFAULT_LIMIT,
    concurrency: Number.isInteger(parsedConc) && parsedConc > 0 ? parsedConc : DEFAULT_CONCURRENCY,
  };
}

function bestBody(chunkText: string): string {
  const lines = chunkText.split("\n");
  const idx = lines.findIndex((l) => BODY_MARKER_RE.test(l.trim()));
  if (idx === -1) return chunkText.trim();
  return lines.slice(idx + 1).join("\n").trim();
}

function pickPillar(raw: unknown): Pillar {
  if (Array.isArray(raw)) {
    const hit = raw.find((v): v is Pillar => typeof v === "string" && PILLARS.includes(v as Pillar));
    if (hit) return hit;
  }
  if (typeof raw === "string" && PILLARS.includes(raw as Pillar)) return raw as Pillar;
  return "PROOF";
}

function extractLatestPassport(rawPassports: unknown): { passport: TextPassport; promptVersion: string | null } | null {
  if (!Array.isArray(rawPassports) || rawPassports.length === 0) return null;
  for (let i = rawPassports.length - 1; i >= 0; i -= 1) {
    const item = rawPassports[i] as Record<string, unknown> | null;
    if (item && typeof item === "object" && item.passport && typeof item.passport === "object") {
      const pv = typeof item.promptVersion === "string" ? item.promptVersion : null;
      return { passport: item.passport as TextPassport, promptVersion: pv };
    }
  }
  return null;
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

function selectBalanced(candidates: BestTarget[], limit: number): BestTarget[] {
  if (candidates.length <= limit) return candidates;
  const buckets = new Map<Pillar, BestTarget[]>();
  for (const p of ROUND_ROBIN_ORDER) buckets.set(p, []);
  for (const c of candidates) {
    buckets.get(c.pillar)?.push(c);
  }
  for (const list of buckets.values()) {
    list.sort((a, b) => {
      const aLong = a.text.length >= 500 ? 0 : 1;
      const bLong = b.text.length >= 500 ? 0 : 1;
      if (aLong !== bLong) return aLong - bLong;
      return a.chunkId.localeCompare(b.chunkId);
    });
  }

  const picked: BestTarget[] = [];
  let progressed = true;
  while (picked.length < limit && progressed) {
    progressed = false;
    for (const p of ROUND_ROBIN_ORDER) {
      if (picked.length >= limit) break;
      const list = buckets.get(p);
      if (list && list.length > 0) {
        picked.push(list.shift()!);
        progressed = true;
      }
    }
  }
  return picked.sort((a, b) => a.chunkId.localeCompare(b.chunkId));
}

async function loadTargets(opts: CliOptions): Promise<BestTarget[]> {
  const rows = await prisma.bestPassport.findMany({
    where: opts.ids ? { chunkId: { in: opts.ids } } : undefined,
    orderBy: { chunkId: "asc" },
    include: {
      chunk: {
        select: { id: true, pillar: true, topic: true, format: true, text: true },
      },
    },
  });

  const valid: BestTarget[] = [];
  for (const row of rows) {
    const latest = extractLatestPassport(row.passports);
    if (!latest) continue;
    const text = (row.text && row.text.trim()) ? row.text.trim() : bestBody(row.chunk.text);
    if (!text) continue;
    valid.push({
      chunkId: row.chunkId,
      pillar: pickPillar(row.chunk.pillar),
      topic: row.chunk.topic ?? null,
      format: row.chunk.format ?? null,
      inputHash: row.inputHash,
      text,
      passport: latest.passport,
      passportModel: row.llmModel ?? null,
      passportPromptVersion: row.llmPromptVersion ?? latest.promptVersion,
    });
  }

  if (opts.ids) {
    const byId = new Map(valid.map((v) => [v.chunkId, v]));
    const missing = opts.ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      console.warn(`[calibrate-best-files] пропущены (нет в BestPassport или пустой паспорт): ${missing.join(", ")}`);
    }
    return opts.ids.map((id) => byId.get(id)).filter((x): x is BestTarget => Boolean(x));
  }

  return selectBalanced(valid, opts.limit);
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
    promptVersion: null,
    basePromptVersion: null,
    attempts: 0,
    droppedQuotes: 0,
    error,
  };
}

async function runPostCheckers(target: BestTarget, prompts: DiskPrompts): Promise<CalibrationPostResult> {
  const t0 = Date.now();
  const runAt = new Date().toISOString();

  const checkerInput = {
    text: target.text,
    passport: target.passport,
    pillar: target.pillar,
    topic: target.topic,
    format: target.format,
  };

  const loadBasePrompt = async () => prompts.base;

  const runOne = async (
    checkerId: string,
    modelCase: ModelCase,
    maxTokens: number,
    timeoutMs: number,
    invoke: (chatA: ChatFn, chatB: ChatFn) => Promise<CheckerEntry>,
  ): Promise<{ entry: CheckerEntry; trackedCost: number }> => {
    let trackedCost = 0;
    const makeChat = (mc: ModelCase, sig: AbortSignal): ChatFn => {
      return async (messages) => {
        const res = await chatWithFallback(messages, {
          case: mc,
          temperature: 0,
          maxTokens,
          responseFormat: { type: "json_object" },
          signal: sig,
        });
        trackedCost += res.cost ?? 0;
        return res;
      };
    };

    try {
      const entry = await withStepDeadline(checkerId, timeoutMs, async (sig) => {
        const chatA = makeChat(modelCase, sig);
        const chatB = makeChat(ENSEMBLE_B_CASE[modelCase] ?? modelCase, sig);
        return invoke(chatA, chatB);
      });
      return { entry, trackedCost };
    } catch (e) {
      const message = (e as Error).message;
      console.error(`[calibrate-best-files] ${target.chunkId}/${checkerId} FAIL: ${message}`);
      return { entry: errorCheckerEntry(checkerId, message, trackedCost), trackedCost };
    }
  };

  const results = await Promise.all([
    runOne(COMPLIANCE_CHECKER_ID, "compliance", COMPLIANCE_MAX_TOKENS, COMPLIANCE_STEP_TIMEOUT_MS, async (chatA, chatB) => {
      const res = await checkCompliance(
        checkerInput,
        chatA,
        {
          chatB,
          loadBasePrompt,
          loadCheckerPrompt: async () => prompts.compliance,
          loadGuardrails: async () => prompts.guardrails,
        },
        1,
      );
      return complianceEntry(1, res);
    }),
    runOne(VOICE_TONE_CHECKER_ID, "voice_tone", VOICE_TONE_MAX_TOKENS, VOICE_TONE_STEP_TIMEOUT_MS, async (chatA, chatB) => {
      const res = await checkVoiceTone(
        checkerInput,
        chatA,
        {
          chatB,
          loadBasePrompt,
          loadCheckerPrompt: async () => prompts.voice_tone,
        },
        1,
      );
      return voiceToneEntry(1, res);
    }),
    runOne(AI_TELLS_CHECKER_ID, "ai_tells", AI_TELLS_MAX_TOKENS, AI_TELLS_STEP_TIMEOUT_MS, async (chatA, chatB) => {
      const res = await checkAiTells(
        checkerInput,
        chatA,
        {
          chatB,
          loadBasePrompt,
          loadCheckerPrompt: async () => prompts.ai_tells,
        },
        1,
      );
      return aiTellsEntry(1, res);
    }),
    runOne(STRUCTURE_CHECKER_ID, "structure", STRUCTURE_MAX_TOKENS, STRUCTURE_STEP_TIMEOUT_MS, async (chatA, chatB) => {
      const res = await checkStructure(
        checkerInput,
        chatA,
        {
          chatB,
          loadBasePrompt,
          loadCheckerPrompt: async () => prompts.structure,
        },
        1,
      );
      return structureEntry(1, res);
    }),
  ]);

  const rawChecks = results.map((r) => r.entry);
  const checks: CheckerEntryWithVerdict[] = rawChecks.map((entry) => ({
    ...entry,
    verdict: computeCheckerVerdict(entry),
  }));
  const verdict = computeVerdict(rawChecks);
  const totalCost = results.reduce((sum, r) => sum + Math.max(r.trackedCost, r.entry.cost), 0);
  const durationMs = Date.now() - t0;

  return {
    meta: {
      chunkId: target.chunkId,
      pillar: target.pillar,
      topic: target.topic,
      format: target.format,
      inputHash: target.inputHash,
      passportModel: target.passportModel,
      passportPromptVersion: target.passportPromptVersion,
      runAt,
      durationMs,
      totalCost,
      ensembleEnabled: true,
      promptSource: "disk-files",
    },
    text: target.text,
    verdict,
    checks,
  };
}

async function runPool<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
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
  const prompts = loadDiskPrompts();
  console.log("[calibrate-best-files] промпты загружены хардкодом с диска (БД ValidationFiles не используется):");
  for (const [key, asset] of Object.entries(prompts) as [keyof DiskPrompts, PromptAsset][]) {
    console.log(`  - ${key}: ${asset.text.length} chars (${PROMPT_PATHS[key]})`);
  }

  const targets = await loadTargets(opts);
  if (targets.length === 0) {
    console.error("[calibrate-best-files] не найдено подходящих записей в BestPassport");
    process.exit(1);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const pillarCounts = targets.reduce<Record<string, number>>((acc, t) => {
    acc[t.pillar] = (acc[t.pillar] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    `[calibrate-best-files] старт: постов=${targets.length}, concurrency=${opts.concurrency}, пиллары=${JSON.stringify(pillarCounts)}, ids=${targets.map((t) => t.chunkId).join(",")}`,
  );

  const outputs = await runPool(targets, opts.concurrency, async (target, idx) => {
    console.log(`[calibrate-best-files] (${idx + 1}/${targets.length}) старт ${target.chunkId} [${target.pillar}] len=${target.text.length}`);
    const result = await runPostCheckers(target, prompts);
    const outPath = resolve(OUT_DIR, `${target.chunkId}.json`);
    writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
    const totalIssues = result.checks.reduce((s, c) => s + c.issues.length, 0);
    console.log(
      `[calibrate-best-files] (${idx + 1}/${targets.length}) готово ${target.chunkId}: verdict=${result.verdict ?? "null"} issues=${totalIssues} cost=$${result.meta.totalCost.toFixed(4)} time=${(result.meta.durationMs / 1000).toFixed(1)}s -> ${outPath}`,
    );
    return result;
  });

  console.log("\n=== СВОДКА КАЛИБРОВКИ BEST (DISK PROMPTS) ===");
  console.log("chunkId | pillar | compliance | voice_tone | ai_tells | structure | overall | issues | cost");
  let grandCost = 0;
  for (const r of outputs) {
    const byId = new Map(r.checks.map((c) => [c.checkerId, c]));
    const totalIssues = r.checks.reduce((s, c) => s + c.issues.length, 0);
    grandCost += r.meta.totalCost;
    console.log(
      `${r.meta.chunkId} | ${r.meta.pillar} | ${fmtCell(byId.get("compliance"))} | ${fmtCell(byId.get("voice_tone"))} | ${fmtCell(byId.get("ai_tells"))} | ${fmtCell(byId.get("structure"))} | ${r.verdict ?? "null"} | ${totalIssues} | $${r.meta.totalCost.toFixed(4)}`,
    );
  }
  console.log(`Итого по ${outputs.length} постам: cost=$${grandCost.toFixed(4)}, папка=${OUT_DIR}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[calibrate-best-files] fatal:", e);
    process.exit(1);
  });
