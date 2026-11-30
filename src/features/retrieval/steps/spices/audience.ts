// Специя audience (язык/узнавание): без вектора/скора. Выбор по emotion (есть у всех) + fearType (если есть).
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

  const emo = profile.emotion;
  const fear = profile.fearClosed[0] ?? DEFAULT_FEAR;
  const scored = all
    .map((c) => ({ c, s: (emo && c.emotion === emo ? 1 : 0) + (c.fearType === fear ? 1 : 0) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => ({ ...x.c, score: x.s }));

  if (scored.length > 0) return scored.slice(0, SPICE_CAPS.audience);
  // ничего не совпало → маленький дефолтный набор
  return all.slice(0, AUDIENCE_DEFAULT_LIMIT).map((c) => ({ ...c, score: 0 }));
}