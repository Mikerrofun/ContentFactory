// Общее для специй: makeChunk + semantic + единый score.
// Pure-парсеры (strArray/asStringArray/parseVector/...) — shared/lib/parse.ts, asMarkers — lib/markers.ts.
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

// Единый бленд для специи: rel = chunkSim, score = W_REL·rel + W_PRIOR·prior + W_FRESH·fresh.
export function scoreSpice(profile: AnchorProfile, c: ScoredChunk): ScoredChunk {
  const chunkSim = semanticScore(profile, c);
  return { ...c, chunkSim, score: blendScore(chunkSim, prior(profile, c), fresh(c)) };
}