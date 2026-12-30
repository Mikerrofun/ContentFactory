// Чистые расчётные функции контура Depletion (без БД и сети).
import { cosine } from "@/shared/lib/vector";
import type { CoreType } from "@/features/retrieval/types/retrieval.types";
import {
  BODY_HIGH_BONUS,
  COOLDOWN_TIERS,
  DEPLETION_PREFILTER_TAU,
  DONOR_PRESENCE_PENALTY_CAP,
  FACT_LEVEL_WEIGHTS,
  getBodyHighTau,
  MAX_CHECKER_CANDIDATES,
  PRESENCE_PENALTY_STEP,
  SPICE_COOLDOWN_DAYS,
  SPICE_COOLDOWN_TIER,
  W_BODY,
  W_FACT,
} from "../config/depletion.config";
import type {
  ChunkDepletionPlan,
  CooldownTier,
  CoreChunkForDepletion,
  FactMatchDiagnostic,
  FactUsageLevel,
  ScoredFactCandidate,
  SpiceChunkForDepletion,
} from "../types/depletion.types";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PASSPORT_LENGTH = 240;

const PASSPORT_FIELD_END =
  "(?:\\n\\s*[•\\-*]|\\n\\s*(?:START|GOAL|ACTIONS|RESULT|KEY INSIGHT|REPEATABLE STEP)\\b|\\n\\s*\\(что получил\\):|$)";

const SOURCE_TAIL_PARENS_RE =
  /\((?:[^()]*?(?:страниц[аеыу]\s+кейса|puzat\.ru|пузат|интервью|\b\d{2}:\d{2}(?::\d{2})?\s*--?\s*\d{2}:\d{2}(?::\d{2})?))[^()]*\)/gi;

function cleanPassportFragment(raw: string): string {
  let cleaned = raw
    .replace(/\\\$/g, "$")
    .replace(/\s+/g, " ")
    .trim();

  // Удаляем служебные хвосты источников в скобках (в т.ч. несколько подряд).
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(SOURCE_TAIL_PARENS_RE, " ");
  }

  return cleaned
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;,:\s]+$/g, "");
}

function extractPassportField(source: string, labelPattern: string): string | null {
  const re = new RegExp(
    `(?:^|[\\n:])\\s*(?:[•\\-*]\\s*)?${labelPattern}:\\s*([\\s\\S]*?)(?=${PASSPORT_FIELD_END})`,
    "i",
  );
  const match = source.match(re);
  if (!match?.[1]) return null;
  const cleaned = cleanPassportFragment(match[1]);
  return cleaned.length > 0 ? cleaned : null;
}

function truncatePassport(str: string, maxLen = MAX_PASSPORT_LENGTH): string {
  if (str.length <= maxLen) return str;
  const slice = str.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > Math.floor(maxLen * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:.—–-]+$/g, "")}…`;
}

// Детерминированный компактный паспорт субъекта case-чанка из Chunk.text (START/RESULT) с fallback на facts[0].
export function buildCaseEntityPassport(
  text: string | null | undefined,
  facts: readonly string[],
): string | null {
  const normalizedText = typeof text === "string" ? text.replace(/\r\n/g, "\n") : "";

  const startSection =
    normalizedText.match(
      /START\s*\([^)]*\):([\s\S]*?)(?=\n\s*(?:GOAL|ACTIONS|RESULT|KEY INSIGHT|REPEATABLE STEP)\b|\n\s*\(что получил\):|$)/i,
    )?.[1] ?? normalizedText;

  const resultSection =
    normalizedText.match(
      /(?:RESULT\s*\([^)]*\)|\(что получил\)):([\s\S]*?)(?=\n\s*(?:KEY INSIGHT|REPEATABLE STEP)\b|$)/i,
    )?.[1] ?? normalizedText;

  let who = normalizedText ? extractPassportField(startSection, "кто") : null;
  const was = normalizedText ? extractPassportField(startSection, "было") : null;
  const result = normalizedText ? extractPassportField(resultSection, "цифра\\/факт") : null;

  if (!who) {
    const fallbackFact = facts[0]?.trim();
    if (fallbackFact) {
      const cleanedFact = cleanPassportFragment(fallbackFact);
      if (cleanedFact) who = cleanedFact;
    }
  }

  const parts: string[] = [];
  if (who) parts.push(who);
  if (was) parts.push(`было: ${was}`);
  if (result) parts.push(`итог: ${result}`);

  if (parts.length === 0) return null;
  return truncatePassport(parts.join("; "));
}

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

export function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * DAY_MS);
}

export function factVerdictKey(chunkId: string, factIndex: number): string {
  return `${chunkId}:${factIndex}`;
}

// Нормализует Chunk.factsUsed (number[] | null) в фиксированный массив длины factsLength со значениями [0..1].
export function parseFactLevels(rawFactsUsed: unknown, factsLength: number): number[] {
  const len = Math.max(0, Math.floor(factsLength));
  if (len === 0) return [];
  const levels = new Array<number>(len).fill(0);
  if (!Array.isArray(rawFactsUsed)) return levels;
  const limit = Math.min(len, rawFactsUsed.length);
  for (let i = 0; i < limit; i += 1) {
    const raw = rawFactsUsed[i];
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      levels[i] = Math.min(1, round4(raw));
    }
  }
  return levels;
}

// Накопительное слияние уровней фактов: 0.5 + 0.5 -> 1.0, 0.5 + 1.0 -> 1.0, потолок 1.0.
export function mergeFactLevels(
  existing: readonly number[] | null | undefined,
  plannedFactsUsed: Readonly<Record<string, number>> | null | undefined,
  factsLength: number,
): number[] {
  const next = parseFactLevels(existing, factsLength);
  if (!plannedFactsUsed || typeof plannedFactsUsed !== "object" || Array.isArray(plannedFactsUsed)) {
    return next;
  }
  for (const [key, rawVal] of Object.entries(plannedFactsUsed)) {
    const idx = Number.parseInt(key, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= next.length || String(idx) !== key) {
      continue;
    }
    if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0) {
      next[idx] = Math.min(1, round4(next[idx] + rawVal));
    }
  }
  return next;
}

export interface ChunkDepletionBalanceInput {
  factsCount: number;
  factsUsedLevels: readonly number[];
  anchorHits: number;
  donorHits: number;
  bodyBonusTotal: number;
}

// Единая чистая формула итогового баланса Chunk.depletion по committed-истории.
// Потолок DONOR_PRESENCE_PENALTY_CAP (0.35) применяется строго к donorHits; anchorHits без потолка.
export function computeChunkDepletionBalance(input: ChunkDepletionBalanceInput): number {
  let weightSum = 0;
  for (const v of input.factsUsedLevels) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      weightSum += Math.min(1, v);
    }
  }
  const factsRatio = input.factsCount > 0 ? weightSum / input.factsCount : 0;
  const anchorHits = Math.max(0, input.anchorHits);
  const donorHits = Math.max(0, input.donorHits);
  const presencePenalty =
    anchorHits * PRESENCE_PENALTY_STEP +
    Math.min(DONOR_PRESENCE_PENALTY_CAP, donorHits * PRESENCE_PENALTY_STEP);
  const bodyBonusTotal =
    Number.isFinite(input.bodyBonusTotal) && input.bodyBonusTotal > 0 ? input.bodyBonusTotal : 0;

  return Math.min(1, round4(factsRatio + presencePenalty + bodyBonusTotal));
}

export interface ChunkFactScoring {
  bodySim: number | null;
  avgFactSim: number | null;
  facts: FactMatchDiagnostic[];
}

export interface ScoringResult {
  byChunkId: Map<string, ChunkFactScoring>;
  candidates: ScoredFactCandidate[];
  factsChecked: number;
  vectorRejected: number;
}

// Двусторонняя векторная оценка: bodySim вычисляется ровно 1 раз на чанк и кэшируется для всех его фактов.
export function scoreCoreFactCandidates(
  coreChunks: readonly CoreChunkForDepletion[],
  postVec: number[],
  postFacts: readonly string[],
  postFactVecs: readonly number[][],
): ScoringResult {
  const byChunkId = new Map<string, ChunkFactScoring>();
  const rawCandidates: Array<{
    chunkId: string;
    chunkType: CoreType;
    entityPassport: string | null;
    factIndex: number;
    chunkFact: string;
    bestPostFact: string;
    factSim: number | null;
    pairScore: number;
    decision: "llm_checked" | "no_embedding_fallback";
    diag: FactMatchDiagnostic;
  }> = [];

  let factsChecked = 0;
  let vectorRejected = 0;

  for (const chunk of coreChunks) {
    const bodySim = chunk.chunkEmbedding ? round4(cosine(postVec, chunk.chunkEmbedding)) : null;
    const entityPassport = chunk.type === "case" ? (chunk.entityPassport ?? null) : null;
    const existingLevels = parseFactLevels(chunk.factsUsed, chunk.facts.length);
    const factsDiag: FactMatchDiagnostic[] = [];
    let simSum = 0;
    let simCount = 0;

    for (let i = 0; i < chunk.facts.length; i += 1) {
      // Уже закрытые факты (existingLevels[i] >= 1.0) пропускаются: не считаются и не идут в LLM-чекер.
      if ((existingLevels[i] ?? 0) >= 1) continue;
      const chunkFact = chunk.facts[i]?.trim();
      if (!chunkFact) continue;
      factsChecked += 1;

      const factVec = chunk.factEmbeddings?.[i];
      if (!factVec || factVec.length === 0 || postFactVecs.length === 0) {
        const pairScore = bodySim ?? 0;
        const diag: FactMatchDiagnostic = {
          index: i,
          factSim: null,
          pairScore,
          bestPostFact: postFacts[0] ?? "",
          level: "none",
          decision: "no_embedding_fallback",
        };
        factsDiag.push(diag);
        rawCandidates.push({
          chunkId: chunk.id,
          chunkType: chunk.type,
          entityPassport,
          factIndex: i,
          chunkFact,
          bestPostFact: diag.bestPostFact,
          factSim: null,
          pairScore,
          decision: "no_embedding_fallback",
          diag,
        });
        continue;
      }

      let bestSim = -Infinity;
      let bestIdx = 0;
      for (let j = 0; j < postFactVecs.length; j += 1) {
        const sim = cosine(factVec, postFactVecs[j]);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = j;
        }
      }
      const factSim = Number.isFinite(bestSim) ? round4(bestSim) : 0;
      const bestPostFact = postFacts[bestIdx] ?? "";
      simSum += factSim;
      simCount += 1;

      const pairScore = round4(bodySim !== null ? W_FACT * factSim + W_BODY * bodySim : factSim);
      if (pairScore < DEPLETION_PREFILTER_TAU) {
        vectorRejected += 1;
        factsDiag.push({
          index: i,
          factSim,
          pairScore,
          bestPostFact,
          level: "none",
          decision: "vector_reject",
        });
        continue;
      }

      const diag: FactMatchDiagnostic = {
        index: i,
        factSim,
        pairScore,
        bestPostFact,
        level: "none",
        decision: "llm_checked",
      };
      factsDiag.push(diag);
      rawCandidates.push({
        chunkId: chunk.id,
        chunkType: chunk.type,
        entityPassport,
        factIndex: i,
        chunkFact,
        bestPostFact,
        factSim,
        pairScore,
        decision: "llm_checked",
        diag,
      });
    }

    byChunkId.set(chunk.id, {
      bodySim,
      avgFactSim: simCount > 0 ? round4(simSum / simCount) : null,
      facts: factsDiag,
    });
  }

  rawCandidates.sort((a, b) => b.pairScore - a.pairScore);

  const candidates: ScoredFactCandidate[] = [];
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const item = rawCandidates[i];
    if (i >= MAX_CHECKER_CANDIDATES) {
      item.diag.decision = "truncated_cap";
      continue;
    }
    candidates.push({
      pairId: `P${candidates.length + 1}`,
      chunkId: item.chunkId,
      chunkType: item.chunkType,
      entityPassport: item.entityPassport,
      factIndex: item.factIndex,
      chunkFact: item.chunkFact,
      bestPostFact: item.bestPostFact,
      factSim: item.factSim,
      pairScore: item.pairScore,
      decision: item.decision,
    });
  }

  return { byChunkId, candidates, factsChecked, vectorRejected };
}

export function resolveCooldownTier(plannedDelta: number): { tier: CooldownTier; days: number } {
  for (const rule of COOLDOWN_TIERS) {
    if (plannedDelta >= rule.minDelta) {
      return { tier: rule.tier, days: rule.days };
    }
  }
  return { tier: "none", days: 0 };
}

export function buildCoreDepletionPlan(
  chunk: CoreChunkForDepletion,
  scoring: ChunkFactScoring | undefined,
  verdicts: ReadonlyMap<string, FactUsageLevel>,
  now: Date,
): ChunkDepletionPlan {
  const existingLevels = parseFactLevels(chunk.factsUsed, chunk.facts.length);
  const factsDiag = (scoring?.facts ?? []).map((f) => {
    const level = verdicts.get(factVerdictKey(chunk.id, f.index)) ?? "none";
    return { ...f, level };
  });

  let weightSum = 0;
  const plannedFactsUsed: Record<string, 0.5 | 1> = {};
  for (const f of factsDiag) {
    if ((existingLevels[f.index] ?? 0) >= 1) continue;
    const weight = FACT_LEVEL_WEIGHTS[f.level];
    if (weight > 0) {
      weightSum += weight;
      plannedFactsUsed[String(f.index)] = weight === 1 ? 1 : 0.5;
    }
  }

  const factsRatio = chunk.facts.length > 0 ? weightSum / chunk.facts.length : 0;
  // Чистый вклад одного прогона: anchor всегда +0.03 без потолка, donor — только остаток до потолка 0.35.
  const priorDonorHits = Math.max(0, chunk.donorHits ?? chunk.bundleHits);
  const singleRunPresence =
    chunk.role === "anchor"
      ? PRESENCE_PENALTY_STEP
      : Math.max(
          0,
          round4(
            Math.min(
              PRESENCE_PENALTY_STEP,
              DONOR_PRESENCE_PENALTY_CAP - priorDonorHits * PRESENCE_PENALTY_STEP,
            ),
          ),
        );
  const bodySim = scoring?.bodySim ?? null;
  // bodyBonus начисляется даже при 0 подтверждённых фактов и не ограничивается потолком bundleHits.
  const bodyBonus = bodySim !== null && bodySim >= getBodyHighTau(chunk.type) ? BODY_HIGH_BONUS : 0;

  const plannedDelta = Math.min(1, round4(factsRatio + singleRunPresence + bodyBonus));
  const { tier, days } = resolveCooldownTier(plannedDelta);

  return {
    chunkId: chunk.id,
    role: chunk.role,
    plannedDelta,
    plannedBodyBonus: bodyBonus,
    plannedFactsUsed,
    plannedBundleHit: true,
    plannedCooldownTier: tier,
    plannedCooldownDays: days > 0 ? days : 0,
    plannedCooldownUntil: days > 0 ? addDays(now, days) : null,
    factMatches: {
      bodySim,
      avgFactSim: scoring?.avgFactSim ?? null,
      bodyBonus,
      facts: factsDiag,
    },
  };
}

export function buildSpiceDepletionPlan(chunk: SpiceChunkForDepletion, now: Date): ChunkDepletionPlan {
  return {
    chunkId: chunk.id,
    role: "spice",
    plannedDelta: 0,
    plannedBodyBonus: 0,
    plannedFactsUsed: null,
    plannedBundleHit: true,
    plannedCooldownTier: SPICE_COOLDOWN_TIER,
    plannedCooldownDays: SPICE_COOLDOWN_DAYS,
    plannedCooldownUntil: addDays(now, SPICE_COOLDOWN_DAYS),
    factMatches: null,
  };
}
