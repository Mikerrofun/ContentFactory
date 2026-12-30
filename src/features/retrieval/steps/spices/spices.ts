// Оркестратор специй: best/swipe/fact — recall+chunkSim+score; audience — emotion/fear.
// Отдаёт плоский список кандидатов в общий пул (cap/rerank/дедуп — на общих шагах).
import type { AnchorProfile, DepletionOverlay, ScoredChunk } from "../../types/retrieval.types";
import { selectBest } from "./best";
import { selectSwipe } from "./swipe";
import { selectFact } from "./fact";
import { selectAudience } from "./audience";

export async function collectSpices(
  profile: AnchorProfile,
  opts?: { depletionOverlay?: DepletionOverlay },
): Promise<ScoredChunk[]> {
  const excludeIds = opts?.depletionOverlay ? [...opts.depletionOverlay.cooldownSpiceIds] : undefined;
  const spiceOpts = excludeIds && excludeIds.length > 0 ? { excludeIds } : undefined;
  const [best, swipe, fact, audience] = await Promise.all([
    selectBest(profile),
    selectSwipe(profile, spiceOpts),
    selectFact(profile, spiceOpts),
    selectAudience(profile),
  ]);
  return [...best, ...swipe, ...fact, ...audience];
}