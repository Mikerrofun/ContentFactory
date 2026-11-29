import type { ScoredChunk } from "../../types/retrieval.types";

export interface SpicesResult {
  spices: ScoredChunk[];
  caseProofIds: string[];
}