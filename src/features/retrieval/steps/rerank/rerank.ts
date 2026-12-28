// Шаг 7. Rerank — ТОЛЬКО ядро (knowledge/case): slot-preserving + вето 0.25.
// Якорь — запрос, сам не ранжируется; best/swipe — без rerank (их задача — «как»,
// а не «о чём»: тематический cross-encoder по тексту якоря для них невалиден,
// все получали < порога и слой стиля ложился целиком; перезапись score дополнительно
// стирала prior/fresh/бонус S-схемы из scoreSpice). fact/audience — без rerank.
// Контракт сортировки: выход модели сортируем по index (иногда hits не по порядку).
// Право вето (п.6): relevanceScore ниже RERANK_MIN_SCORE → кандидат ядра выбрасывается
// без backfill (бандл может стать меньше — убираем мусор, не объём).
// Fallback по цепочке моделей и провайдерам; полный сбой → degrade на исходный MMR-порядок
// (кроме внешней отмены signal.aborted — она пробрасывается наверх).
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { RERANK } from "../../config/models.config";
import { RERANK_DOC_CHARS, RERANK_ENABLED, RERANK_MIN_SCORE, RERANK_OUT } from "../../config/retrieval.config";
import { rerank } from "../../lib/rerank";
import { withRetry } from "../../lib/retry";
import type { RerankErrorMeta, ScoredChunk } from "../../types/retrieval.types";

export interface RerankDeps {
  enabled?: boolean;
  rerankFn?: typeof rerank;
  // Порог вето; по умолчанию RERANK_MIN_SCORE из конфига.
  minScore?: number;
  models?: readonly string[];
  maxAttemptsPerModel?: number;
  timeoutMs?: number;
  retryBackoffMs?: number;
  signal?: AbortSignal;
}

export interface RerankCoreResult {
  chunks: ScoredChunk[];
  rerankCost?: StepCostEntry;
  rerankError?: RerankErrorMeta;
}

// Типы, участвующие в rerank (только ядро). Остальные (best/swipe/fact/audience) остаются на местах.
const RERANK_TYPES = new Set<ScoredChunk["type"]>(["knowledge", "case"]);
function isReranked(c: ScoredChunk): boolean {
  return RERANK_TYPES.has(c.type);
}

export async function rerankCore(
  anchorText: string,
  cands: ScoredChunk[],
  deps: RerankDeps = {},
): Promise<RerankCoreResult> {
  const enabled = deps.enabled ?? RERANK_ENABLED;
  const rerankFn = deps.rerankFn ?? rerank;
  const minScore = deps.minScore ?? RERANK_MIN_SCORE;
  const models = deps.models && deps.models.length > 0 ? deps.models : RERANK.models;
  const maxAttemptsPerModel = deps.maxAttemptsPerModel ?? RERANK.maxAttemptsPerModel;

  const targets: ScoredChunk[] = [];
  cands.forEach((c) => {
    if (isReranked(c)) {
      targets.push(c);
    }
  });
  if (!enabled || targets.length === 0) return { chunks: cands };

  const documents = targets.map((c) => c.text.slice(0, RERANK_DOC_CHARS));
  const topN = Math.min(targets.length, RERANK_OUT);
  const startedAt = Date.now();
  let totalCost = 0;
  let totalAttempts = 0;
  let lastError: Error | null = null;
  let lastModel: string | null = null;
  let lastFallback = false;

  const addCost = (c: number) => {
    if (Number.isFinite(c) && c > 0) totalCost += c;
  };

  for (let i = 0; i < models.length; i += 1) {
    if (deps.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const targetModel = models[i];
    const isFallback = i > 0;
    const meta = RERANK.modelsMeta[targetModel];
    lastModel = targetModel;
    lastFallback = isFallback;

    try {
      const res = await withRetry(
        async () => {
          totalAttempts += 1;
          let attemptOnCostCalled = false;
          const r = await rerankFn({
            query: anchorText,
            documents,
            topN,
            model: targetModel,
            provider: meta?.provider,
            pricing: meta?.pricing,
            signal: deps.signal,
            timeoutMs: deps.timeoutMs,
            onCost: (c) => {
              attemptOnCostCalled = true;
              addCost(c);
            },
          });
          // Для моков/кастомных реализаций, не вызывающих onCost, учитываем cost один раз.
          if (!attemptOnCostCalled && typeof r.cost === "number" && r.cost > 0) {
            addCost(r.cost);
          }
          return r;
        },
        { attempts: maxAttemptsPerModel, backoffMs: deps.retryBackoffMs, signal: deps.signal },
      );

      // Сортируем выход по index (модель может вернуть hits не по порядку).
      const sortedHits = [...res.hits].sort((a, b) => a.index - b.index);
      const byIndex = new Map(sortedHits.map((h) => [h.index, h.relevanceScore]));
      // Вето (п.6): выживают только scored >= minScore, отсортированные по relevance.
      // Кандидаты без hit в ответе модели (topN < targets) не ветируются — идут следом
      // в исходном порядке со старым score (прежнее поведение degrade).
      const scoredAll = targets.map((c, idx) => ({ c, s: byIndex.get(idx) }));
      const survived = scoredAll
        .filter((x): x is { c: ScoredChunk; s: number } => x.s !== undefined && x.s >= minScore)
        .sort((a, b) => b.s - a.s)
        .map(({ c, s }) => ({ ...c, score: s }));
      const missing = scoredAll.filter((x) => x.s === undefined).map((x) => x.c);
      const queue = [...survived, ...missing];

      // Slot-preserving среди выживших: заполняем слоты reranked-кандидатов по порядку,
      // отброшенные вето слоты исчезают (без backfill), fact/audience — на своих местах
      // относительно друг друга.
      const out: ScoredChunk[] = [];
      let take = 0;
      for (const c of cands) {
        if (!isReranked(c)) {
          out.push(c);
        } else if (take < queue.length) {
          out.push(queue[take]);
          take += 1;
        }
      }

      const goodCost = typeof res.cost === "number" && Number.isFinite(res.cost) && res.cost > 0 ? res.cost : 0;
      const rerankCost = buildStepCostEntry({
        totalCost: Math.max(totalCost, goodCost),
        goodCost,
        model: res.model || targetModel,
        fallback: isFallback,
        attempts: totalAttempts,
        durationMs: Date.now() - startedAt,
      });

      return { chunks: out, rerankCost };
    } catch (e) {
      if (deps.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      lastError = e instanceof Error ? e : new Error(String(e));
      console.warn(`[rerank] модель ${targetModel} недоступна: ${lastError.message}`);
    }
  }

  const err = lastError ?? new Error("rerank: все модели недоступны");
  console.error(`[rerank] degrade на MMR-порядок: ${err.message}`);
  const rerankCost = buildStepCostEntry({
    totalCost,
    goodCost: 0,
    model: lastModel,
    fallback: lastFallback,
    attempts: totalAttempts,
    durationMs: Date.now() - startedAt,
  });
  return {
    chunks: cands,
    rerankCost,
    rerankError: {
      error: err,
      message: err.message,
      attempts: totalAttempts,
      model: lastModel,
    },
  };
}
