// Специя audience (язык/узнавание): без вектора. Выбор по emotion (есть у всех) + fearType (если есть).
// rel = emotionMatch (+ fearMatch только если у якоря есть fearType); ГАРД: fearType==null → rel=emotionMatch.
import { AUDIENCE_DEFAULT_LIMIT, DEFAULT_FEAR, SPICE_CAPS } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";
import { blendScore, fresh, prior } from "../../lib/rrf";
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
  const all = rows.map((r) =>
    makeChunk({ id: r.id, type: "audience", text: r.text, fearType: r.fearType, phrase: r.phrase, emotion: r.emotion }),
  );

  const emo = profile.emotion;
  const fear = profile.fearClosed[0] ?? DEFAULT_FEAR;
  const hasFearType = profile.fearClosed.length > 0;

  const scored = all
    .map((c) => {
      const emotionMatch = emo && c.emotion === emo ? 1 : 0;
      // ГАРД: fearType==null (у якоря нет страха) → rel = emotionMatch (не делим на 2).
      const rel = hasFearType ? (emotionMatch + (c.fearType === fear ? 1 : 0)) / 2 : emotionMatch;
      const score = blendScore(rel, prior(profile, c), fresh(c));
      return { ...c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) return scored.slice(0, SPICE_CAPS.audience);
  // ничего не совпало → маленький дефолтный набор
  return all.slice(0, AUDIENCE_DEFAULT_LIMIT).map((c) => ({ ...c, score: 0 }));
}