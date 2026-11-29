// Оркестратор retrieval: знает порядок шагов, шаги друг друга не импортируют.
import {
  CORE_DONORS,
  KNOWLEDGE_DONORS_MAX,
  KNOWLEDGE_DONORS_MIN,
} from "./config/retrieval.config";
import { assembleBundle } from "./steps/assemble/assemble";
import { filterDepletion } from "./steps/depletion/depletion";
import { fuseRRF } from "./steps/fusion/fusion";
import { selectMMR } from "./steps/mmr/mmr";
import { buildProfile } from "./steps/profile/profile";
import { recallCore } from "./steps/recall/recall";
import { rerankCore } from "./steps/rerank/rerank";
import { collectSpices } from "./steps/spices/spices";
import type { BundleInput, BundleResult, ScoredChunk } from "./types/retrieval.types";

// Мягкая квота: гарантируем KNOWLEDGE_DONORS_MIN..MAX knowledge среди доноров (берём сколько есть).
function enforceKnowledgeQuota(primary: ScoredChunk[], pool: ScoredChunk[]): ScoredChunk[] {
  const target = CORE_DONORS;
  const result: ScoredChunk[] = [];
  let kCount = 0;

  for (const c of primary) {
    if (result.length >= target) break;
    if (c.type === "knowledge") {
      if (kCount >= KNOWLEDGE_DONORS_MAX) continue;
      kCount += 1;
    }
    result.push(c);
  }

  if (kCount < KNOWLEDGE_DONORS_MIN) {
    const inResult = new Set(result.map((r) => r.id));
    const extraK = pool
      .filter((c) => c.type === "knowledge" && !inResult.has(c.id))
      .sort((a, b) => b.score - a.score);
    for (const c of extraK) {
      if (kCount >= KNOWLEDGE_DONORS_MIN || result.length >= target) break;
      if (result.length >= target) {
        let worstIdx = -1;
        for (let i = result.length - 1; i >= 0; i -= 1) {
          if (result[i].type !== "knowledge") { worstIdx = i; break; }
        }
        if (worstIdx < 0) break;
        result.splice(worstIdx, 1);
      }
      result.push(c);
      kCount += 1;
    }
  }

  if (result.length < target) {
    const inResult = new Set(result.map((r) => r.id));
    for (const c of [...primary, ...pool]) {
      if (result.length >= target) break;
      if (inResult.has(c.id)) continue;
      if (c.type === "knowledge" && kCount >= KNOWLEDGE_DONORS_MAX) continue;
      result.push(c);
      inResult.add(c.id);
      if (c.type === "knowledge") kCount += 1;
    }
  }

  return result.sort((a, b) => b.score - a.score).slice(0, target);
}

export async function retrieveBundle(input: BundleInput): Promise<BundleResult> {
  const profile = await buildProfile(input.anchorId);

  const recall = await recallCore(profile);
  const fused = fuseRRF(recall, profile);
  const survived = filterDepletion(fused);
  const mmr = selectMMR(survived);
  const reranked = await rerankCore(profile.text, mmr);
  const donors = enforceKnowledgeQuota(reranked, mmr);

  const { spices, caseProofIds } = await collectSpices(profile, donors);

  const counters = {
    recall: recall.length,
    rrf: fused.length,
    depletion: survived.length,
    mmr: mmr.length,
    rerankIn: mmr.length,
    rerankOut: reranked.length,
  };

  return assembleBundle({ profile, donors, caseProofIds, spices, counters });
}

export type {
  AnchorProfile,
  BundleInput,
  BundleResult,
  ChunkType,
  Composition,
  ContextChunk,
  Counters,
  Role,
  ScoredChunk,
} from "./types/retrieval.types";