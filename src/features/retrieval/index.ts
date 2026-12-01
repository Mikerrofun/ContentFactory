// Оркестратор retrieval (v6): profile → recallCore → recallSpices → union → dedup →
// depletion → gate → mmr(+audience) → rerank(core+best/swipe) → assemble.
// Знает порядок шагов; шаги друг друга не импортируют. Считает ProxyMetrics → BundleResult.proxy.
import { RECALL_GATE } from "./config/retrieval.config";
import { rel } from "./lib/rrf";
import { assembleBundle } from "./steps/assemble/assemble";
import { dedup } from "./steps/dedup/dedup";
import { filterDepletion } from "./steps/depletion/depletion";
import { selectMMR } from "./steps/mmr/mmr";
import { buildProfile } from "./steps/profile/profile";
import { recallCore } from "./steps/recall/recall";
import { rerankCore } from "./steps/rerank/rerank";
import { collectSpices } from "./steps/spices/spices";
import { computeProxy } from "./eval/proxy";
import type { BundleInput, BundleResult, ScoredChunk } from "./types/retrieval.types";
import type { Trace, TraceStage } from "./eval/types";

// Trace-снимок стадии: только id/type/score из уже готового массива (ничего не пересчитываем).
const snap = (stage: TraceStage, items: ScoredChunk[]): Trace[number] => ({
  stage,
  items: items.map((c) => ({ id: c.id, type: c.type, score: c.score })),
});

// DI для тестов (мок шагов без БД/сети). В проде не передаётся — берутся реальные шаги.
export interface RetrieveDeps {
  buildProfile?: typeof buildProfile;
  recallCore?: typeof recallCore;
  collectSpices?: typeof collectSpices;
  dedup?: typeof dedup;
  filterDepletion?: typeof filterDepletion;
  selectMMR?: typeof selectMMR;
  rerankCore?: typeof rerankCore;
}

export async function retrieveBundle(input: BundleInput, deps: RetrieveDeps = {}): Promise<BundleResult> {
  const profile = await (deps.buildProfile ?? buildProfile)(input.anchorId);

  // 1. CORE recall (chunk ∪ fact).
  const core = await (deps.recallCore ?? recallCore)(profile);
  // 2. SPICES recall (кандидаты в общий пул).
  const spices = await (deps.collectSpices ?? collectSpices)(profile);

  // 3. UNION — один список.
  const union = [...core, ...spices];
  // 4. CROSS-DEDUP.
  const deduped = (deps.dedup ?? dedup)(union);
  // 5. DEPLETION + GATE (единый порог на rel — семантика, не на бленде).
  const survived = (deps.filterDepletion ?? filterDepletion)(deduped);
  const gated = survived.filter((c) => c.type !== "audience" && rel(profile, c) >= RECALL_GATE);
  // audience — вне гейта (нет вектора), добавляем обратно.
  const afterGate = [...gated, ...survived.filter((c) => c.type === "audience")];
  // 6. MMR (по embedding-пулу; audience добавляется после MMR внутри шага).
  const mmr = (deps.selectMMR ?? selectMMR)(afterGate, profile);
  // 7. RERANK (core + best/swipe, slot-preserving).
  const reranked = await (deps.rerankCore ?? rerankCore)(profile.text, mmr);

  // 8. CAP → ASSEMBLE. Ядро/специи берём из ВЫЖИВШЕГО пула (после всех фильтров),
  // иначе отфильтрованное ядро (dedup/gate/depletion/MMR) утечёт в бандл.
  const donors = reranked.filter((c) => c.type === "knowledge" || c.type === "case");
  const spicePool = reranked.filter((c) => c.type !== "knowledge" && c.type !== "case");
  const counters = {
    recallCore: core.length,
    recallSpices: spices.length,
    union: union.length,
    dedup: deduped.length,
    gate: gated.length,
    mmr: mmr.length,
    rerankOut: reranked.length,
  };

  // Proxy — по финальному пулу (core и типы из одного набора, без смещения).
  const proxy = computeProxy(profile, donors, reranked);
  const result: BundleResult = { ...assembleBundle({ profile, donors, spices: spicePool, counters }), proxy };

  // Trace независим от eval: собирается по флагу (EVAL_KIT_ENABLED → input.trace).
  if (input.trace) {
    result.trace = [
      snap("recallCore", core),
      snap("recallSpices", spices),
      snap("union", union),
      snap("dedup", deduped),
      snap("gate", afterGate),
      snap("mmr", mmr),
      snap("rerank", reranked),
      snap("cap", result.chunks as unknown as ScoredChunk[]),
    ];
  }

  return result;
}

export type {
  AnchorProfile,
  BundleInput,
  BundleResult,
  ChunkType,
  Composition,
  ContextChunk,
  Counters,
  ProxyMetrics,
  Role,
  ScoredChunk,
} from "./types/retrieval.types";
export type { Trace, TraceItem, TraceStage, TraceStageSnapshot } from "./eval/types";