// Детерминированный прокси (тюнинг весов, НЕ judge). Чистая функция — без БД/сети.
// - typeCoverage: число различных не-anchor типов в бандле (сатурируется на 5 —
//   читать вместе с perType).
// - perType: счётчики по типам (knowledge/case/fact/best/swipe/audience).
// - nearDupSurvived: пары чанков с косинусом > DEDUP_TAU (после дедупа ≈ 0).
// - paragraphDupSurvived: пары, у которых есть общий абзац (token-Jaccard выше
//   TEXT_DEDUP_TAU) — тот шум, что judge видит, а embedding-метрика пропускает.
import { DEDUP_TAU, TEXT_DEDUP_TAU } from "../config/retrieval.config";
import { cosine } from "../lib/matching";
import { tokens } from "@/shared/lib/parse";
import type { ChunkType, ProxyMetrics, ScoredChunk } from "../types/retrieval.types";

const CHUNK_TYPES: ChunkType[] = ["knowledge", "case", "fact", "best", "swipe", "audience"];

function typeCoverage(chunks: Array<{ type: string }>): number {
  const types = new Set(chunks.map((c) => c.type).filter((t) => t !== "anchor"));
  return types.size;
}

function perType(chunks: Array<{ type: string }>): Record<ChunkType, number> {
  const out: Record<ChunkType, number> = { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 };
  for (const c of chunks) {
    if ((CHUNK_TYPES as string[]).includes(c.type)) out[c.type as ChunkType] += 1;
  }
  return out;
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

function paragraphsOf(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = new Set([...a, ...b]).size;
  return union > 0 ? inter / union : 0;
}

// Параграф-уровень: есть ли в двух чанках абзацы с token-Jaccard выше порога.
// Токены абзацев считаем один раз на чанк (кэш на прогон proxy) — без изменения семантики.
function paragraphDupSurvived(chunks: ScoredChunk[]): number {
  const paras = chunks.map((c) => paragraphsOf(c.text ?? "").map((p) => tokens(p)));
  let pairs = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    for (let j = i + 1; j < chunks.length; j += 1) {
      let dup = false;
      for (const pa of paras[i]) {
        for (const pb of paras[j]) {
          if (jaccard(pa, pb) > TEXT_DEDUP_TAU) { dup = true; break; }
        }
        if (dup) break;
      }
      if (dup) pairs += 1;
    }
  }
  return pairs;
}

export function computeProxy(
  bundleChunks: Array<{ type: string; embedding?: number[] | null; text?: string }>,
): ProxyMetrics {
  const chunks = bundleChunks as ScoredChunk[];
  return {
    typeCoverage: typeCoverage(bundleChunks),
    perType: perType(bundleChunks),
    nearDupSurvived: nearDupSurvived(chunks),
    paragraphDupSurvived: paragraphDupSurvived(chunks),
  };
}