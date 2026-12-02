// Детерминированный прокси (тюнинг весов, НЕ judge). Чистая функция — без БД/сети.
// - typeCoverage: число различных не-anchor типов в бандле.
// - nearDupSurvived: сколько пар > DEDUP_TAU осталось в бандле (после дедупа ≈ 0).
import { DEDUP_TAU } from "../config/retrieval.config";
import { cosine } from "../lib/matching";
import type { ProxyMetrics, ScoredChunk } from "../types/retrieval.types";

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
  bundleChunks: Array<{ type: string; embedding?: number[] | null }>,
): ProxyMetrics {
  return {
    typeCoverage: typeCoverage(bundleChunks),
    nearDupSurvived: nearDupSurvived(bundleChunks as ScoredChunk[]),
  };
}