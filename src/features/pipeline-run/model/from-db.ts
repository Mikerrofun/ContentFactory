// Маппинг прогона из БД (GET /api/runs/[id]) в view-модель для /compare.
// Чистые функции, без fetch — сеть живёт в api/runs.ts.
import type {
  BundleData,
  ContextChunkView,
  DraftView,
  DraftsData,
  FinalData,
  JudgeData,
  Pillar,
  RunState,
  StepCosts,
  StepId,
  StepStatus,
  TitleData,
  TraceStage,
  ValidationData,
  ValidationStepId,
  ValidationSubStepView,
} from "./types";
import { STEP_ORDER, VALIDATION_STEP_ORDER } from "../config";
import { normalizeEntry } from "../api/validation";
import { normalizeRegeneration } from "../api/regeneration";
import { normalizePunctuation } from "../api/punctuation";
import { normalizeDepletion } from "../api/depletion";
import {
  flattenStepCosts,
  MERGED_COST_STEPS,
  normalizeFlatStepCosts,
  VALIDATION_COST_STEPS,
} from "@/shared/lib/costs";
import {
  normalizeStepErrors,
  type PipelineErrorStep,
  type StepErrorEntry,
  type ValidationErrorStep,
} from "@/shared/lib/step-errors";
import { emptySubSteps, mergeEntryIntoSubSteps } from "./validation-steps";

// Зеркало RunFromDbPayload из server/run-from-db.ts (фронт бэкенд не импортирует).
export interface RunFromDb {
  id: string;
  source?: string;
  modelProfile?: string | null;
  type: string;
  anchorId: string | null;
  topic: string | null;
  status: string;
  finalTitle?: string | null;
  finalBody?: string | null;
  error: string | null;
  stepErrors?: unknown;
  costs: unknown;
  promptSnapshot?: unknown;
  durationMs?: number | null;
  finishedAt?: string | null;
  createdAt: string;
  anchor: { id: string; type: string; topic: string | null } | null;
  bundle: {
    context: string;
    chunks: unknown;
    composition: unknown;
    counters: unknown;
    proxy: unknown;
    truncated: boolean;
    trace: unknown;
  } | null;
  eval: {
    coherence: number | null;
    coverage: number | null;
    legibility: number | null;
    noise: number | null;
    composite: number | null;
    reasoning: unknown;
    judgeModel: string | null;
    error: boolean;
    errorMsg: string | null;
  } | null;
  post: {
    title: string;
    body: string;
    model: string;
    fallback: boolean;
    status: string;
    promptDraft: string | null;
    prompt: string | null;
    promptFiles: Array<{ name: string; version: string }>;
    draftJudge: {
      winnerLabel: string;
      winnerAngleId?: string | null;
      winnerInstruction?: string | null;
      promptFileVersion: string;
      drafts: unknown;
      steps: Array<{
        step: number;
        leftLabel: string;
        rightLabel: string;
        thirdLabel?: string | null;
        winnerLabel: string;
        justification: string;
      }>;
    } | null;
  } | null;
  validation: {
    analysis: unknown;
    checks: unknown;
    verdict: string | null;
    summary: unknown;
    costs?: unknown;
    durationMs?: number | null;
    error?: string | null;
    stepErrors?: unknown;
  } | null;
  titleMeta?: {
    model: string | null;
    files: Array<{ name: string; version: string }>;
  } | null;
  regeneration?: {
    id: string;
    status: string;
    mode: string | null;
    usedFullBundle: boolean;
    oldText: string;
    regeneratedText: string | null;
    diff: unknown;
    inputIssues: unknown;
    fixes?: unknown;
    bestExampleIds: unknown;
    model: string | null;
    promptVersion: string | null;
  } | null;
  punctuation?: {
    id: string;
    status: string;
    diff: unknown;
    errorCount: number;
    score: number | null;
    durationMs: number | null;
    model: string | null;
    promptVersion: string | null;
  } | null;
  depletion?: {
    id: string;
    target: string;
    status: string;
    costs: unknown;
    stepErrors: unknown;
    durationMs: number | null;
    postFacts: unknown;
    statsJson: unknown;
    createdAt?: string;
    ledgerEntries: Array<{
      id: string;
      chunkId: string;
      role: string;
      status: string;
      plannedDelta: number;
      plannedBodyBonus?: number;
      plannedFactsUsed: unknown;
      plannedBundleHit: boolean;
      plannedCooldownTier: string;
      plannedCooldownDays: number | null;
      plannedCooldownUntil: string | null;
      factMatches: unknown;
    }>;
  } | null;
}

export interface CompareRun {
  state: RunState;
  anchor: RunFromDb["anchor"];
  createdAt: string;
  dbStatus: string;
  promptDraft: string | null;
  prompt: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asNumberRecord(v: unknown): Record<string, number> {
  if (!isRecord(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v)) {
    const n = asNumber(val);
    if (n !== null) out[k] = n;
  }
  return out;
}

function asStringRecord(v: unknown): Record<string, string> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = val;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeChunks(v: unknown): ContextChunkView[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (!isRecord(c) || typeof c.id !== "string") return [];
    return [{
      id: c.id,
      type: typeof c.type === "string" ? c.type : "",
      role: typeof c.role === "string" ? c.role : "",
      score: asNumber(c.score) ?? 0,
    }];
  });
}

function normalizeProxy(v: unknown): BundleData["proxy"] {
  const rec = isRecord(v) ? v : {};
  return {
    typeCoverage: asNumber(rec.typeCoverage) ?? 0,
    perType: asNumberRecord(rec.perType),
    nearDupSurvived: asNumber(rec.nearDupSurvived) ?? 0,
    paragraphDupSurvived: asNumber(rec.paragraphDupSurvived) ?? 0,
  };
}

function normalizeTrace(v: unknown): TraceStage[] | null {
  if (!Array.isArray(v)) return null;
  const stages = v.flatMap((s) => {
    if (!isRecord(s) || typeof s.stage !== "string") return [];
    const items = Array.isArray(s.items)
      ? s.items.flatMap((it) => {
          if (!isRecord(it) || typeof it.id !== "string") return [];
          return [{
            id: it.id,
            type: typeof it.type === "string" ? it.type : "",
            score: asNumber(it.score) ?? 0,
          }];
        })
      : [];
    return [{ stage: s.stage, items }];
  });
  return stages.length > 0 ? stages : null;
}

function normalizeDrafts(v: unknown): DraftView[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((d) => {
    if (!isRecord(d) || typeof d.label !== "string") return [];
    return [{
      label: d.label,
      angleId: typeof d.angleId === "string" ? d.angleId : "",
      pillars: Array.isArray(d.pillars) ? d.pillars.filter((p): p is string => typeof p === "string") : [],
      text: typeof d.text === "string" ? d.text : "",
      temperature: asNumber(d.temperature) ?? 0,
      instruction: typeof d.instruction === "string" ? d.instruction : "",
      model: typeof d.model === "string" ? d.model : "",
      fallback: d.fallback === true,
    }];
  });
}

// Легенда (пиллар → углы) в БД не хранится — восстанавливаем из драфтов.
function deriveLegend(drafts: DraftView[]): Record<string, string[]> {
  const legend: Record<string, string[]> = {};
  for (const d of drafts) {
    for (const p of d.pillars) {
      const list = legend[p] ?? (legend[p] = []);
      if (d.angleId && !list.includes(d.angleId)) list.push(d.angleId);
    }
  }
  return legend;
}

function normalizeCosts(v: unknown): StepCosts {
  return normalizeFlatStepCosts(v, MERGED_COST_STEPS);
}

function lastAnalysisEntry(analysis: unknown): unknown {
  if (!Array.isArray(analysis) || analysis.length === 0) return null;
  return analysis[analysis.length - 1] ?? null;
}

// ValidationRun.stepErrors → подэтапы: упавший подэтап без результата становится
// error с текстом причины; успешные (done) подэтапы не трогаем — их ошибки были ретраями.
function applyValidationErrors(
  subSteps: Record<ValidationStepId, ValidationSubStepView>,
  raw: unknown,
): Record<ValidationStepId, ValidationSubStepView> {
  const errors = normalizeStepErrors<ValidationErrorStep>(raw);
  if (errors.length === 0) return subSteps;
  const next = { ...subSteps };
  for (const err of errors) {
    const stepId = err.step as ValidationStepId;
    const prev = next[stepId];
    if (!prev || prev.status === "done") continue;
    next[stepId] = {
      ...prev,
      status: "error",
      error: prev.error ?? err.message,
      model: prev.model ?? err.model ?? null,
    };
  }
  return next;
}

const POST_CLEANED_STATUSES = new Set(["cleaned", "drafted", "judged", "titled", "done"]);

function isCleanedDone(post: RunFromDb["post"]): boolean {
  if (!post) return false;
  return Boolean(post.prompt) || POST_CLEANED_STATUSES.has(post.status);
}

function normalizeValidation(raw: RunFromDb["validation"]): ValidationData | null {
  if (!raw) return null;
  const entry = normalizeEntry(lastAnalysisEntry(raw.analysis), raw.checks, raw.verdict, raw.summary, raw.costs);
  const error = typeof raw.error === "string" && raw.error.trim() ? raw.error.trim() : null;
  const stepErrors = normalizeStepErrors<ValidationErrorStep>(raw.stepErrors);
  // Валидация могла упасть до записи analysis/checks — строка в БД всё равно есть,
  // и причину (error или stepErrors) нужно показать в блоке.
  if (!entry && stepErrors.length === 0 && !error) return null;
  const base = entry ? mergeEntryIntoSubSteps(emptySubSteps(), entry) : emptySubSteps();
  const subSteps = applyValidationErrors(base, raw.stepErrors);
  // Цена подэтапа есть в ValidationRun.costs даже у упавшей валидации без analysis.
  const stepCosts = flattenStepCosts(raw.costs, VALIDATION_COST_STEPS);
  for (const stepId of VALIDATION_STEP_ORDER) {
    const sub = subSteps[stepId];
    if (sub.cost === null && stepCosts[stepId] !== undefined) {
      subSteps[stepId] = { ...sub, cost: stepCosts[stepId] };
    }
  }
  const hasStepError = Object.values(subSteps).some((s) => s.status === "error");
  return {
    model: entry?.model ?? null,
    cost: entry?.cost ?? null,
    hasPassport: !!entry?.passport,
    error,
    passport: entry?.passport ?? null,
    checks: entry?.checks ?? [],
    summary: entry?.summary ?? null,
    verdict: entry?.verdict ?? null,
    promptVersion: entry?.promptVersion ?? null,
    round: entry?.round ?? null,
    fetchState: "loaded",
    fetchError: null,
    subSteps,
    // Строка валидации без единого результата и с ошибкой — это упавший шаг.
    failed: Boolean(error) || (!entry && hasStepError),
  };
}

// PipelineRun.stepErrors → статусы шагов: фатальная ошибка шага, у которого в БД
// ничего не сохранилось, должна выглядеть ошибкой, а не «ожиданием».
function applyPipelineStepErrors(
  stepStatus: Record<StepId, StepStatus>,
  raw: unknown,
): StepErrorEntry[] {
  const errors = normalizeStepErrors<PipelineErrorStep>(raw);
  const known = new Set<string>(STEP_ORDER);
  for (const err of errors) {
    if (!err.fatal || !known.has(err.step)) continue;
    const stepId = err.step as StepId;
    if (stepStatus[stepId] === "pending") stepStatus[stepId] = "error";
  }
  return errors;
}

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

function normalizePillar(type: string): Pillar {
  const upper = type.toUpperCase() as Pillar;
  return PILLARS.includes(upper) ? upper : "PROOF";
}

export function runFromDbToCompare(raw: RunFromDb): CompareRun {
  const steps: RunState["steps"] = {};
  const stepStatus = {} as Record<StepId, StepStatus>;
  const failed = raw.status === "failed";
  const mark = (stepId: StepId, present: boolean) => {
    stepStatus[stepId] = present ? "done" : failed ? "error" : "pending";
  };

  if (raw.bundle) {
    steps.bundle = {
      context: raw.bundle.context,
      chunks: normalizeChunks(raw.bundle.chunks),
      composition: asNumberRecord(raw.bundle.composition),
      counters: asNumberRecord(raw.bundle.counters),
      proxy: normalizeProxy(raw.bundle.proxy),
      truncated: raw.bundle.truncated,
      trace: normalizeTrace(raw.bundle.trace),
    };
  }
  mark("bundle", !!steps.bundle);

  if (raw.eval) {
    steps.eval = {
      coherence: raw.eval.coherence,
      coverage: raw.eval.coverage,
      legibility: raw.eval.legibility,
      noise: raw.eval.noise,
      composite: raw.eval.composite,
      reasoning: asStringRecord(raw.eval.reasoning),
      judgeModel: raw.eval.judgeModel,
      error: raw.eval.error ? (raw.eval.errorMsg ?? "eval judge упал") : null,
    };
  }
  mark("eval", !!steps.eval);

  if (raw.post) {
    steps.assembled = { promptFiles: raw.post.promptFiles };
  }
  mark("assembled", !!steps.assembled);

  // Cleaned: diff-блоки в БД не хранятся — шаг рендерится отдельным блоком (promptDraft vs prompt).
  // Готовым считаем только после G2 (есть prompt или post.status >= cleaned), а не по promptDraft от G1.
  mark("cleaned", isCleanedDone(raw.post));

  if (raw.post?.draftJudge) {
    const drafts = normalizeDrafts(raw.post.draftJudge.drafts);
    steps.drafts = { legend: deriveLegend(drafts), drafts } satisfies DraftsData;
    const sortedJudgeSteps = [...raw.post.draftJudge.steps]
      .map((s) => ({ ...s, thirdLabel: s.thirdLabel ?? null }))
      .sort((a, b) => a.step - b.step);
    steps.judge = {
      winnerLabel: raw.post.draftJudge.winnerLabel,
      winnerAngleId: raw.post.draftJudge.winnerAngleId ?? null,
      winnerInstruction: raw.post.draftJudge.winnerInstruction ?? null,
      promptFileVersion: raw.post.draftJudge.promptFileVersion,
      steps: sortedJudgeSteps,
    } satisfies JudgeData;
  }
  mark("drafts", !!steps.drafts);
  mark("judge", !!steps.judge);

  const validation = normalizeValidation(raw.validation);
  if (validation) steps.validation = validation;
  stepStatus.validation = validation
    ? validation.error || validation.failed
      ? "error"
      : "done"
    : failed
      ? "error"
      : "pending";

  const regeneration = raw.regeneration ? normalizeRegeneration(raw.regeneration) : null;
  if (regeneration) steps.regeneration = regeneration;
  stepStatus.regeneration = regeneration
    ? regeneration.status === "failed"
      ? "error"
      : "done"
    : "pending";

  const punctuation = raw.punctuation ? normalizePunctuation(raw.punctuation) : null;
  if (punctuation) steps.punctuation = punctuation;
  stepStatus.punctuation = punctuation
    ? punctuation.status === "failed"
      ? "error"
      : "done"
    : "pending";

  // Заголовок и финал читаются строго из неизменяемых PipelineRun.finalTitle / PipelineRun.finalBody.
  const resolvedTitle = raw.finalTitle?.trim() || "";
  const hasTitle = Boolean(resolvedTitle);
  if (hasTitle) {
    steps.title = {
      title: resolvedTitle,
      model: raw.titleMeta?.model ?? "",
      files: raw.titleMeta?.files ?? [],
    } satisfies TitleData;
  }
  mark("title", !!steps.title);

  const finalBody = raw.finalBody?.trim() || "";
  if (hasTitle && !failed && finalBody) {
    steps.final = {
      title: resolvedTitle,
      body: finalBody,
      model: raw.post?.model ?? "",
      fallback: raw.post?.fallback ?? false,
      status: "done",
    } satisfies FinalData;
  }
  mark("final", !!steps.final);

  const depletion = raw.depletion ? normalizeDepletion(raw.depletion) : null;
  if (depletion) steps.depletion = depletion;
  stepStatus.depletion = depletion
    ? depletion.status === "failed"
      ? "error"
      : "done"
    : "pending";

  // На случай рассинхрона STEP_ORDER и mark(): все шаги должны иметь статус.
  for (const stepId of STEP_ORDER) {
    if (!stepStatus[stepId]) stepStatus[stepId] = "pending";
  }
  applyPipelineStepErrors(stepStatus, raw.stepErrors);

  return {
    state: {
      runId: raw.id,
      mode: "exact", // в БД режим не хранится; в /compare не показывается
      pillar: normalizePillar(raw.type),
      anchorId: raw.anchorId,
      status: raw.status === "generated" ? "done" : failed ? "error" : "running",
      error: raw.error,
      costs: normalizeCosts(raw.costs),
      steps,
      stepStatus,
    },
    anchor: raw.anchor,
    createdAt: raw.createdAt,
    dbStatus: raw.status,
    promptDraft: raw.post?.promptDraft ?? null,
    prompt: raw.post?.prompt ?? null,
  };
}

// Прогон из БД для дашборда (кнопка «Загрузить из БД»): те же шаги, что у /compare,
// но отсутствующие шаги остаются pending, а не краснеют у упавшего прогона — показываем
// ровно то, что реально сохранилось в БД. Готовые и упавшие прогоны грузятся одинаково.
export function runFromDbToLoaded(raw: RunFromDb): RunState {
  const steps: RunState["steps"] = {};
  const stepStatus = {} as Record<StepId, StepStatus>;
  const mark = (stepId: StepId, present: boolean) => {
    stepStatus[stepId] = present ? "done" : "pending";
  };

  if (raw.bundle) {
    steps.bundle = {
      context: raw.bundle.context,
      chunks: normalizeChunks(raw.bundle.chunks),
      composition: asNumberRecord(raw.bundle.composition),
      counters: asNumberRecord(raw.bundle.counters),
      proxy: normalizeProxy(raw.bundle.proxy),
      truncated: raw.bundle.truncated,
      trace: normalizeTrace(raw.bundle.trace),
    };
  }
  mark("bundle", !!steps.bundle);

  if (raw.eval) {
    steps.eval = {
      coherence: raw.eval.coherence,
      coverage: raw.eval.coverage,
      legibility: raw.eval.legibility,
      noise: raw.eval.noise,
      composite: raw.eval.composite,
      reasoning: asStringRecord(raw.eval.reasoning),
      judgeModel: raw.eval.judgeModel,
      error: raw.eval.error ? (raw.eval.errorMsg ?? "eval judge упал") : null,
    };
  }
  mark("eval", !!steps.eval);

  if (raw.post) {
    steps.assembled = { promptFiles: raw.post.promptFiles };
  }
  mark("assembled", !!steps.assembled);

  // Cleaned: дифф-блоки cleaner в БД не хранятся — тело рисует CleanedFromDbBlock
  // из run.loadedFromDb.promptDraft/prompt, статус шага — только после завершения G2.
  mark("cleaned", isCleanedDone(raw.post));

  if (raw.post?.draftJudge) {
    const drafts = normalizeDrafts(raw.post.draftJudge.drafts);
    steps.drafts = { legend: deriveLegend(drafts), drafts } satisfies DraftsData;
    const sortedJudgeSteps = [...raw.post.draftJudge.steps]
      .map((s) => ({ ...s, thirdLabel: s.thirdLabel ?? null }))
      .sort((a, b) => a.step - b.step);
    steps.judge = {
      winnerLabel: raw.post.draftJudge.winnerLabel,
      winnerAngleId: raw.post.draftJudge.winnerAngleId ?? null,
      winnerInstruction: raw.post.draftJudge.winnerInstruction ?? null,
      promptFileVersion: raw.post.draftJudge.promptFileVersion,
      steps: sortedJudgeSteps,
    } satisfies JudgeData;
  }
  mark("drafts", !!steps.drafts);
  mark("judge", !!steps.judge);

  const isRunning = raw.status !== "generated" && raw.status !== "failed";
  const validation = normalizeValidation(raw.validation);
  if (validation) steps.validation = validation;
  if (validation) {
    stepStatus.validation = validation.error || validation.failed
      ? "error"
      : validation.verdict !== null || !isRunning
        ? "done"
        : "active";
  } else {
    stepStatus.validation = "pending";
  }

  const regeneration = raw.regeneration ? normalizeRegeneration(raw.regeneration) : null;
  if (regeneration) steps.regeneration = regeneration;
  stepStatus.regeneration = regeneration
    ? regeneration.status === "failed"
      ? "error"
      : "done"
    : "pending";

  const punctuation = raw.punctuation ? normalizePunctuation(raw.punctuation) : null;
  if (punctuation) steps.punctuation = punctuation;
  stepStatus.punctuation = punctuation
    ? punctuation.status === "failed"
      ? "error"
      : "done"
    : "pending";

  const resolvedTitle = raw.finalTitle?.trim() || "";
  const hasTitle = Boolean(resolvedTitle);
  if (hasTitle) {
    steps.title = {
      title: resolvedTitle,
      model: raw.titleMeta?.model ?? "",
      files: raw.titleMeta?.files ?? [],
    } satisfies TitleData;
  }
  mark("title", !!steps.title);

  const finalBody = raw.finalBody?.trim() || "";
  if (hasTitle && finalBody) {
    steps.final = {
      title: resolvedTitle,
      body: finalBody,
      model: raw.post?.model ?? "",
      fallback: raw.post?.fallback ?? false,
      status: "done",
    } satisfies FinalData;
  }
  mark("final", !!steps.final);

  const depletion = raw.depletion ? normalizeDepletion(raw.depletion) : null;
  if (depletion) steps.depletion = depletion;
  stepStatus.depletion = depletion
    ? depletion.status === "failed"
      ? "error"
      : "done"
    : "pending";

  for (const stepId of STEP_ORDER) {
    if (!stepStatus[stepId]) stepStatus[stepId] = "pending";
  }
  const pipelineErrors = applyPipelineStepErrors(stepStatus, raw.stepErrors);

  // Для ещё выполняющегося прогона (синхронизация после F5) подсвечиваем текущий шаг как active,
  // чтобы было видно, на каком этапе пайплайн сейчас, а все готовые шаги оставались кликабельны.
  if (isRunning && !STEP_ORDER.some((s) => stepStatus[s] === "active")) {
    let lastDoneIdx = -1;
    for (let i = 0; i < STEP_ORDER.length; i += 1) {
      if (stepStatus[STEP_ORDER[i]] === "done") lastDoneIdx = i;
    }
    for (let i = lastDoneIdx + 1; i < STEP_ORDER.length; i += 1) {
      if (stepStatus[STEP_ORDER[i]] === "pending") {
        stepStatus[STEP_ORDER[i]] = "active";
        break;
      }
    }
  }

  return {
    runId: raw.id,
    mode: "exact", // в БД режим не хранится; для загруженной карточки не показывается
    pillar: normalizePillar(raw.type),
    anchorId: raw.anchorId,
    status: raw.status === "generated" ? "done" : raw.status === "failed" ? "error" : "running",
    error: raw.error,
    costs: normalizeCosts(raw.costs),
    steps,
    stepStatus,
    loadedFromDb: {
      createdAt: raw.createdAt,
      dbStatus: raw.status,
      promptDraft: raw.post?.promptDraft ?? null,
      prompt: raw.post?.prompt ?? null,
      source: raw.source ?? null,
      modelProfile: raw.modelProfile ?? null,
      durationMs: raw.durationMs ?? null,
      finishedAt: raw.finishedAt ?? null,
      stepErrors: pipelineErrors,
    },
  };
}
