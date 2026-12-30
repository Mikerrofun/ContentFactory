// Строгий контракт стоимости шагов (StepCostsMap) для PipelineRun.costs и ValidationRun.costs.
// Без legacy-адаптеров: каждая запись обязана содержать тройку cost / goodCost / wastedCost.
// Инвариант записи: cost === goodCost + wastedCost (с округлением до 9 знаков после запятой).
// Чистый shared-модуль (без Prisma/доменных импортов) — используется на сервере и клиенте.

export interface StepCostEntry {
  cost: number;
  goodCost: number;
  wastedCost: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
  // Слоты подвызовов шага: drafts ("1" | "2" | "3"), eval ("rerank" | "judge").
  slots?: Record<string, StepCostEntry>;
}

export interface StepCostBreakdown {
  cost: number;
  goodCost: number;
  wastedCost: number;
}

export interface BuildStepCostEntryInput {
  totalCost: number;
  goodCost: number;
  model?: string | null;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
  slots?: Record<string, StepCostEntry>;
}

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

export const VALIDATION_COST_STEPS = [
  "analyst",
  "groundedness",
  "compliance",
  "voice_tone",
  "ai_tells",
  "structure",
  "synthesizer",
] as const;

export const DEPLETION_COST_STEPS = [
  "post_facts",
  "embeddings",
  "fact_judge",
] as const;

// Сводный список строго для UI/API ответа (7 шагов PipelineRun.costs + validation + depletion).
export const MERGED_COST_STEPS = [
  "eval",
  "cleaned",
  "drafts",
  "judge",
  "validation",
  "regeneration",
  "punctuation",
  "title",
  "depletion",
] as const;

export type PipelineCostStep = (typeof PIPELINE_COST_STEPS)[number];
export type ValidationCostStep = (typeof VALIDATION_COST_STEPS)[number];
export type DepletionCostStep = (typeof DEPLETION_COST_STEPS)[number];
export type MergedCostStep = (typeof MERGED_COST_STEPS)[number];

const USD_SCALE = 1e9;

export function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * USD_SCALE) / USD_SCALE;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNonNegNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

// Собирает строгий StepCostEntry с гарантией инварианта cost === roundUsd(goodCost + wastedCost)
// без артефактов float и без выхода goodCost за пределы totalCost.
export function buildStepCostEntry(input: BuildStepCostEntryInput): StepCostEntry {
  const safeTotal = asNonNegNumber(input.totalCost) ?? 0;
  const rawGood = asNonNegNumber(input.goodCost) ?? 0;
  const clampedGood = Math.min(safeTotal, rawGood);
  const goodCost = roundUsd(clampedGood);
  const wastedCost = roundUsd(Math.max(0, safeTotal - clampedGood));
  const cost = roundUsd(goodCost + wastedCost);

  const entry: StepCostEntry = { cost, goodCost, wastedCost };
  if (typeof input.model === "string" || input.model === null) entry.model = input.model;
  if (typeof input.fallback === "boolean") entry.fallback = input.fallback;
  const attempts = asNonNegNumber(input.attempts);
  if (attempts !== null) entry.attempts = Math.round(attempts);
  const durationMs = asNonNegNumber(input.durationMs);
  if (durationMs !== null) entry.durationMs = Math.round(durationMs);
  if (input.slots && Object.keys(input.slots).length > 0) entry.slots = input.slots;
  return entry;
}

// Строгий нормализатор StepCostEntry (отбрасывает плоские числа и объекты без goodCost/wastedCost).
export function normalizeStepCostEntry(raw: unknown): StepCostEntry | null {
  if (!isRecord(raw)) return null;
  const cost = asNonNegNumber(raw.cost);
  const goodCost = asNonNegNumber(raw.goodCost);
  const wastedCost = asNonNegNumber(raw.wastedCost);
  if (cost === null || goodCost === null || wastedCost === null) return null;

  const entry: StepCostEntry = {
    cost: roundUsd(cost),
    goodCost: roundUsd(goodCost),
    wastedCost: roundUsd(wastedCost),
  };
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

// Извлекает числовую стоимость строго из валидного StepCostEntry (плоские числа отбрасываются).
export function extractEntryCost(raw: unknown): number | null {
  return normalizeStepCostEntry(raw)?.cost ?? null;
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

// Преобразует строгую карту StepCostsMap (из БД) в плоскую карту сумм по шагам.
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

// Суммирует тройку cost / goodCost / wastedCost по строгой карте StepCostsMap.
export function sumStepCostBreakdown(raw: unknown): StepCostBreakdown {
  if (!isRecord(raw)) return { cost: 0, goodCost: 0, wastedCost: 0 };
  let goodCost = 0;
  let wastedCost = 0;
  let cost = 0;
  for (const v of Object.values(raw)) {
    const entry = normalizeStepCostEntry(v);
    if (!entry) continue;
    cost += entry.cost;
    goodCost += entry.goodCost;
    wastedCost += entry.wastedCost;
  }
  return {
    cost: roundUsd(cost),
    goodCost: roundUsd(goodCost),
    wastedCost: roundUsd(wastedCost),
  };
}

// Сумма стоимостей всех шагов строгой карты StepCostsMap (PipelineRun.costs или ValidationRun.costs).
export function sumStepCosts(raw: unknown): number {
  return sumStepCostBreakdown(raw).cost;
}

// Совмещает PipelineRun.costs (строго 7 шагов) + ValidationRun.costs + DepletionRun.costs.
// Автономные таблицы ValidationRun и DepletionRun не дублируются в PipelineRun.costs.
export function mergePipelineAndValidationCosts(
  pipelineCosts: unknown,
  validationCosts?: unknown,
  depletionCosts?: unknown,
): FlatStepCosts<MergedCostStep> {
  const flat: FlatStepCosts<MergedCostStep> = flattenStepCosts(pipelineCosts, PIPELINE_COST_STEPS);
  const valMap = normalizeStepCostsMap(validationCosts, VALIDATION_COST_STEPS);
  if (Object.keys(valMap).length > 0) {
    flat.validation = sumStepCosts(valMap);
  }
  const depMap = normalizeStepCostsMap(depletionCosts, DEPLETION_COST_STEPS);
  if (Object.keys(depMap).length > 0) {
    flat.depletion = sumStepCosts(depMap);
  }
  return flat;
}

// Парсер уже сведённой плоской карты FlatStepCosts (ответы API /api/pipeline/run, /api/runs/[id] и Dev UI store).
export function normalizeFlatStepCosts<K extends string = string>(
  raw: unknown,
  allowedKeys?: readonly K[],
): FlatStepCosts<K> {
  if (!isRecord(raw)) return {};
  const keys = allowedKeys ?? (Object.keys(raw) as K[]);
  const out: FlatStepCosts<K> = {};
  for (const key of keys) {
    const n = asNonNegNumber(raw[key]);
    if (n !== null) out[key] = roundUsd(n);
  }
  return out;
}

// Сумма уже сведённой плоской карты FlatStepCosts (Dev UI / compare / snapshot).
export function sumFlatStepCosts(raw: unknown): number {
  if (!isRecord(raw)) return 0;
  let total = 0;
  for (const v of Object.values(raw)) {
    const n = asNonNegNumber(v);
    if (n !== null) total += n;
  }
  return roundUsd(total);
}
