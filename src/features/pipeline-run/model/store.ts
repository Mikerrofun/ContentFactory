// Стор прогонов (useSyncExternalStore, localStorage). Цены в событиях нет — только costs из GET.
import { MERGED_COST_STEPS, normalizeFlatStepCosts } from "@/shared/lib/costs";
import { normalizeStepErrors } from "@/shared/lib/step-errors";
import { STEP_ORDER, STORAGE_KEY, VALIDATION_STEP_ORDER } from "../config";
import {
  emptySubStep,
  emptySubSteps,
  emptyValidationData,
  mergeEntryIntoSubSteps,
  normalizeSubSteps,
} from "./validation-steps";
import type {
  DepletionData,
  ExpandedState,
  PunctuationData,
  RegenerationData,
  RunState,
  SSEEvent,
  StepCosts,
  StepId,
  StepStatus,
  StoreSnapshot,
  ValidationData,
  ValidationEntryView,
  ValidationStepStatus,
  ValidationSubStepView,
} from "./types";

const emptyStatuses = (): Record<StepId, StepStatus> => ({
  bundle: "pending",
  eval: "pending",
  assembled: "pending",
  cleaned: "pending",
  drafts: "pending",
  judge: "pending",
  validation: "pending",
  regeneration: "pending",
  validation_after: "pending",
  punctuation: "pending",
  title: "pending",
  final: "pending",
  depletion: "pending",
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const STEP_STATUSES: StepStatus[] = ["pending", "active", "done", "error"];

// Плоская карта цен (StepCosts), сведённая через GET /api/pipeline/run или /api/runs/[id].
function normalizeCosts(raw: unknown): StepCosts {
  return normalizeFlatStepCosts(raw, MERGED_COST_STEPS);
}

function normalizeRun(id: string, raw: unknown): RunState | null {
  if (!isRecord(raw)) return null;
  const stepStatus = emptyStatuses();
  if (isRecord(raw.stepStatus)) {
    for (const step of STEP_ORDER) {
      const s = raw.stepStatus[step];
      if (typeof s === "string" && STEP_STATUSES.includes(s as StepStatus)) {
        stepStatus[step] = s as StepStatus;
      }
    }
  }
  const rawSteps = isRecord(raw.steps) ? raw.steps : {};
  const steps = rawSteps as RunState["steps"];
  const rawValidation = isRecord(rawSteps.validation) ? rawSteps.validation : null;
  const normalizedSteps = rawValidation
    ? {
        ...steps,
        validation: {
          ...rawValidation,
          cost: typeof rawValidation.cost === "number" && Number.isFinite(rawValidation.cost)
            ? rawValidation.cost
            : null,
          checks: Array.isArray(rawValidation.checks) ? rawValidation.checks : [],
          verdict: ["pass", "warn", "fail"].includes(String(rawValidation.verdict))
            ? rawValidation.verdict
            : null,
          subSteps: normalizeSubSteps(rawValidation.subSteps),
        } as ValidationData,
      }
    : steps;
  const loadedFromDb = isRecord(raw.loadedFromDb)
    ? ({
        ...raw.loadedFromDb,
        source: typeof raw.loadedFromDb.source === "string" ? raw.loadedFromDb.source : null,
        modelProfile:
          typeof raw.loadedFromDb.modelProfile === "string" ? raw.loadedFromDb.modelProfile : null,
        durationMs:
          typeof raw.loadedFromDb.durationMs === "number" &&
          Number.isFinite(raw.loadedFromDb.durationMs)
            ? raw.loadedFromDb.durationMs
            : null,
        finishedAt:
          typeof raw.loadedFromDb.finishedAt === "string" ? raw.loadedFromDb.finishedAt : null,
        stepErrors: normalizeStepErrors(raw.loadedFromDb.stepErrors),
      } as RunState["loadedFromDb"])
    : undefined;
  return {
    ...(raw as unknown as RunState),
    runId: typeof raw.runId === "string" && raw.runId ? raw.runId : id,
    costs: normalizeCosts(raw.costs),
    steps: normalizedSteps,
    stepStatus,
    ...(loadedFromDb ? { loadedFromDb } : { loadedFromDb: undefined }),
  };
}

function loadInitial(): StoreSnapshot {
  if (typeof window === "undefined") return { runs: {}, expanded: {} };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { runs: {}, expanded: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.runs)) return { runs: {}, expanded: {} };
    const runs: Record<string, RunState> = {};
    for (const [id, rawRun] of Object.entries(parsed.runs)) {
      const run = normalizeRun(id, rawRun);
      if (run) runs[id] = run;
    }
    return { runs, expanded: isRecord(parsed.expanded) ? (parsed.expanded as ExpandedState) : {} };
  } catch {
    return { runs: {}, expanded: {} };
  }
}

// Пустой стор на старте: SSR и первый рендер совпадают; localStorage — в hydrateFromStorage.
let state: StoreSnapshot = { runs: {}, expanded: {} };
const listeners = new Set<() => void>();

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Квота: загруженные из БД прогоны могут не влезть целиком — сохраняем хотя бы живые
    // карточки, чтобы перезагрузка их не теряла (загруженные всегда можно подтянуть из БД снова).
    try {
      const liveRuns = Object.fromEntries(
        Object.entries(state.runs).filter(([, run]) => !run.loadedFromDb),
      );
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, runs: liveRuns }));
    } catch {
      /* localStorage недоступен — живём в памяти */
    }
  }
}

function commit(next: StoreSnapshot): void {
  state = next;
  persist();
  listeners.forEach((l) => l());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): StoreSnapshot {
  return state;
}


export function hydrateFromStorage(): void {
  const loaded = loadInitial();
  if (Object.keys(loaded.runs).length === 0 && Object.keys(loaded.expanded).length === 0) return;
  commit({ runs: loaded.runs, expanded: loaded.expanded });
}


export function markRunningAsError(message: string, onlyRunIds?: string[]): void {
  const scope = onlyRunIds ? new Set(onlyRunIds) : null;
  if (scope && scope.size === 0) return;
  let changed = false;
  const runs: Record<string, RunState> = {};
  for (const [id, run] of Object.entries(state.runs)) {
    if (run.status !== "running" || (scope && !scope.has(id))) {
      runs[id] = run;
      continue;
    }
    changed = true;
    const stepStatus = { ...run.stepStatus };
    const active = STEP_ORDER.find((s) => stepStatus[s] === "active");
    if (active) stepStatus[active] = "error";
    runs[id] = { ...run, status: "error", error: message, stepStatus };
  }
  if (changed) commit({ ...state, runs });
}


function advance(statuses: Record<StepId, StepStatus>, doneStep: StepId): Record<StepId, StepStatus> {
  const next = { ...statuses, [doneStep]: "done" as StepStatus };
  const idx = STEP_ORDER.indexOf(doneStep);
  for (let i = idx + 1; i < STEP_ORDER.length; i += 1) {
    // Опциональный dev-чек validation_after активируется только своим SSE-событием (при включённом тумблере).
    if (STEP_ORDER[i] === "validation_after") continue;
    if (next[STEP_ORDER[i]] === "pending") {
      next[STEP_ORDER[i]] = "active";
      break;
    }
  }
  return next;
}

function newRun(evt: Extract<SSEEvent, { type: "run_start" }>): RunState {
  const statuses = emptyStatuses();
  statuses.bundle = "active";
  return {
    runId: evt.runId,
    mode: evt.mode,
    pillar: evt.pillar,
    anchorId: evt.anchorId,
    status: "running",
    error: null,
    costs: {},
    steps: {},
    stepStatus: statuses,
  };
}

function applyEvent(run: RunState, evt: SSEEvent): RunState {
  switch (evt.type) {
    case "run_start":
      return newRun(evt);
    case "bundle":
      return { ...run, steps: { ...run.steps, bundle: evt }, stepStatus: advance(run.stepStatus, "bundle") };
    case "eval":
      return { ...run, steps: { ...run.steps, eval: evt }, stepStatus: advance(run.stepStatus, "eval") };
    case "assembled":
      return { ...run, steps: { ...run.steps, assembled: evt }, stepStatus: advance(run.stepStatus, "assembled") };
    case "cleaned":
      return { ...run, steps: { ...run.steps, cleaned: evt }, stepStatus: advance(run.stepStatus, "cleaned") };
    case "drafts":
      return { ...run, steps: { ...run.steps, drafts: evt }, stepStatus: advance(run.stepStatus, "drafts") };
    case "judge":
      return { ...run, steps: { ...run.steps, judge: evt }, stepStatus: advance(run.stepStatus, "judge") };
    case "validation_step": {
      // Сигнал «подэтап изменился»: статус ставим сразу, а данные (модель/цена/паспорт/чек)
      // приходят из ValidationRun (analysis/checks) — SSE-клиент перечитывает их GET'ом.
      const current = run.steps.validation ?? emptyValidationData();
      const prev = current.subSteps[evt.step] ?? emptySubStep(evt.step);
      const status: ValidationStepStatus =
        evt.status === "started" ? "active" : evt.status === "done" ? "done" : "error";
      const nextSub: ValidationSubStepView = {
        ...prev,
        status,
        error: evt.error ?? (status === "error" ? prev.error : null),
      };
      const data: ValidationData = {
        ...current,
        subSteps: { ...current.subSteps, [evt.step]: nextSub },
      };
      return { ...run, steps: { ...run.steps, validation: data } };
    }
    case "validated": {
      // Вариант А строгости: ошибка валидации роняет прогон (stepStatus.validation = "error"),
      // regeneration и punctuation не запускаются.
      const current = run.steps.validation ?? emptyValidationData();
      const subSteps = { ...current.subSteps };
      for (const step of VALIDATION_STEP_ORDER) {
        const sub = subSteps[step];
        if (sub.status !== "active") continue;
        subSteps[step] = evt.error
          ? { ...sub, status: "error", error: sub.error ?? evt.error }
          : { ...sub, status: "done" };
      }
      const data: ValidationData = {
        ...current,
        model: evt.model ?? current.model,
        hasPassport: evt.hasPassport,
        error: evt.error,
        fetchState: evt.hasPassport ? (current.passport ? "loaded" : "loading") : "idle",
        fetchError: null,
        subSteps,
      };
      const nextStatuses = evt.error
        ? { ...run.stepStatus, validation: "error" as StepStatus }
        : advance(run.stepStatus, "validation");
      return { ...run, steps: { ...run.steps, validation: data }, stepStatus: nextStatuses };
    }
    case "regenerated": {
      const prev = run.steps.regeneration;
      const data: RegenerationData = {
        status: evt.status,
        mode: evt.mode ?? prev?.mode ?? null,
        usedFullBundle: prev?.usedFullBundle ?? false,
        oldText: prev?.oldText ?? null,
        regeneratedText: prev?.regeneratedText ?? null,
        diff: prev?.diff ?? null,
        fixes: prev?.fixes ?? null,
        bestExampleIds: prev?.bestExampleIds ?? [],
        model: evt.model ?? prev?.model ?? null,
        promptVersion: prev?.promptVersion ?? null,
        hasText: evt.hasText,
        error: evt.error,
        fetchState: "loading",
        fetchError: null,
      };
      const nextStatuses = advance(run.stepStatus, "regeneration");
      if (evt.status === "failed") nextStatuses.regeneration = "error";
      return {
        ...run,
        steps: { ...run.steps, regeneration: data },
        stepStatus: nextStatuses,
      };
    }
    case "validation_after": {
      const prev = run.steps.validation_after ?? emptyValidationData();
      const data: ValidationData = {
        ...prev,
        model: evt.model ?? prev.model,
        hasPassport: Boolean(evt.passport),
        error: evt.error,
        fetchState: evt.status === "started" ? "idle" : "loaded",
        fetchError: null,
      };
      if (evt.status === "started") {
        return {
          ...run,
          steps: { ...run.steps, validation_after: data },
          stepStatus: { ...run.stepStatus, validation_after: "active" },
        };
      }
      const nextStatuses = evt.status === "error"
        ? { ...run.stepStatus, validation_after: "error" as StepStatus }
        : advance(run.stepStatus, "validation_after");
      return {
        ...run,
        steps: { ...run.steps, validation_after: data },
        stepStatus: nextStatuses,
      };
    }
    case "punctuated": {
      const data: PunctuationData = {
        status: evt.status,
        score: evt.score,
        errorCount: evt.errorCount,
        durationMs: evt.durationMs,
        model: evt.model,
        promptVersion: evt.promptVersion,
        diff: evt.diff,
        error: evt.error,
        fetchState: "loading",
        fetchError: null,
      };
      const base = { ...run.stepStatus };
      // Редкий случай: валидация без error и без summary → regeneration не стартовала, но punctuation отработала.
      if (base.regeneration === "active") {
        base.regeneration = run.steps.regeneration ? "done" : "pending";
      }
      // В режиме cron или при пропущенной перегенерации dev-чек validation_after не запускается.
      if (base.validation_after === "active") {
        base.validation_after = run.steps.validation_after ? "done" : "pending";
      }
      const nextStatuses = advance(base, "punctuation");
      if (evt.status === "failed") nextStatuses.punctuation = "error";
      return {
        ...run,
        steps: { ...run.steps, punctuation: data },
        stepStatus: nextStatuses,
      };
    }
    case "depletion": {
      const prev = run.steps.depletion;
      const data: DepletionData = {
        depletionRunId: evt.depletionRunId ?? prev?.depletionRunId ?? null,
        target: prev?.target ?? null,
        status: evt.status,
        durationMs: prev?.durationMs ?? null,
        entriesCount: evt.entriesCount,
        postFacts: prev?.postFacts ?? [],
        costs: prev?.costs ?? {},
        ledgerEntries: prev?.ledgerEntries ?? [],
        error: evt.error,
        fetchState: "loading",
        fetchError: null,
      };
      return {
        ...run,
        steps: { ...run.steps, depletion: data },
        stepStatus: {
          ...run.stepStatus,
          depletion: evt.status === "failed" ? "error" : "done",
        },
      };
    }
    case "title": {
      const base = { ...run.stepStatus };
      // Редкий случай: валидация без error, но без summary → regeneration не стартовала.
      if (base.regeneration === "active") {
        base.regeneration = run.steps.regeneration ? "done" : "pending";
      }
      if (base.punctuation === "active") {
        base.punctuation = run.steps.punctuation ? "done" : "pending";
      }
      return { ...run, steps: { ...run.steps, title: evt }, stepStatus: advance(base, "title") };
    }
    case "done": {
      const statuses = { ...run.stepStatus, final: "done" as StepStatus };
      if (statuses.regeneration === "active") {
        statuses.regeneration = run.steps.regeneration ? "done" : "pending";
      }
      if (statuses.punctuation === "active") {
        statuses.punctuation = run.steps.punctuation ? "done" : "pending";
      }
      if (statuses.depletion === "active") {
        statuses.depletion = run.steps.depletion ? "done" : "pending";
      }
      return {
        ...run,
        status: "done",
        steps: { ...run.steps, final: evt },
        stepStatus: statuses,
      };
    }
    case "error": {
      const statuses = { ...run.stepStatus };
      const errStep = STEP_ORDER.find((s) => s === evt.step);
      if (errStep) {
        // Сбрасываем зависшие active-шаги (напр. regeneration при валидации без summary),
        // чтобы красным загорелся именно упавший шаг из evt.step.
        for (const s of STEP_ORDER) {
          if (statuses[s] !== "active" || s === errStep) continue;
          statuses[s] = run.steps[s] ? "done" : "pending";
        }
        statuses[errStep] = "error";
      } else {
        const active = STEP_ORDER.find((s) => statuses[s] === "active");
        if (active) statuses[active] = "error";
      }
      return { ...run, status: "error", error: evt.message, stepStatus: statuses };
    }
    default:
      return run;
  }
}

export function upsert(evt: SSEEvent): void {
  const existing = state.runs[evt.runId];
  const run = existing ? applyEvent(existing, evt) : evt.type === "run_start" ? newRun(evt) : null;
  if (!run) return;
  commit({ ...state, runs: { ...state.runs, [evt.runId]: run } });
}

// Инкрементальный снимок из ValidationRun (analysis, checks, verdict) через GET /api/validation.
// Сливает entry в current и обновляет subSteps, не меняя fetchState на error.
export function setValidationSnapshot(runId: string, entry: ValidationEntryView): void {
  const run = state.runs[runId];
  if (!run) return;
  const current = run.steps.validation ?? emptyValidationData();
  const baseSubSteps = current.subSteps ?? emptySubSteps();
  const next: ValidationData = {
    ...current,
    passport: entry.passport ?? current.passport,
    checks: entry.checks.length > 0 ? entry.checks : current.checks,
    summary: entry.summary ?? current.summary,
    verdict: entry.verdict ?? current.verdict,
    cost: entry.cost ?? current.cost,
    promptVersion: entry.promptVersion ?? current.promptVersion,
    round: entry.round ?? current.round,
    model: entry.model ?? current.model,
    subSteps: mergeEntryIntoSubSteps(baseSubSteps, entry),
  };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, validation: next } } } });
}

// Результат GET /api/validation (паспорт из ValidationRun): вписывает паспорт
// в шаг validation. entry=null — строки в БД ещё нет (гонка записи), блок покажет повтор.
export function setValidationPassport(
  runId: string,
  entry: ValidationEntryView | null,
  fetchState: "loaded" | "error",
  fetchError: string | null = null,
): void {
  const run = state.runs[runId];
  if (!run) return;
  const current = run.steps.validation ?? emptyValidationData();
  const baseSubSteps = current.subSteps ?? emptySubSteps();
  const next: ValidationData = {
    ...current,
    passport: entry?.passport ?? current.passport,
    checks: entry?.checks ?? current.checks ?? [],
    summary: entry?.summary ?? current.summary ?? null,
    verdict: entry?.verdict ?? current.verdict ?? null,
    cost: entry?.cost ?? current.cost ?? null,
    promptVersion: entry?.promptVersion ?? current.promptVersion,
    round: entry?.round ?? current.round,
    model: entry?.model ?? current.model,
    fetchState,
    fetchError,
    subSteps: entry ? mergeEntryIntoSubSteps(baseSubSteps, entry) : baseSubSteps,
  };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, validation: next } } } });
}

export function setRegenerationData(
  runId: string,
  data: RegenerationData | null,
  fetchState: "loaded" | "error",
  fetchError: string | null = null,
): void {
  const run = state.runs[runId];
  if (!run) return;
  const prev = run.steps.regeneration;
  if (!data && !prev) return;
  const next: RegenerationData = data
    ? {
        ...data,
        // Ошибка шага не хранится в таблице RegenerationRun — сохраняем текст из SSE-события.
        error: prev?.error ?? data.error,
        fetchState,
        fetchError,
      }
    : {
        ...prev!,
        fetchState,
        fetchError,
      };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, regeneration: next } } } });
}

export function setPunctuationData(
  runId: string,
  data: PunctuationData | null,
  fetchState: "loaded" | "error",
  fetchError: string | null = null,
): void {
  const run = state.runs[runId];
  if (!run) return;
  const prev = run.steps.punctuation;
  if (!data && !prev) return;
  const next: PunctuationData = data
    ? {
        ...data,
        // Ошибка шага не хранится в таблице PunctuationRun — сохраняем текст из SSE-события.
        error: prev?.error ?? data.error,
        fetchState,
        fetchError,
      }
    : {
        ...prev!,
        fetchState,
        fetchError,
      };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, punctuation: next } } } });
}

export function setValidationAfterData(runId: string, entry: ValidationEntryView): void {
  const run = state.runs[runId];
  if (!run) return;
  const prev = run.steps.validation_after ?? emptyValidationData();
  const next: ValidationData = {
    ...prev,
    round: entry.round ?? prev.round,
    model: entry.model ?? prev.model,
    cost: entry.cost ?? prev.cost,
    promptVersion: entry.promptVersion ?? prev.promptVersion,
    passport: entry.passport ?? prev.passport,
    checks: entry.checks,
    summary: entry.summary,
    verdict: entry.verdict ?? prev.verdict,
    hasPassport: Boolean(entry.passport ?? prev.passport),
    fetchState: "loaded",
    fetchError: null,
  };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, validation_after: next } } } });
}

export function setDepletionData(
  runId: string,
  data: DepletionData | null,
  fetchState: "loaded" | "error",
  fetchError: string | null = null,
): void {
  const run = state.runs[runId];
  if (!run) return;
  const prev = run.steps.depletion;
  if (!data && !prev) return;
  const next: DepletionData = data
    ? {
        ...data,
        error: prev?.error ?? data.error,
        fetchState,
        fetchError,
      }
    : {
        ...prev!,
        fetchState,
        fetchError,
      };
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, steps: { ...run.steps, depletion: next } } } });
}

export function setRunCosts(runId: string, costs: StepCosts): void {
  const run = state.runs[runId];
  if (!run) return;
  // Гард: не затираем costs в undefined (RunCard читает run.costs[stepId]).
  commit({ ...state, runs: { ...state.runs, [runId]: { ...run, costs: costs ?? {} } } });
}

export function toggleExpanded(runId: string, stepId: StepId): void {
  const runExp = state.expanded[runId] ?? {};
  const expanded: ExpandedState = {
    ...state.expanded,
    [runId]: { ...runExp, [stepId]: !runExp[stepId] },
  };
  commit({ ...state, expanded });
}

// Все шаги раскрыты — для статичного снапшота (контент должен быть в DOM до клонирования).
export function expandAll(): void {
  const expanded: ExpandedState = {};
  for (const runId of Object.keys(state.runs)) {
    const perStep: Record<string, boolean> = {};
    for (const step of STEP_ORDER) perStep[step] = true;
    expanded[runId] = perStep;
  }
  commit({ ...state, expanded });
}


export function setExpanded(expanded: ExpandedState): void {
  commit({ ...state, expanded });
}


export function expandRun(runId: string): () => void {
  const previous = state.expanded;
  const perStep: Record<string, boolean> = {};
  for (const step of STEP_ORDER) perStep[step] = true;
  commit({ ...state, expanded: { ...state.expanded, [runId]: perStep } });
  return () => setExpanded(previous);
}

export function removeRun(runId: string): void {
  const runs = { ...state.runs };
  delete runs[runId];
  const expanded = { ...state.expanded };
  delete expanded[runId];
  commit({ ...state, runs, expanded });
}

// Прогоны из БД (кнопка «Загрузить из БД»): карточка по runId заменяется свежим
// снимком из БД; раскрытие шагов сохраняется.
export function addLoadedRuns(runs: RunState[]): void {
  if (runs.length === 0) return;
  const nextRuns = { ...state.runs };
  for (const run of runs) nextRuns[run.runId] = run;
  commit({ ...state, runs: nextRuns });
}

// Авто-синхронизация «осиротевшего» running-прогона из БД (после F5 или ручной загрузки
// незавершённого прогона): сохраняем mode и live diff-блоки cleaner, если они уже были.
export function syncRunFromDb(synced: RunState): void {
  const existing = state.runs[synced.runId];
  if (!existing) return;
  const nextRun: RunState = {
    ...synced,
    mode: existing.mode,
    steps: {
      ...synced.steps,
      ...(existing.steps.cleaned ? { cleaned: existing.steps.cleaned } : {}),
    },
  };
  commit({ ...state, runs: { ...state.runs, [synced.runId]: nextRun } });
}

export function clearAll(): void {
  commit({ runs: {}, expanded: {} });
}
