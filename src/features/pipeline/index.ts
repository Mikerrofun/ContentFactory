// Оркестратор прогона: PipelineRun → retrieve → eval → Generation → Validation → Regeneration → Punctuation → title.
import "dotenv/config";
import { prisma } from "@/features/retrieval/lib/prisma";
import { retrieveBundle } from "@/features/retrieval";
import { evalRetrieve } from "@/features/retrieval/eval";
import { runGeneration } from "@/features/generation/Generation";
import { generateTitle, loadTitleFileRefs, loadTitleFiles, TITLE_STEP_TIMEOUT_MS } from "@/features/generation/title";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import { savePostTitle } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { runValidation } from "@/features/validation/Validation";
import { runRegeneration } from "@/features/regeneration";
import { runPunctuation } from "@/features/punctuation";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { runWithPromptCache } from "@/shared/lib/prompt-cache";
import { createPipelineRun, recordPipelineRunCost, updatePipelineRun } from "./lib/pipeline-run";
import { saveRetrievalBundle } from "./lib/persist-bundle";
import { toEvalContext } from "./types";
import type { PipelineDeps, PipelineOutput, Pillar } from "./types";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { GenerationResult } from "@/features/generation/BodyGeneration/types/generation.types";
import type { TitleOutput } from "@/features/generation/title";
import type { PipelineEvent, RunStep } from "./events";

async function withStepDeadline<T>(
  name: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted) {
      throw new Error(`${name}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function runPipeline(pillar: Pillar, deps: PipelineDeps = {}, anchorOverride?: string): Promise<PipelineOutput> {
  return runWithPromptCache(() => executePipeline(pillar, deps, anchorOverride));
}

async function executePipeline(pillar: Pillar, deps: PipelineDeps, anchorOverride?: string): Promise<PipelineOutput> {
  const pickAnchor = deps.pickAnchor ?? pickAnchorByPillar;
  const retrieve = deps.retrieve ?? retrieveBundle;
  const makeGeneration = deps.runGeneration ?? runGeneration;
  const createRun = deps.createRun ?? createPipelineRun;
  const updateRun = deps.updateRun ?? updatePipelineRun;
  const saveBundle = deps.saveBundle ?? saveRetrievalBundle;
  const doValidation = deps.runValidation ?? runValidation;
  const doRegeneration = deps.runRegeneration ?? runRegeneration;
  const doPunctuation = deps.runPunctuation ?? runPunctuation;
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const loadTitleRefs = deps.loadTitleRefs ?? loadTitleFileRefs;
  const persistTitle = deps.savePostTitle ?? ((id, title) => savePostTitle(id, title));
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

    lastStep = "assembled";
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
      {
        chat: deps.chat,
        // Generation эмитит событие по завершении шага — переводим lastStep на СЛЕДУЮЩИЙ шаг,
        // чтобы падение внутри Generation писалось в error с реальным шагом, а не с "assembled".
        onEvent: (evt) => {
          if (evt.type === "assembled") lastStep = "cleaned";
          else if (evt.type === "cleaned") lastStep = "drafts";
          else if (evt.type === "drafts") lastStep = "judge";
          emit(evt);
        },
        recordCost: (step, cost) => recordCost(runId, step, cost),
      },
    );

    // Shadow-валидация после G7: аддитивно, в собственном try/catch — падение аналитика
    // (LLM/JSON/БД) никогда не теряет сгенерированный пост и не помечает прогон failed.
    let validation: import("@/features/validation/Validation/types/validation-flow.types").RunValidationOutput | undefined;
    try {
      validation = await doValidation(
        {
          text: gen.body,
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

    // Передача текста строго в памяти (без повторного чтения из БД):
    // если перегенерация отработала успешно, берём её текст, иначе остаёмся на артефакте G7.
    const textBeforePunctuation =
      regeneration?.status === "done" && regeneration.regeneratedText?.trim()
        ? regeneration.regeneratedText
        : gen.body;

    // Этап орфографии и пунктуации запускается всегда (независимо от исхода validation/regeneration).
    // Подстраховочный шаг: при любом сбое пайплайн не падает и идёт дальше с textBeforePunctuation.
    let punctuation: import("@/features/punctuation/types/punctuation.types").RunPunctuationOutput;
    try {
      punctuation = await doPunctuation(
        {
          pipelineRunId: runId,
          pillar,
          text: textBeforePunctuation,
        },
        { chat: deps.chat },
      );
      await recordCost(runId, "punctuation", punctuation.cost);
      emit({
        type: "punctuated",
        runId,
        status: punctuation.status,
        score: punctuation.score,
        errorCount: punctuation.errorCount,
        durationMs: punctuation.durationMs,
        model: punctuation.model,
        promptVersion: punctuation.promptVersion,
        diff: punctuation.diff,
        error: punctuation.error,
      });
      if (punctuation.error) {
        console.warn(`[pipeline] пунктуация завершилась с ошибкой: ${punctuation.error}`);
      }
    } catch (pe) {
      const message = (pe as Error).message;
      console.error(`[pipeline] пунктуация упала (используем входной текст): ${message}`);
      punctuation = {
        punctuationRunId: null,
        status: "failed",
        correctedText: null,
        diff: null,
        errorCount: 0,
        score: null,
        durationMs: 0,
        model: null,
        promptVersion: null,
        cost: 0,
        attempts: 0,
        error: message,
      };
      emit({
        type: "punctuated",
        runId,
        status: "failed",
        score: null,
        errorCount: 0,
        durationMs: 0,
        model: null,
        promptVersion: punctuation.promptVersion,
        diff: null,
        error: message,
      });
    }

    // Итоговый текст идёт напрямую в памяти в title, DoneEvent и выход пайплайна (в БД не дублируется).
    const finalBody =
      punctuation.status === "done" && punctuation.correctedText?.trim()
        ? punctuation.correctedText
        : textBeforePunctuation;

    // Заголовок генерируется один раз по итоговому тексту (после Validation, Regeneration и Punctuation).
    lastStep = "title";
    let trackedTitleCost = 0;
    let titleOut: TitleOutput;
    try {
      titleOut = await withStepDeadline("title", TITLE_STEP_TIMEOUT_MS, async (sig) => {
        const baseChat: ChatFn =
          deps.chat ?? ((m) => chatWithFallback(m, { case: "title", temperature: 0, signal: sig }));
        const trackedChat: ChatFn = async (m) => {
          const r = await baseChat(m);
          trackedTitleCost += r.cost ?? 0;
          return r;
        };
        return makeTitle(
          {
            topic,
            pillar,
            format: format ?? null,
            body: finalBody,
            files: await loadTitle(),
            fileRefs: await loadTitleRefs(),
          },
          trackedChat,
        );
      });
    } catch (te) {
      // Фиксируем накопленную цену неудачных попыток/таймаута до проброса в общий catch (run=failed).
      if (trackedTitleCost > 0) {
        await recordCost(runId, "title", trackedTitleCost).catch((ce) => {
          console.error(`[pipeline] не удалось записать частичную цену шага title: ${(ce as Error).message}`);
        });
      }
      throw te;
    }

    await persistTitle(gen.generatedPostId, titleOut.title);
    await recordCost(runId, "title", Math.max(trackedTitleCost, titleOut.cost));
    // Ставим status="generated" только после записи заголовка, чтобы в /compare незавершённый
    // или упавший на title прогон не отображался как готовый.
    await updateRun(runId, { status: "generated" });
    emit({
      type: "title",
      runId,
      title: titleOut.title,
      model: titleOut.model,
      files: titleOut.files,
    });

    lastStep = "final";
    const result: GenerationResult = {
      title: titleOut.title,
      body: finalBody,
      pillar,
      format: format ?? null,
      model: gen.model,
      fallback: gen.fallback,
    };

    emit({
      type: "done",
      runId,
      title: titleOut.title,
      body: finalBody,
      model: gen.model,
      fallback: gen.fallback,
      status: "done",
    });

    return { id: gen.generatedPostId, anchorId, pillar, topic, format, result, validation, regeneration, punctuation };
  } catch (e) {
    const message = (e as Error).message;
    emit({ type: "error", runId, step: lastStep, message });
    const stepPrefix = `[${lastStep}]`;
    const error = message.startsWith(stepPrefix) ? message : `${stepPrefix} ${message}`;
    await updateRun(runId, { status: "failed", error });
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
