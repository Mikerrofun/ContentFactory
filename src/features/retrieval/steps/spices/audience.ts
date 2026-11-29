// Специя audience (язык/узнавание): без вектора и без rerank — fearType/дефолт.
import { AUDIENCE_DEFAULT_LIMIT, DEFAULT_FEAR, SPICE_CAPS } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";
import { makeChunk } from "./common";

interface AudienceRow {
  id: string;
  text: string;
  fearType: number | null;
  phrase: string | null;
  emotion: string | null;
}

export async function selectAudience(profile: AnchorProfile): Promise<ScoredChunk[]> {
  const rows = await prisma.$queryRaw<AudienceRow[]>`
    SELECT id, text, "fearType", phrase, emotion FROM "Chunk" WHERE type = 'audience'
  `;
  const all = rows.map((r) => makeChunk({ id: r.id, type: "audience", text: r.text, fearType: r.fearType, phrase: r.phrase, emotion: r.emotion }));
  const mainFear = profile.fearClosed[0] ?? DEFAULT_FEAR;
  const matching = all.filter((c) => c.fearType === mainFear);
  const cap = SPICE_CAPS.audience;

  if (matching.length > 0) return matching.slice(0, cap.target).map((c) => ({ ...c, score: 1 }));
  return all.slice(0, AUDIENCE_DEFAULT_LIMIT).map((c) => ({ ...c, score: 0.5 }));
}