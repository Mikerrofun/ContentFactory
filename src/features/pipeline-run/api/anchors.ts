// Загрузка якорей (case/knowledge) для лаунчера: GET /api/anchors.
import type { AnchorsByPillar, Pillar } from "../model/types";

const EMPTY: AnchorsByPillar = { PROOF: [], METHOD: [], TRUST: [], HUMAN: [] };

export async function fetchAnchors(): Promise<AnchorsByPillar> {
  try {
    const res = await fetch("/api/anchors", { cache: "no-store" });
    if (!res.ok) return EMPTY;
    const json = (await res.json()) as { pillars?: Partial<AnchorsByPillar> };
    const p = json.pillars ?? {};
    return {
      PROOF: p.PROOF ?? [],
      METHOD: p.METHOD ?? [],
      TRUST: p.TRUST ?? [],
      HUMAN: p.HUMAN ?? [],
    } as AnchorsByPillar;
  } catch {
    return EMPTY;
  }
}

export type { Pillar };