// Оркестратор специй: best/swipe/fact — recall+chunkSim+score; audience — emotion/fear.
// Отдаёт плоский список кандидатов в общий пул (cap/rerank/дедуп — на общих шагах).
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { selectBest } from "./best";
import { selectSwipe } from "./swipe";
import { selectFact } from "./fact";
import { selectAudience } from "./audience";

export async function collectSpices(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const [best, swipe, fact, audience] = await Promise.all([
    selectBest(profile),
    selectSwipe(profile),
    selectFact(profile),
    selectAudience(profile),
  ]);
  return [...best, ...swipe, ...fact, ...audience];
}