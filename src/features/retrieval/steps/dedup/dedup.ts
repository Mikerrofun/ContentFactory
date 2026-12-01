// Шаг 4. Кросс-дедуп (три РАЗДЕЛЬНЫХ канала):
//  - Канал 1: chunkEmbedding↔chunkEmbedding (косинус) между всеми парами с вектором.
//  - Канал 2: factEmbeddings↔factEmbeddings (max-косинус по парам фактов) только knowledge↔knowledge.
//  - Канал 3: token-Jaccard текста (вербатим-абзацы) — ловит почти дословные копии.
// Пары > τ → оставляем одну (высший score). audience — вне дедупа (нет вектора).
import { DEDUP_TAU, TEXT_DEDUP_TAU } from "../../config/retrieval.config";
import { cosine } from "../../lib/matching";
import type { ScoredChunk } from "../../types/retrieval.types";

function isAudience(c: ScoredChunk): boolean {
  return c.type === "audience";
}

// Канал 1: chunkEmbedding. audience пропускаем.
function chunkDup(a: ScoredChunk, b: ScoredChunk): boolean {
  if (isAudience(a) || isAudience(b)) return false;
  if (!a.embedding || !b.embedding) return false;
  return cosine(a.embedding, b.embedding) > DEDUP_TAU;
}

// Канал 2: factEmbeddings (только если оба несут факты — на практике knowledge↔knowledge).
function factDup(a: ScoredChunk, b: ScoredChunk): boolean {
  const fa = a.factEmbeddings;
  const fb = b.factEmbeddings;
  if (!fa || !fb || fa.length === 0 || fb.length === 0) return false;
  let best = 0;
  for (const x of fa) for (const y of fb) best = Math.max(best, cosine(x, y));
  return best > DEDUP_TAU;
}

// Токены текста (unicode-буквы/цифры, lower).
function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

// Канал 3: token-Jaccard (вербатим-абзацы). audience пропускаем.
function textDup(a: ScoredChunk, b: ScoredChunk): boolean {
  if (isAudience(a) || isAudience(b)) return false;
  const ta = tokens(a.text);
  const tb = tokens(b.text);
  if (ta.size === 0 || tb.size === 0) return false;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = new Set([...ta, ...tb]).size;
  return union > 0 && inter / union > TEXT_DEDUP_TAU;
}

export function dedup(cands: ScoredChunk[]): ScoredChunk[] {
  const kept: ScoredChunk[] = [];
  for (const c of cands) {
    const dup = kept.find((k) => chunkDup(c, k) || factDup(c, k) || textDup(c, k));
    if (!dup) {
      kept.push(c);
    } else if (c.score > dup.score) {
      // заменяем на более сильный
      kept[kept.indexOf(dup)] = c;
    }
  }
  return kept;
}