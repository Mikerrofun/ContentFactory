// Оркестратор прогона: PipelineRun → retrieve → eval → Generation.
import "dotenv/config";
import { prisma } from "@/features/retrieval/lib/prisma";
import { retrieveBundle } from "@/features/retrieval";
import { evalRetrieve } from "@/features/retrieval/eval";
import { runGeneration } from "@/features/generation/Generation";
import { runValidation } from "@/features/validation/Validation";
import { runRegeneration } from "@/features/regeneration";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { createPipelineRun, recordPipelineRunCost, updatePipelineRun } from "./lib/pipeline-run";
import { saveRetrievalBundle } from "./lib/persist-bundle";
import { toEvalContext } from "./types";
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
  const doValidation = deps.runValidation ?? runValidation;
  const doRegeneration = deps.runRegeneration ?? runRegeneration;
  const recordCost = deps.recordCost ?? recordPipelineRunCost;
  // Eval всегда пишет EvalRun (force) — trace нужен всегда.
  const runEval = deps.eval ?? ((result, trace, pipelineRunId) => evalRetrieve(result, trace, {}, { force: true, pipelineRunId }));

  const trace = true;

  let lastStep: RunStep | "run" = "run";
  const emit = (evt: PipelineEvent): void => {
    deps.onEvent?.(evt);
  };

  const anchorId = anchorOverride ?? (await pickAnchor(pillar));

  // PipelineRun до retrieval — крах оставит failed-след.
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
    });


    await saveBundle(runId, bundle);
    await updateRun(runId, { status: "retrieved", topic, format });

    // Строго по шагам: eval завершается (событие/цена/статус) до старта генерации.
    lastStep = "eval";
    const evaluation = await runEval(bundle, bundle.trace ?? null, runId);
    if (typeof evaluation?.cost === "number") await recordCost(runId, "eval", evaluation.cost);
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
      error: evaluation?.error ?? null,
    });
    await updateRun(runId, { status: "evaluated" });

    // Fail-fast без EvalKit: cleaner чистит бандл по заключению eval — без него генерация
    // не стартует (цена eval уже записана выше, run упадёт в failed существующим catch).
    const evalContext = toEvalContext(evaluation);
    if (!evalContext) {
      throw new Error(`eval: нет EvalKit-контекста для cleaner (ok=${evaluation?.ok ?? "null"}, error=${evaluation?.error ?? "—"})`);
    }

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
        evalContext,
      },
      { chat: deps.chat, onEvent: emit, recordCost: (step, cost) => recordCost(runId, step, cost) },
    );

    await updateRun(runId, { status: "generated" });

    // Shadow-валидация после G7: аддитивно, в собственном try/catch — падение аналитика
    // (LLM/JSON/БД) никогда не теряет сгенерированный пост и не помечает прогон failed.
    let validation: import("@/features/validation/Validation/types/validation-flow.types").RunValidationOutput | undefined;
    try {
      validation = await doValidation(
        {
          text: gen.body,
          title: gen.title,
          pillar,
          topic: topic ?? null,
          format: format ?? null,
          generatedPostId: gen.generatedPostId,
          pipelineRunId: runId,
          bundleContext: bundle.context,
        },
        {
          chat: deps.chat,
          recordCost: (step, cost) => recordCost(runId, step, cost),
          onEvent: emit,
        },
      );
      if (validation.error) {
        // Событие validated уже эмитнул оркестратор валидации — pipeline только логирует.
        console.warn(`[pipeline] валидация завершилась с ошибкой (Shadow): ${validation.error}`);
      }
    } catch (ve) {
      const message = (ve as Error).message;
      console.error(`[pipeline] Shadow-валидация упала (пост сохранён): ${message}`);
      emit({ type: "validated", runId, model: null, hasPassport: false, error: message });
      validation = { validationRunId: null, passport: null, metrics: null, model: null, cost: 0, error: message, checks: [], verdict: null };
    }

    // Перегенерация после валидации (1 проход): в отдельном try/catch — сбой не теряет
    // сгенерированный пост G7 и результаты валидации.
    let regeneration: import("@/features/regeneration/types/regeneration.types").RunRegenerationOutput | undefined;
    if (validation && !validation.error && validation.summary) {
      try {
        regeneration = await doRegeneration(
          {
            pipelineRunId: runId,
            pillar,
            topic: topic ?? null,
            format: format ?? null,
            oldText: gen.body,
            verdict: validation.verdict,
            summary: validation.summary,
            bundleContext: bundle.context,
          },
          { chat: deps.chat },
        );
        await recordCost(runId, "regeneration", regeneration.cost);
        emit({
          type: "regenerated",
          runId,
          status: regeneration.status,
          mode: regeneration.mode,
          model: regeneration.model,
          hasText: Boolean(regeneration.regeneratedText?.trim()),
          error: regeneration.error,
        });
        if (regeneration.error) {
          console.warn(`[pipeline] перегенерация завершилась с ошибкой: ${regeneration.error}`);
        }
      } catch (re) {
        const message = (re as Error).message;
        console.error(`[pipeline] перегенерация упала (пост и валидация сохранены): ${message}`);
        emit({
          type: "regenerated",
          runId,
          status: "failed",
          mode: null,
          model: null,
          hasText: false,
          error: message,
        });
        regeneration = {
          regenerationRunId: null,
          status: "failed",
          mode: null,
          usedFullBundle: false,
          oldText: gen.body,
          regeneratedText: null,
          diff: null,
          inputIssues: validation.summary.issues,
          bestExampleIds: [],
          model: null,
          promptVersion: null,
          cost: 0,
          attempts: 0,
          error: message,
        };
      }
    }

    // GeneratedPost.body в БД остаётся неизменным артефактом G7; в финальный блок и выход
    // пайплайна отдаём перегенерированный текст, если шаг завершился успешно.
    const finalBody =
      regeneration?.status === "done" && regeneration.regeneratedText?.trim()
        ? regeneration.regeneratedText
        : gen.body;

    const result: GenerationResult = {
      title: gen.title,
      body: finalBody,
      pillar,
      format: format ?? null,
      model: gen.model,
      fallback: gen.fallback,
    };

    emit({
      type: "done",
      runId,
      title: gen.title,
      body: finalBody,
      model: gen.model,
      fallback: gen.fallback,
      status: "done",
    });

    return { id: gen.generatedPostId, anchorId, pillar, topic, format, result, validation, regeneration };
  } catch (e) {
    const message = (e as Error).message;
    emit({ type: "error", runId, step: lastStep, message });
    await updateRun(runId, { status: "failed", error: message });
    throw e;
  }
}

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
