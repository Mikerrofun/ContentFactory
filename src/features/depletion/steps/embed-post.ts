// Шаг 3 Depletion: один батч-эмбеддинг [finalBody, ...postFacts] через shared/lib/embed/.
import { config } from "@/config/env";
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { embedBatch } from "@/shared/lib/embed";
import type { EmbedBatchOptions, EmbedBatchResult, EmbedRequest } from "@/shared/lib/embed/types";
import type { StepRunFailureInfo } from "../types/depletion.types";

export interface EmbedPostResult {
  postVec: number[];
  postFactVecs: number[][];
  costEntry: StepCostEntry;
}

export interface EmbedPostDeps {
  signal?: AbortSignal;
  embed?: (texts: string[], req: EmbedRequest, opts?: EmbedBatchOptions) => Promise<EmbedBatchResult>;
}

export async function embedPostAndFacts(
  finalBody: string,
  postFacts: readonly string[],
  deps: EmbedPostDeps = {},
): Promise<EmbedPostResult> {
  const startedAt = Date.now();
  const embedFn = deps.embed ?? embedBatch;
  const inputs = [finalBody, ...postFacts];

  let totalCost = 0;
  const addCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) totalCost += c;
  };

  try {
    const res = await embedFn(
      inputs,
      {
        model: config.EMBEDDING_MODEL,
        inputType: config.EMBEDDING_INPUT_TYPE,
        dims: config.EMBEDDING_DIM,
      },
      {
        signal: deps.signal,
        onCost: addCost,
      },
    );

    if (deps.embed && totalCost === 0 && res.cost > 0) {
      addCost(res.cost);
    }

    const postVec = res.vectors[0];
    if (!postVec || postVec.length === 0) {
      throw new Error("embed_post: пустой вектор для finalBody");
    }

    return {
      postVec,
      postFactVecs: res.vectors.slice(1),
      costEntry: buildStepCostEntry({
        totalCost: Math.max(totalCost, res.cost),
        goodCost: res.cost,
        model: res.model,
        fallback: false,
        attempts: res.attempts,
        durationMs: Date.now() - startedAt,
      }),
    };
  } catch (err) {
    const info: StepRunFailureInfo = {
      attempts: 1,
      model: config.EMBEDDING_MODEL,
      costEntry: buildStepCostEntry({
        totalCost,
        goodCost: 0,
        model: config.EMBEDDING_MODEL,
        fallback: false,
        attempts: 1,
        durationMs: Date.now() - startedAt,
      }),
    };
    const wrapped = err instanceof Error ? err : new Error(String(err));
    (wrapped as Error & { depletionStepInfo?: StepRunFailureInfo }).depletionStepInfo = info;
    throw wrapped;
  }
}
