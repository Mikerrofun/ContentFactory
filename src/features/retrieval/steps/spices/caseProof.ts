// case_proof: 2-3 из доноров (type=case) по пересечению fearClosed с якорем.
import { CASE_PROOF_MAX } from "../../config/retrieval.config";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

export function selectCaseProof(profile: AnchorProfile, donors: ScoredChunk[]): string[] {
  const anchorFear = new Set(profile.fearClosed);
  return donors
    .filter((d) => d.type === "case")
    .map((d) => {
      const b = new Set(d.fearClosed ?? []);
      let inter = 0;
      for (const x of anchorFear) if (b.has(x)) inter += 1;
      return { id: d.id, overlap: inter };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, CASE_PROOF_MAX)
    .map((x) => x.id);
}