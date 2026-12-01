// Детерминированный прокси (тюнинг весов, НЕ judge). Чистая функция — без БД/сети.
// - factCoverage: доля anchor.facts, чей factEmbedding матчится (cos > τ) хоть одним core-чанком.
// - typeCoverage: число различных не-anchor типов в бандле.
// - nearDupSurvived: сколько пар > DEDUP_TAU осталось в бандле (после дедупа ≈ 0).
import { DEDUP_TAU } from "../config/retrieval.config";
import { cosine } from "../lib/matching";
import type { AnchorProfile, ProxyMetrics, ScoredChunk } from "../types/retrieval.types";

const FACT_MATCH_TAU = 0.6; // порог «факт покрыт»

// core-чанки с factEmbeddings (ядро knowledge/case).
function factCoverage(anchor: AnchorProfile, core: ScoredChunk[]): number {
  const anchorFacts = anchor.factEmbeddings;
  if (!anchorFacts || anchorFacts.length === 0) return 1; // нет фактов у якоря → покрыты тривиально
  const coreFacts = core.flatMap((c) => c.factEmbeddings ?? []);
  if (coreFacts.length === 0) return 0;
  let covered = 0;
  for (const af of anchorFacts) {
    if (coreFacts.some((cf) => cosine(af, cf) > FACT_MATCH_TAU)) covered += 1;
  }
  return covered / anchorFacts.length;
}

function typeCoverage(chunks: Array<{ type: string }>): number {
  const types = new Set(chunks.map((c) => c.type).filter((t) => t !== "anchor"));
  return types.size;
}

// Пары с вектором > DEDUP_TAU (chunkEmbedding). audience без вектора — пропускаем.
function nearDupSurvived(chunks: ScoredChunk[]): number {
  let pairs = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    for (let j = i + 1; j < chunks.length; j += 1) {
      const a = chunks[i];
      const b = chunks[j];
      if (!a.embedding || !b.embedding) continue;
      if (cosine(a.embedding, b.embedding) > DEDUP_TAU) pairs += 1;
    }
  }
  return pairs;
}

export function computeProxy(
  anchor: AnchorProfile,
  core: ScoredChunk[],
  bundleChunks: Array<{ type: string; embedding?: number[] | null }>,
): ProxyMetrics {
  return {
    factCoverage: factCoverage(anchor, core),
    typeCoverage: typeCoverage(bundleChunks),
    nearDupSurvived: nearDupSurvived(bundleChunks as ScoredChunk[]),
  };
}