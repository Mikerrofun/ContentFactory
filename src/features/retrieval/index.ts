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
import type { BundleInput, BundleResult, ScoredChunk } from "./types/retrieval.types";
import type { Trace, TraceStage } from "./eval/types";

// Trace-снимок стадии: только id/type/score из уже готового массива (ничего не пересчитываем).
const snap = (stage: TraceStage, items: ScoredChunk[]): Trace[number] => ({
  stage,
  items: items.map((c) => ({ id: c.id, type: c.type, score: c.score })),
});

// DI для тестов (мок шагов без БД/сети). В проде не передаётся — берутся реальные шаги.
export interface RetrieveDeps {
  buildProfile?: typeof buildProfile;
  recallCore?: typeof recallCore;
  fuseRRF?: typeof fuseRRF;
  filterDepletion?: typeof filterDepletion;
  selectMMR?: typeof selectMMR;
  rerankCore?: typeof rerankCore;
  collectSpices?: typeof collectSpices;
}

export async function retrieveBundle(input: BundleInput, deps: RetrieveDeps = {}): Promise<BundleResult> {
  const profile = await (deps.buildProfile ?? buildProfile)(input.anchorId);

  const recall = await (deps.recallCore ?? recallCore)(profile);
  const fused = (deps.fuseRRF ?? fuseRRF)(recall, profile);
  const survived = (deps.filterDepletion ?? filterDepletion)(fused);
  const mmr = (deps.selectMMR ?? selectMMR)(survived);
  const reranked = await (deps.rerankCore ?? rerankCore)(profile.text, mmr);

  // Честный RRF уже уравнял case/knowledge → просто берём топ-CORE_DONORS по скору.
  const donors = reranked.slice(0, CORE_DONORS);

  const { spices, caseProofIds } = await (deps.collectSpices ?? collectSpices)(profile, donors);

  const counters = {
    recall: recall.length,
    rrf: fused.length,
    depletion: survived.length,
    mmr: mmr.length,
    rerankIn: mmr.length,
    rerankOut: reranked.length,
  };

  const result = assembleBundle({ profile, donors, caseProofIds, spices, counters });

  // Trace независим от eval: собирается по флагу (EVAL_KIT_ENABLED → input.trace).
  if (input.trace) {
    result.trace = [
      snap("recall", recall),
      snap("rrf", fused),
      snap("depletion", survived),
      snap("mmr", mmr),
      snap("rerankOut", reranked),
    ];
  }

  return result;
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
export type { Trace, TraceItem, TraceStage, TraceStageSnapshot } from "./eval/types";