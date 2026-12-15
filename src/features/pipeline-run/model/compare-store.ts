// Стор AI-разборов сравнения (useSyncExternalStore, localStorage cf.compare.v1).
// SSR и первый рендер совпадают (пустой снапшот); localStorage — в hydrateFromStorage().
// Серверный /api/compare stateless — здесь локальный кэш разборов,
// чтобы открывать их в любой момент без повторного вызова GLM.
export interface SavedCompare {
  aId: string;
  bId: string;
  text: string;
  model: string;
  savedAt: string; // ISO
}

const STORAGE_KEY = "cf.compare.v1";
const DEFAULT_MODEL = "GLM 5.3 Flash";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function pairKey(aId: string, bId: string): string {
  return `${aId}::${bId}`;
}

function normalizeEntry(key: string, raw: unknown): SavedCompare | null {
  if (!isRecord(raw)) return null;
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  const [keyA, keyB] = key.split("::");
  const aId = typeof raw.aId === "string" && raw.aId ? raw.aId : (keyA ?? "");
  const bId = typeof raw.bId === "string" && raw.bId ? raw.bId : (keyB ?? "");
  if (!text || !aId || !bId) return null;
  return {
    aId,
    bId,
    text,
    model: typeof raw.model === "string" && raw.model ? raw.model : DEFAULT_MODEL,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "",
  };
}

function loadInitial(): Record<string, SavedCompare> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const out: Record<string, SavedCompare> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const entry = normalizeEntry(key, value);
      if (entry) out[pairKey(entry.aId, entry.bId)] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

let state: Record<string, SavedCompare> = {};
const listeners = new Set<() => void>();

function persist(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false; // quota/недоступно
  }
}

function commit(next: Record<string, SavedCompare>): boolean {
  state = next;
  const ok = persist();
  listeners.forEach((l) => l());
  return ok;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Кросс-таб: разбор, сохранённый в другой вкладке, появится здесь.
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) hydrateFromStorage();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getSnapshot(): Record<string, SavedCompare> {
  return state;
}

export function hydrateFromStorage(): void {
  const loaded = loadInitial();
  if (Object.keys(loaded).length === 0 && Object.keys(state).length === 0) return;
  commit(loaded);
}

export function selectSavedCompare(
  map: Record<string, SavedCompare>,
  aId: string,
  bId: string,
): SavedCompare | null {
  return map[pairKey(aId, bId)] ?? null;
}

export function listSavedCompares(map: Record<string, SavedCompare>): SavedCompare[] {
  return Object.values(map).sort((x, y) => (y.savedAt || "").localeCompare(x.savedAt || ""));
}

// true — разбор записан в localStorage; false — только в памяти (quota/недоступно).
export function saveCompare(
  aId: string,
  bId: string,
  text: string,
  model: string = DEFAULT_MODEL,
): boolean {
  const entry: SavedCompare = { aId, bId, text, model, savedAt: new Date().toISOString() };
  return commit({ ...state, [pairKey(aId, bId)]: entry });
}

export function removeSavedCompare(aId: string, bId: string): void {
  const key = pairKey(aId, bId);
  if (!state[key]) return;
  const next = { ...state };
  delete next[key];
  commit(next);
}
