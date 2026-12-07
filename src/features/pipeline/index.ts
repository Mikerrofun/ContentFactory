// Pipeline: pillar → якорь → PipelineRun(pending) → retrieve → saveBundle → eval →
// генерация тела → генерация заголовка → persist. Корень прогона (PipelineRun) создаётся
// в начале и обновляется по шагам; артефакты (bundle/eval/post) отходят от него по FK.
// Вход: --pillar PROOF|METHOD|TRUST|HUMAN. Всегда пишет в БД. Ошибка retrieval → падаем.
import "dotenv/config";
import { prisma } from "@/features/retrieval/lib/prisma";
import { retrieveBundle } from "@/features/retrieval";
import { evalRetrieve } from "@/features/retrieval/eval";
import { runGeneration } from "@/features/generation/Generation";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { createPipelineRun, updatePipelineRun } from "./lib/pipeline-run";
import { saveRetrievalBundle } from "./lib/persist-bundle";
import type { PipelineDeps, PipelineOutput, Pillar } from "./types";
import type { GenerationResult } from "@/features/generation/BodyGeneration/types/generation.types";
import type { PipelineEvent, RunStep } from "./events";

export async function runPipeline(pillar: Pillar, deps: PipelineDeps = {}, anchorOverride?: string): Promise<PipelineOutput> {
  const pickAnchor = deps.pickAnchor ?? pickAnchorByPillar;
  const retrieve = deps.retrieve ?? retrieveBundle;
  const makeGeneration = deps.runGeneration ?? runGeneration;
  const createRun = deps.createRun ?? createPipelineRun;
  const updateRun = deps.updateRun ?? updatePipelineRun;
  const saveBundle = deps.saveBundle ?? saveRetrievalBundle;
  // Eval пишет EvalRun всегда (force), поэтому trace собираем всегда.
  const runEval = deps.eval ?? ((result, trace, pipelineRunId) => evalRetrieve(result, trace, {}, { force: true, pipelineRunId }));

  const trace = true;

  // Наблюдатель + накопление стоимости по прогону (для события done.totalCost).
  let totalCost = 0;
  let lastStep: RunStep | "run" = "run";
  const emit = (evt: PipelineEvent): void => {
    if ("cost" in evt && typeof evt.cost === "number") totalCost += evt.cost;
    deps.onEvent?.(evt);
  };

  const anchorId = anchorOverride ?? (await pickAnchor(pillar));

  // Корень прогона — до retrieval, чтобы крах оставил след (status=failed).
  const runId = await createRun({ pillar, anchorId });
  emit({ type: "run_start", runId, mode: deps.mode ?? "exact", pillar, anchorId });

  try {
    lastStep = "bundle";
    const bundle = await retrieve({ anchorId, trace });
    const topic = bundle.anchor.profile.topic;
    const format = bundle.anchor.profile.format;

    emit({
      type: "bundle",
      runId,
      context: bundle.context,
      chunks: bundle.chunks,
      composition: bundle.composition,
      counters: bundle.counters,
      proxy: bundle.proxy,
      truncated: bundle.truncated,
      trace: bundle.trace ?? null,
      cost: 0, // rerank (cohere) не трекается → «—»
    });

    // Бандл в БД (раньше не писался) + статус retrieved.
    await saveBundle(runId, bundle);
    await updateRun(runId, { status: "retrieved", topic, format });

    // EvalRun пишется в БД на каждый прогон (снимок + judge). Сбой judge не роняет pipeline.
    lastStep = "eval";
    const evaluation = (await runEval(bundle, bundle.trace ?? null, runId)) as {
      ok?: boolean;
      metrics?: { coherence: number; coverage: number; legibility: number; noise: number; composite: number } | null;
      reasoning?: Record<string, string> | null;
      judgeModel?: string | null;
      error?: string | null;
      cost?: number;
    } | null;
    emit({
      type: "eval",
      runId,
      coherence: evaluation?.metrics?.coherence ?? null,
      coverage: evaluation?.metrics?.coverage ?? null,
      legibility: evaluation?.metrics?.legibility ?? null,
      noise: evaluation?.metrics?.noise ?? null,
      composite: evaluation?.metrics?.composite ?? null,
      reasoning: evaluation?.reasoning ?? null,
      judgeModel: evaluation?.judgeModel ?? null,
      cost: evaluation?.cost ?? 0,
      error: evaluation?.error ?? null,
    });
    await updateRun(runId, { status: "evaluated" });

    // Шаг Generation (G1..G7): assemble → cleaner → multi ×3 → judge → title → persist.
    // События шагов эмитятся внутри generation через onEvent (тот же аккумулятор cost).
    const gen = await makeGeneration(
      {
        pipelineRunId: runId,
        pillar,
        anchorId,
        topic,
        format: format ?? null,
        description: topic ?? "",
        bundle,
        trace,
        evalResult: evaluation
          ? { metrics: evaluation.metrics ?? null, reasoning: evaluation.reasoning ?? null }
          : null,
      },
      { chat: deps.chat, onEvent: emit },
    );

    await updateRun(runId, { status: "generated" });

    const result: GenerationResult = {
      title: gen.title,
      body: gen.body,
      pillar,
      format: format ?? null,
      model: gen.model,
      fallback: gen.fallback,
      promptVersion: "",
      promptFiles: [],
    };

    emit({
      type: "done",
      runId,
      title: gen.title,
      body: gen.body,
      model: gen.model,
      fallback: gen.fallback,
      status: "done",
      cost: 0,
      totalCost,
    });

    return { id: gen.generatedPostId, anchorId, pillar, topic, format, result };
  } catch (e) {
    const message = (e as Error).message;
    emit({ type: "error", runId, step: lastStep, message });
    await updateRun(runId, { status: "failed", error: message });
    throw e;
  }
}

// CLI: npm run pipeline -- PROOF [anchorId]
async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const pillarArg = (args[0] ?? "").toUpperCase() as Pillar;
  if (!["PROOF", "METHOD", "TRUST", "HUMAN"].includes(pillarArg)) {
    throw new Error(`Укажи pillar: PROOF | METHOD | TRUST | HUMAN (получено: ${args[0] ?? "—"})`);
  }
  const anchorOverride = args[1];

  const out = await runPipeline(pillarArg, {}, anchorOverride);
  console.log("=== generated post ===");
  console.log(`id: ${out.id}`);
  console.log(`pillar: ${out.pillar}`);
  console.log(`anchorId: ${out.anchorId}`);
  console.log(`topic: ${out.topic ?? "—"}`);
  console.log(`format: ${out.format ?? "—"}`);
  console.log("");
  console.log(`ЗАГОЛОВОК: ${out.result.title}`);
  console.log("");
  console.log(out.result.body);
  console.log("=== meta ===");
  console.log(JSON.stringify({
    model: out.result.model,
    fallback: out.result.fallback,
    promptVersion: out.result.promptVersion,
  }, null, 2));
}

if (process.argv[1] && process.argv[1].endsWith("index.ts")) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}

export * from "./types";
