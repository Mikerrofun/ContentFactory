// Шаг 6 (оркестратор). Специи: best/swipe/fact — recall+blend+общий rerank; audience — fear/дефолт.
// Плюс case_proof: 2-3 из доноров. Детали по типам — в best/swipe/fact/audience/caseProof.ts.
import { SPICE_SEMANTIC } from "../../config/retrieval.config";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { selectBest } from "./best";
import { selectSwipe } from "./swipe";
import { selectFact } from "./fact";
import { selectAudience } from "./audience";
import { selectCaseProof } from "./caseProof";
import { rerankSpices, takeTop, type SemanticType } from "./common";
import type { SpicesResult } from "./spices.types";

export async function collectSpices(profile: AnchorProfile, donors: ScoredChunk[]): Promise<SpicesResult> {
  const [best, swipe, fact, audience] = await Promise.all([
    selectBest(profile),
    selectSwipe(profile),
    selectFact(profile),
    selectAudience(profile),
  ]);

  const lists: Record<SemanticType, ScoredChunk[]> = { best, swipe, fact };
  await rerankSpices(profile, lists);

  return {
    spices: [
      ...takeTop(lists.best, SPICE_SEMANTIC.rerankOut.best),
      ...takeTop(lists.swipe, SPICE_SEMANTIC.rerankOut.swipe),
      ...takeTop(lists.fact, SPICE_SEMANTIC.rerankOut.fact),
      ...audience,
    ],
    caseProofIds: selectCaseProof(profile, donors),
  };
}