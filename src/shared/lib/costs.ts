// Единый взаимозаменяемый контракт стоимости шагов (StepCostsMap) для PipelineRun.costs и ValidationRun.costs.
// Обратная совместимость: читает как старый плоский формат (number), так и новый StepCostEntry ({ cost, model, fallback, attempts, durationMs, slots? }).
// Чистый shared-модуль (без Prisma/доменных импортов) — используется на сервере и клиенте.

export interface StepCostEntry {
  cost: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
  // Используется в PipelineRun.costs.drafts (слоты "1" | "2" | "3").
  // В ValidationRun.costs не пишется (чекеры хранят плоский StepCostEntry),
  // но нормализатор продолжает читать slots для обратной совместимости со старыми записями.
  slots?: Record<string, StepCostEntry>;
}

export type StepCostValue = number | StepCostEntry;

export type StepCostsMap<K extends string = string> = Partial<Record<K, StepCostEntry>>;

export type FlatStepCosts<K extends string = string> = Partial<Record<K, number>>;

export const PIPELINE_COST_STEPS = [
  "eval",
  "cleaned",
  "drafts",
  "judge",
  "regeneration",
  "punctuation",
  "title",
] as const;

export const LEGACY_ALL_COST_STEPS = [
  "eval",
  "cleaned",
  "drafts",
  "judge",
  "validation",
  "regeneration",
  "punctuation",
  "title",
] as const;

export const VALIDATION_COST_STEPS = [
  "analyst",
  "groundedness",
  "compliance",
  "voice_tone",
  "ai_tells",
  "structure",
  "synthesizer",
] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNonNegNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

// Извлекает числовую стоимость из number или StepCostEntry.
export function extractEntryCost(raw: unknown): number | null {
  const direct = asNonNegNumber(raw);
  if (direct !== null) return direct;
  if (isRecord(raw)) {
    return asNonNegNumber(raw.cost);
  }
  return null;
}

export function normalizeStepCostEntry(raw: unknown): StepCostEntry | null {
  const direct = asNonNegNumber(raw);
  if (direct !== null) return { cost: direct };
  if (!isRecord(raw)) return null;
  const cost = asNonNegNumber(raw.cost);
  if (cost === null) return null;

  const entry: StepCostEntry = { cost };
  if (typeof raw.model === "string" || raw.model === null) entry.model = raw.model;
  if (typeof raw.fallback === "boolean") entry.fallback = raw.fallback;
  const attempts = asNonNegNumber(raw.attempts);
  if (attempts !== null) entry.attempts = Math.round(attempts);
  const durationMs = asNonNegNumber(raw.durationMs);
  if (durationMs !== null) entry.durationMs = Math.round(durationMs);

  if (isRecord(raw.slots)) {
    const slots: Record<string, StepCostEntry> = {};
    for (const [slotKey, slotVal] of Object.entries(raw.slots)) {
      const normalizedSlot = normalizeStepCostEntry(slotVal);
      if (normalizedSlot) slots[slotKey] = normalizedSlot;
    }
    if (Object.keys(slots).length > 0) entry.slots = slots;
  }

  return entry;
}

export function normalizeStepCostsMap<K extends string = string>(
  raw: unknown,
  allowedKeys?: readonly K[],
): StepCostsMap<K> {
  if (!isRecord(raw)) return {};
  const keys = allowedKeys ?? (Object.keys(raw) as K[]);
  const out: StepCostsMap<K> = {};
  for (const key of keys) {
    const entry = normalizeStepCostEntry(raw[key]);
    if (entry) out[key] = entry;
  }
  return out;
}

export function flattenStepCosts<K extends string = string>(
  raw: unknown,
  allowedKeys?: readonly K[],
): FlatStepCosts<K> {
  if (!isRecord(raw)) return {};
  const keys = allowedKeys ?? (Object.keys(raw) as K[]);
  const out: FlatStepCosts<K> = {};
  for (const key of keys) {
    const cost = extractEntryCost(raw[key]);
    if (cost !== null) out[key] = cost;
  }
  return out;
}

// Сумма стоимостей всех шагов карты (работает одинаково для PipelineRun.costs и ValidationRun.costs,
// как для плоских чисел, так и для StepCostEntry).
export function sumStepCosts(raw: unknown): number {
  if (!isRecord(raw)) return 0;
  let total = 0;
  for (const v of Object.values(raw)) {
    const c = extractEntryCost(v);
    if (c !== null) total += c;
  }
  return total;
}

// Совмещает PipelineRun.costs (7 собственных шагов) + ValidationRun.costs (7 подэтапов -> суммой в ключ validation).
// Для исторических прогонов без ValidationRun.costs сохраняет fallback на старый PipelineRun.costs.validation.
export function mergePipelineAndValidationCosts(
  pipelineCosts: unknown,
  validationCosts?: unknown,
): FlatStepCosts<(typeof LEGACY_ALL_COST_STEPS)[number]> {
  const flat = flattenStepCosts(pipelineCosts, LEGACY_ALL_COST_STEPS);
  const valMap = normalizeStepCostsMap(validationCosts, VALIDATION_COST_STEPS);
  if (Object.keys(valMap).length > 0) {
    flat.validation = sumStepCosts(valMap);
  }
  return flat;
}
