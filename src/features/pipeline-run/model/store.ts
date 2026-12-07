// Клиентский стор прогона: runs: Record<runId,RunState> + ui.expanded (пошагово).
// useSyncExternalStore-совместимый; персист localStorage ( снапшот стора + раскрытие ).
// На каждое событие — immuтабельный upsert; totalCost накапливается по evt.cost.
import { STEP_ORDER, STORAGE_KEY } from "../config";
import type {
  ExpandedState,
  RunState,
  SSEEvent,
  StepId,
  StepStatus,
  StoreSnapshot,
} from "./types";

const emptyStatuses = (): Record<StepId, StepStatus> => ({
  bundle: "pending",
  eval: "pending",
  assembled: "pending",
  cleaned: "pending",
  drafts: "pending",
  judge: "pending",
  title: "pending",
  final: "pending",
});

function loadInitial(): StoreSnapshot {
  if (typeof window === "undefined") return { runs: {}, expanded: {} };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { runs: {}, expanded: {} };
    const parsed = JSON.parse(raw) as StoreSnapshot;
    if (!parsed || typeof parsed !== "object" || !parsed.runs) return { runs: {}, expanded: {} };
    return { runs: parsed.runs, expanded: parsed.expanded ?? {} };
  } catch {
    return { runs: {}, expanded: {} };
  }
}

// Стартуем с ПУСТОГО стора (и на сервере, и на клиенте) — чтобы SSR и первый
// клиентский рендер совпадали (нет hydration-рассинхрона). Снапшот из localStorage
// подтягиваем отдельно в hydrateFromStorage() (в useEffect после монтирования).
let state: StoreSnapshot = { runs: {}, expanded: {} };
const listeners = new Set<() => void>();

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* quota/недоступно — игнорируем */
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

// Гидратация снапшота из localStorage (вызывать один раз после монтирования).
export function hydrateFromStorage(): void {
  const loaded = loadInitial();
  if (Object.keys(loaded.runs).length === 0 && Object.keys(loaded.expanded).length === 0) return;
  commit({ runs: loaded.runs, expanded: loaded.expanded });
}

// Помечает все ещё «выполняющиеся» прогоны как error (поток закрылся/оборвался).
export function markRunningAsError(message: string): void {
  let changed = false;
  const runs: Record<string, RunState> = {};
  for (const [id, run] of Object.entries(state.runs)) {
    if (run.status !== "running") {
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

// Переводит статусы: завершённый шаг → done, следующий pending → active.
function advance(statuses: Record<StepId, StepStatus>, doneStep: StepId): Record<StepId, StepStatus> {
  const next = { ...statuses, [doneStep]: "done" as StepStatus };
  const idx = STEP_ORDER.indexOf(doneStep);
  for (let i = idx + 1; i < STEP_ORDER.length; i += 1) {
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
    totalCost: 0,
    steps: {},
    stepStatus: statuses,
  };
}

function applyEvent(run: RunState, evt: SSEEvent): RunState {
  const cost = "cost" in evt && typeof evt.cost === "number" ? evt.cost : 0;
  const totalCost = run.totalCost + cost;

  switch (evt.type) {
    case "run_start":
      return newRun(evt);
    case "bundle":
      return { ...run, totalCost, steps: { ...run.steps, bundle: evt }, stepStatus: advance(run.stepStatus, "bundle") };
    case "eval":
      return { ...run, totalCost, steps: { ...run.steps, eval: evt }, stepStatus: advance(run.stepStatus, "eval") };
    case "assembled":
      return { ...run, totalCost, steps: { ...run.steps, assembled: evt }, stepStatus: advance(run.stepStatus, "assembled") };
    case "cleaned":
      return { ...run, totalCost, steps: { ...run.steps, cleaned: evt }, stepStatus: advance(run.stepStatus, "cleaned") };
    case "drafts":
      return { ...run, totalCost, steps: { ...run.steps, drafts: evt }, stepStatus: advance(run.stepStatus, "drafts") };
    case "judge":
      return { ...run, totalCost, steps: { ...run.steps, judge: evt }, stepStatus: advance(run.stepStatus, "judge") };
    case "title":
      return { ...run, totalCost, steps: { ...run.steps, title: evt }, stepStatus: advance(run.stepStatus, "title") };
    case "done": {
      const statuses = advance(run.stepStatus, "final");
      return {
        ...run,
        totalCost: Math.max(totalCost, evt.totalCost || 0),
        status: "done",
        steps: { ...run.steps, final: evt },
        stepStatus: statuses,
      };
    }
    case "error": {
      const statuses = { ...run.stepStatus };
      const active = STEP_ORDER.find((s) => statuses[s] === "active");
      if (active) statuses[active] = "error";
      return { ...run, totalCost, status: "error", error: evt.message, stepStatus: statuses };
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

export function toggleExpanded(runId: string, stepId: StepId): void {
  const runExp = state.expanded[runId] ?? {};
  const expanded: ExpandedState = {
    ...state.expanded,
    [runId]: { ...runExp, [stepId]: !runExp[stepId] },
  };
  commit({ ...state, expanded });
}

// Раскрывает все шаги всех прогонов — для статичного снапшота: в статике нет
// React-состояния, поэтому контент должен попасть в DOM до клонирования.
export function expandAll(): void {
  const expanded: ExpandedState = {};
  for (const runId of Object.keys(state.runs)) {
    const perStep: Record<string, boolean> = {};
    for (const step of STEP_ORDER) perStep[step] = true;
    expanded[runId] = perStep;
  }
  commit({ ...state, expanded });
}

// Полностью заменяет состояние раскрытия (снапшот возвращает прежнее после клона).
export function setExpanded(expanded: ExpandedState): void {
  commit({ ...state, expanded });
}

// Раскрывает все шаги одного прогона (для копирования всей карточки) и возвращает
// функцию восстановления прежнего состояния раскрытия.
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

export function clearAll(): void {
  commit({ runs: {}, expanded: {} });
}
