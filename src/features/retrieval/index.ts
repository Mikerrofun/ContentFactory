// Оркестратор retrieval: знает порядок шагов, шаги друг друга не импортируют.
import { CORE_DONORS } from "./config/retrieval.config";
import { assembleBundle } from "./steps/assemble/assemble";
import { filterDepletion } from "./steps/depletion/depletion";
import { fuseRRF } from "./steps/fusion/fusion";
import { selectMMR } from "./steps/mmr/mmr";
import { buildProfile } from "./steps/profile/profile";
import { recallCore } from "./steps/recall/recall";
import { rerankCore } from "./steps/rerank/rerank";
import { collectSpices } from "./steps/spices/spices";
import type { BundleInput, BundleResult } from "./types/retrieval.types";

export async function retrieveBundle(input: BundleInput): Promise<BundleResult> {
  const profile = await buildProfile(input.anchorId);

  const recall = await recallCore(profile);
  const fused = fuseRRF(recall, profile);
  const survived = filterDepletion(fused);
  const mmr = selectMMR(survived);
  const reranked = await rerankCore(profile.text, mmr);

  // Честный RRF уже уравнял case/knowledge → просто берём топ-CORE_DONORS по скору.
  const donors = reranked.slice(0, CORE_DONORS);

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