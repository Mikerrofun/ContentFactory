// Чистые per-type скоры специй (без БД) — для тестов и переиспользования.
import { SPICE_WEIGHTS } from "../../config/retrieval.config";
import { markerOverlap, matchFormat, matchPillar, matchScheme, matchTopic } from "../../lib/matching";
import type { AnchorProfile, ScoredChunk } from "../../types/retrieval.types";

export function scoreBest(profile: AnchorProfile, c: ScoredChunk): number {
  const w = SPICE_WEIGHTS.best;
  return (
    w.pillar * matchPillar(profile, c) +
    w.scheme * matchScheme(profile, c) +
    w.markers * markerOverlap(profile.markers, c.markers) +
    w.topic * matchTopic(profile, c)
  );
}

export function scoreSwipe(profile: AnchorProfile, c: ScoredChunk): number {
  const w = SPICE_WEIGHTS.swipe;
  return w.pillar * matchPillar(profile, c) + w.format * matchFormat(profile, c);
}

// Тема кандидата упоминается в allowedContext → 1, иначе 0.
export function contextTopicMatch(topic: string | null, allowedContext: string | null): number {
  if (!topic || !allowedContext) return 0;
  const hay = allowedContext.toLowerCase();
  return topic.toLowerCase().split(/\s+/).filter(Boolean).some((t) => hay.includes(t)) ? 1 : 0;
}

// forbidden, конфликтующий с темой якоря → штраф 1.
export function forbiddenPenalty(topic: string | null, forbidden: string[] | null): number {
  const t = topic?.toLowerCase() ?? "";
  return t && (forbidden ?? []).some((f) => f.toLowerCase().includes(t)) ? 1 : 0;
}

export function scoreFact(profile: AnchorProfile, c: ScoredChunk): number {
  return matchPillar(profile, c) + contextTopicMatch(profile.topic, c.allowedContext) - forbiddenPenalty(profile.topic, c.forbidden);
}