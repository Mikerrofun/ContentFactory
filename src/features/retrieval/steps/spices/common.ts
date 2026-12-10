// Общее для специй: makeChunk + semantic + единый score.
// Pure-парсеры (strArray/asStringArray/parseVector/...) — shared/lib/parse.ts, asMarkers — lib/markers.ts.
import { BEST_SCHEME_BONUS } from "../../config/retrieval.config";
import { blendScore, fresh, prior } from "../../lib/rrf";
import { cosine } from "../../lib/matching";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

export type SemanticType = "best" | "swipe" | "fact";

export function makeChunk(p: Partial<ScoredChunk> & Pick<ScoredChunk, "id" | "type" | "text">): ScoredChunk {
  return {
    topic: null, pillars: [], sScheme: null, closingType: null, format: null,
    fearClosed: null, markers: null, emotion: null, depletion: 0, embedding: null,
    canPublish: null, allowedContext: null, forbidden: null, phrase: null, fearType: null,
    whyItWorks: null, structure: null, patternsToBorrow: null, doNotCopy: null,
    chunkSim: 0, factSim: undefined, score: 0, ...p,
  };
}

// Косинус якоря к специи, сжатый в 0..1 (chunkSim для best/swipe/fact).
export function semanticScore(profile: AnchorProfile, c: ScoredChunk): number {
  if (!profile.embedding || !c.embedding) return 0;
  return Math.max(0, Math.min(1, cosine(profile.embedding, c.embedding)));
}

// Карта S-схема → пиллары из VOICE.md §7 (п.7). S15 в VOICE.md без пилларов
// («Редко») — намеренно отсутствует: модификатор для неё нейтрален.
export const SCHEME_PILLARS: Record<string, string[]> = {
  S1: ["HUMAN", "TRUST"],
  S2: ["TRUST", "METHOD"],
  S3: ["METHOD"],
  S4: ["PROOF", "TRUST"],
  S5: ["METHOD", "TRUST"],
  S6: ["HUMAN", "TRUST"],
  S7: ["PROOF"],
  S8: ["METHOD", "PROOF"],
  S9: ["METHOD", "TRUST"],
  S10: ["HUMAN", "TRUST"],
  S11: ["HUMAN"],
  S12: ["HUMAN", "TRUST"],
  S13: ["HUMAN", "METHOD"],
  S14: ["TRUST", "HUMAN"],
};

// Мягкий модификатор best за схему (п.7): совместимая схема — +BONUS, несовместимая
// — −BONUS, null/неизвестная схема или якорь без пилларов — 0. Применяется только
// к score (не к rel): гейт по rel и MMR-floor не затрагиваются, прямой pillar
// якорь↔best продолжает считаться внутри prior — сигнал не дублируется.
export function bestSchemeModifier(profile: AnchorProfile, c: ScoredChunk): number {
  if (c.type !== "best" || !c.sScheme || profile.pillars.length === 0) return 0;
  const allowed = SCHEME_PILLARS[c.sScheme];
  if (!allowed) return 0;
  return allowed.some((p) => profile.pillars.includes(p)) ? BEST_SCHEME_BONUS : -BEST_SCHEME_BONUS;
}

// Единый бленд для специи: rel = chunkSim, score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh.
export function scoreSpice(profile: AnchorProfile, c: ScoredChunk): ScoredChunk {
  const chunkSim = semanticScore(profile, c);
  const base = blendScore(chunkSim, prior(profile, c), fresh(c));
  const score = c.type === "best" ? Math.max(0, Math.min(1, base + bestSchemeModifier(profile, c))) : base;
  return { ...c, chunkSim, score };
}