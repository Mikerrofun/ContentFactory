// Оркестратор прогона (11 шагов):
// warmup prompt-cache → PipelineRun(promptSnapshot/source/modelProfile) → retrieve → eval → Generation
// → Validation (автономный ValidationRun, Вариант А) → Regeneration (Вариант А) → Punctuation (нефатальный)
// → Title → финализация PipelineRun(finalTitle, finalBody, durationMs, finishedAt).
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
import { maybeClearExpiredCooldowns, runDepletionAnalysis } from "@/features/depletion";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import {
  computePromptConfigHash,
  runWithPromptCache,
  warmupPromptCacheAndSnapshot,
  type PromptSnapshot,
} from "@/shared/lib/prompt-cache";
import { getModelProfile, runWithModelProfile, type ModelProfile } from "@/shared/lib/llm/model-profile-context";
import { isModelProfile } from "@/config/model-profiles";
import { buildStepCostEntry } from "@/shared/lib/costs";
import { createStepError, type PipelineErrorStep, type PipelineStepError } from "@/shared/lib/step-errors";
import { createPipelineRun, recordPipelineRunCost, updatePipelineRun, type RunSource } from "./lib/pipeline-run";
import { saveRetrievalBundle } from "./lib/persist-bundle";
import { registerActiveRun } from "./lib/zombie-guard";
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
  parentSignal?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const signal = parentSignal ? AbortSignal.any([ctrl.signal, parentSignal]) : ctrl.signal;
  try {
    return await fn(signal);
  } catch (e) {
    if (ctrl.signal.aborted && !parentSignal?.aborted) {
      throw new Error(`${name}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function checkAborted(signal: AbortSignal | undefined, step: RunStep | "run"): void {
  if (signal?.aborted) {
    throw new Error(`[${step}] Превышен общий таймаут прогона`);
  }
}

function toPipelineErrorStep(step: RunStep | "run"): PipelineErrorStep | null {
  if (step === "validation" || step === "validation_after" || step === "depletion") return null;
  if (step === "final" || step === "run") return "timeout";
  return step;
}

export function runPipeline(pillar: Pillar, deps: PipelineDeps = {}, anchorOverride?: string): Promise<PipelineOutput> {
  return runWithPromptCache(() => executePipeline(pillar, deps, anchorOverride));
}

async function executePipeline(pillar: Pillar, deps: PipelineDeps, anchorOverride?: string): Promise<PipelineOutput> {
  const startedAt = Date.now();
  const pickAnchor = deps.pickAnchor ?? pickAnchorByPillar;
  const retrieve = deps.retrieve ?? retrieveBundle;
  const makeGeneration = deps.runGeneration ?? runGeneration;
  const createRun = deps.createRun ?? createPipelineRun;
  const updateRun = deps.updateRun ?? updatePipelineRun;
  const saveBundle = deps.saveBundle ?? saveRetrievalBundle;
  const doValidation = deps.runValidation ?? runValidation;
  const doRegeneration = deps.runRegeneration ?? runRegeneration;
  const doPunctuation = deps.runPunctuation ?? runPunctuation;
  const doDepletion = deps.runDepletion ?? (!deps.createRun ? runDepletionAnalysis : null);
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const loadTitleRefs = deps.loadTitleRefs ?? loadTitleFileRefs;
  const persistTitle = deps.savePostTitle ?? ((id, title) => savePostTitle(id, title));
  const recordCost = deps.recordCost ?? recordPipelineRunCost;
  const runEval =
    deps.eval ?? ((result, trace, pipelineRunId) => evalRetrieve(result, trace, {}, { force: true, pipelineRunId }));

  const trace = true;
  const source: RunSource = deps.source ?? "dev";
  const modelProfile = deps.modelProfile ?? getModelProfile();
  const stepErrors: PipelineStepError[] = [];

  let lastStep: RunStep | "run" = "run";
  const emit = (evt: PipelineEvent): void => {
    deps.onEvent?.(evt);
  };

  // Прогрев prompt-cache до старта шагов: все 11 шагов работают на одном консистентном снимке,
  // и promptSnapshot сразу фиксируется в PipelineRun (даже если прогон упадёт на раннем шаге).
  const promptSnapshot: PromptSnapshot | null = deps.warmupPromptCache
    ? await deps.warmupPromptCache()
    : !deps.createRun
      ? await warmupPromptCacheAndSnapshot()
      : null;
  const promptConfigHash = promptSnapshot ? computePromptConfigHash(promptSnapshot) : null;

  if (!deps.createRun) {
    await maybeClearExpiredCooldowns();
  }

  const anchorId =
    anchorOverride ??
    (deps.depletionOverlay
      ? await pickAnchor(pillar, undefined, deps.depletionOverlay)
      : await pickAnchor(pillar));

  // PipelineRun до retrieval — крах оставит failed-след с source/modelProfile/promptSnapshot/promptConfigHash.
  const runId = await createRun({ pillar, anchorId, source, modelProfile, promptSnapshot, promptConfigHash });
  const unregisterActive = !deps.createRun ? registerActiveRun(runId, () => lastStep, startedAt) : () => {};
  emit({ type: "run_start", runId, mode: deps.mode ?? "exact", pillar, anchorId });

  try {
    checkAborted(deps.signal, "bundle");
    lastStep = "bundle";
    const bundle = await retrieve(
      deps.depletionOverlay
        ? { anchorId, trace, signal: deps.signal, depletionOverlay: deps.depletionOverlay }
        : { anchorId, trace, signal: deps.signal },
    );
    const topic = bundle.anchor.profile.topic;

    if (bundle.rerankError) {
      stepErrors.push(
        createStepError({
          step: "bundle",
          error: bundle.rerankError.error,
          message: bundle.rerankError.message,
          fatal: false,
          attempts: bundle.rerankError.attempts,
          model: bundle.rerankError.model,
        }),
      );
    }

    // Сохраняем slots.rerank сразу после bundle, чтобы расход не потерялся,
    // даже если eval вернёт null или упадёт до записи judge.
    if (bundle.rerankCost) {
      const rerankSlot = bundle.rerankCost;
      await recordCost(
        runId,
        "eval",
        buildStepCostEntry({
          totalCost: rerankSlot.cost,
          goodCost: rerankSlot.goodCost,
          model: rerankSlot.model,
          fallback: rerankSlot.fallback,
          attempts: rerankSlot.attempts,
          durationMs: rerankSlot.durationMs,
          slots: { rerank: rerankSlot },
        }),
      );
    }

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
    await updateRun(runId, { status: "retrieved", topic });

    // ── 2. Eval ──
    checkAborted(deps.signal, "eval");
    lastStep = "eval";
    const evalStartedAt = Date.now();
    const evaluation = await runEval(bundle, bundle.trace ?? null, runId);
    if (typeof evaluation?.cost === "number") {
      const judgeSlot = buildStepCostEntry({
        totalCost: evaluation.cost,
        goodCost: evaluation.ok ? (evaluation.goodCost ?? evaluation.cost) : 0,
        model: evaluation.judgeModel,
        fallback: evaluation.fallback ?? false,
        attempts: evaluation.attempts ?? 1,
        durationMs: evaluation.durationMs ?? Date.now() - evalStartedAt,
      });
      if (bundle.rerankCost) {
        const rerankSlot = bundle.rerankCost;
        await recordCost(
          runId,
          "eval",
          buildStepCostEntry({
            totalCost: rerankSlot.cost + judgeSlot.cost,
            goodCost: rerankSlot.goodCost + judgeSlot.goodCost,
            model: judgeSlot.model,
            fallback: Boolean(judgeSlot.fallback || rerankSlot.fallback),
            attempts: (rerankSlot.attempts ?? 0) + (judgeSlot.attempts ?? 0),
            durationMs: (rerankSlot.durationMs ?? 0) + (judgeSlot.durationMs ?? 0),
            slots: { rerank: rerankSlot, judge: judgeSlot },
          }),
        );
      } else {
        await recordCost(runId, "eval", judgeSlot);
      }
    }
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

    // Fail-fast без EvalKit: cleaner чистит бандл по заключению eval.
    const evalContext = toEvalContext(evaluation);
    if (!evalContext) {
      throw new Error(
        `eval: нет EvalKit-контекста для cleaner (ok=${evaluation?.ok ?? "null"}, error=${evaluation?.error ?? "—"})`,
      );
    }

    // ── 3..6. Generation (G1..G7) ──
    checkAborted(deps.signal, "assembled");
    lastStep = "assembled";
    const gen = await makeGeneration(
      {
        pipelineRunId: runId,
        pillar,
        anchorId,
        topic,
        description: topic ?? "",
        bundle,
        trace,
        evalContext,
      },
      {
        chat: deps.chat,
        signal: deps.signal,
        onEvent: (evt) => {
          if (evt.type === "assembled") lastStep = "cleaned";
          else if (evt.type === "cleaned") lastStep = "drafts";
          else if (evt.type === "drafts") lastStep = "judge";
          emit(evt);
        },
        onStepError: (err) => stepErrors.push(err),
        recordCost: (step, cost) => recordCost(runId, step, cost),
      },
    );

    // ── 7. Validation (автономный ValidationRun; Вариант А строгости — падение роняет PipelineRun) ──
    // Цены и детальные ошибки валидации живут ТОЛЬКО в ValidationRun (не передаём recordCost и не дублируем в PipelineRun.stepErrors).
    checkAborted(deps.signal, "validation");
    lastStep = "validation";
    let validation: import("@/features/validation/Validation/types/validation-flow.types").RunValidationOutput;
    try {
      validation = await doValidation(
        {
          text: gen.body,
          pillar,
          topic: topic ?? null,
          generatedPostId: gen.generatedPostId,
          pipelineRunId: runId,
          bundleContext: bundle.context,
        },
        {
          chat: deps.chat,
          signal: deps.signal,
          onEvent: emit,
        },
      );
    } catch (ve) {
      const message = (ve as Error).message;
      emit({ type: "validated", runId, model: null, hasPassport: false, error: message });
      throw ve;
    }
    if (validation.error) {
      throw new Error(validation.error);
    }

    // ── 8. Regeneration (Вариант А строгости — падение роняет PipelineRun, finalBody не заполняется) ──
    checkAborted(deps.signal, "regeneration");
    lastStep = "regeneration";
    let regeneration: import("@/features/regeneration/types/regeneration.types").RunRegenerationOutput | undefined;
    if (validation.summary) {
      const regenStartedAt = Date.now();
      try {
        regeneration = await doRegeneration(
          {
            pipelineRunId: runId,
            generatedPostId: gen.generatedPostId,
            pillar,
            topic: topic ?? null,
            oldText: gen.body,
            verdict: validation.verdict,
            summary: validation.summary,
            claims: validation.passport?.claims,
            bundleContext: bundle.context,
          },
          { chat: deps.chat, signal: deps.signal },
        );
      } catch (re) {
        const message = (re as Error).message;
        emit({
          type: "regenerated",
          runId,
          status: "failed",
          mode: null,
          model: null,
          hasText: false,
          error: message,
        });
        stepErrors.push(
          createStepError({
            step: "regeneration",
            error: re,
            message,
            fatal: true,
          }),
        );
        throw re;
      }

      await recordCost(
        runId,
        "regeneration",
        buildStepCostEntry({
          totalCost: regeneration.cost,
          goodCost: regeneration.status === "done" ? (regeneration.goodCost ?? regeneration.cost) : 0,
          model: regeneration.model,
          fallback: regeneration.fallback ?? false,
          attempts: regeneration.attempts,
          durationMs: regeneration.durationMs ?? Date.now() - regenStartedAt,
        }),
      );
      emit({
        type: "regenerated",
        runId,
        status: regeneration.status,
        mode: regeneration.mode,
        model: regeneration.model,
        hasText: Boolean(regeneration.regeneratedText?.trim()),
        error: regeneration.error,
      });
      if (regeneration.status === "failed") {
        const message = regeneration.error ?? "regeneration завершилась со статусом failed";
        stepErrors.push(
          createStepError({
            step: "regeneration",
            message,
            fatal: true,
            attempts: regeneration.attempts,
            model: regeneration.model,
          }),
        );
        throw new Error(message);
      }
    }

    // ── 8.5. Временная dev-диагностика: повторная валидация после перегенерации (in-memory, без БД) ──
    // Не пишем в ValidationRun и не связываем с PipelineRun (pipelineRunId=null, no-op persist/recordSubStepCost),
    // чтобы не засорять БД; результат уходит только в SSE (validation_after) для UI.
    // onEvent внутрь не передаём, чтобы Round 2 не перезатирал прогресс Round 1.
    if (
      source === "dev" &&
      deps.doubleValidate === true &&
      regeneration?.status === "done" &&
      regeneration.regeneratedText?.trim()
    ) {
      emit({
        type: "validation_after",
        runId,
        status: "started",
        model: null,
        verdict: null,
        passport: null,
        checks: [],
        summary: null,
        costs: null,
        error: null,
      });
      try {
        const round2 = await doValidation(
          {
            text: regeneration.regeneratedText,
            pillar,
            topic: topic ?? null,
            generatedPostId: null,
            pipelineRunId: null,
            targetKind: "regenerated",
            bundleContext: bundle.context,
          },
          {
            chat: deps.chat,
            signal: deps.signal,
            persistValidationRun: async () => null,
            recordSubStepCost: async () => {},
          },
        );
        emit({
          type: "validation_after",
          runId,
          status: round2.error ? "error" : "done",
          model: round2.model,
          verdict: round2.verdict,
          passport: round2.passport,
          checks: round2.checks,
          summary: round2.summary ?? null,
          costs: round2.costs ?? null,
          error: round2.error,
        });
      } catch (rve) {
        const message = (rve as Error).message;
        console.warn(`[pipeline] диагностическая валидация (validation_after) упала (не роняем прогон): ${message}`);
        emit({
          type: "validation_after",
          runId,
          status: "error",
          model: null,
          verdict: null,
          passport: null,
          checks: [],
          summary: null,
          costs: null,
          error: message,
        });
      }
    }

    const textBeforePunctuation =
      regeneration?.status === "done" && regeneration.regeneratedText?.trim()
        ? regeneration.regeneratedText
        : gen.body;

    // ── 9. Punctuation (подстраховочный шаг: при сбое не роняем пайплайн, пишем fatal=false в stepErrors) ──
    checkAborted(deps.signal, "punctuation");
    lastStep = "punctuation";
    const punctStartedAt = Date.now();
    let punctuation: import("@/features/punctuation/types/punctuation.types").RunPunctuationOutput;
    try {
      punctuation = await doPunctuation(
        {
          pipelineRunId: runId,
          pillar,
          text: textBeforePunctuation,
        },
        { chat: deps.chat, signal: deps.signal },
      );
      await recordCost(
        runId,
        "punctuation",
        buildStepCostEntry({
          totalCost: punctuation.cost,
          goodCost: punctuation.status !== "failed" ? (punctuation.goodCost ?? punctuation.cost) : 0,
          model: punctuation.model,
          fallback: punctuation.fallback ?? false,
          attempts: punctuation.attempts,
          durationMs: punctuation.durationMs ?? Date.now() - punctStartedAt,
        }),
      );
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
      if (punctuation.status === "failed") {
        const message = punctuation.error ?? "punctuation завершилась со статусом failed";
        console.warn(`[pipeline] пунктуация завершилась с ошибкой: ${message}`);
        stepErrors.push(
          createStepError({
            step: "punctuation",
            message,
            fatal: false,
            attempts: punctuation.attempts,
            model: punctuation.model,
          }),
        );
      }
    } catch (pe) {
      const message = (pe as Error).message;
      console.error(`[pipeline] пунктуация упала (используем входной текст): ${message}`);
      stepErrors.push(
        createStepError({
          step: "punctuation",
          error: pe,
          message,
          fatal: false,
        }),
      );
      punctuation = {
        punctuationRunId: null,
        status: "failed",
        correctedText: null,
        diff: null,
        errorCount: 0,
        score: null,
        durationMs: Date.now() - punctStartedAt,
        model: null,
        promptVersion: null,
        cost: 0,
        goodCost: 0,
        wastedCost: 0,
        attempts: 0,
        error: message,
      };
      emit({
        type: "punctuated",
        runId,
        status: "failed",
        score: null,
        errorCount: 0,
        durationMs: punctuation.durationMs,
        model: null,
        promptVersion: punctuation.promptVersion,
        diff: null,
        error: message,
      });
    }

    const finalBody =
      punctuation.status === "done" && punctuation.correctedText?.trim()
        ? punctuation.correctedText
        : textBeforePunctuation;

    // ── 10. Title (по finalBody, с честным onCost без двойного сложения) ──
    checkAborted(deps.signal, "title");
    lastStep = "title";
    const titleStartedAt = Date.now();
    let trackedTitleCost = 0;
    let titleAttempts = 0;
    let titleModel: string | null = null;
    let titleFallback = false;
    const addTitleCost = (c: number) => {
      if (Number.isFinite(c) && c >= 0) trackedTitleCost += c;
    };

    let titleOut: TitleOutput;
    try {
      titleOut = await withStepDeadline(
        "title",
        TITLE_STEP_TIMEOUT_MS,
        async (sig) => {
          const baseChat: ChatFn =
            deps.chat ??
            ((m) =>
              chatWithFallback(m, {
                case: "title",
                temperature: 0,
                signal: sig,
                onCost: addTitleCost,
              }));
          const trackedChat: ChatFn = async (m) => {
            titleAttempts += 1;
            const r = await baseChat(m);
            if (deps.chat) addTitleCost(r.cost ?? 0);
            if (r.model) titleModel = r.model;
            if (r.fallback) titleFallback = true;
            return r;
          };
          return makeTitle(
            {
              topic,
              pillar,
              body: finalBody,
              files: await loadTitle(),
              fileRefs: await loadTitleRefs(),
            },
            trackedChat,
          );
        },
        deps.signal,
      );
    } catch (te) {
      if (trackedTitleCost > 0) {
        await recordCost(
          runId,
          "title",
          buildStepCostEntry({
            totalCost: trackedTitleCost,
            goodCost: 0,
            model: titleModel,
            fallback: titleFallback,
            attempts: titleAttempts,
            durationMs: Date.now() - titleStartedAt,
          }),
        ).catch((ce) => {
          console.error(`[pipeline] не удалось записать частичную цену шага title: ${(ce as Error).message}`);
        });
      }
      throw te;
    }

    await persistTitle(gen.generatedPostId, titleOut.title);
    await recordCost(
      runId,
      "title",
      buildStepCostEntry({
        totalCost: Math.max(trackedTitleCost, titleOut.cost),
        goodCost: titleOut.goodCost ?? titleOut.cost,
        model: titleOut.model || titleModel,
        fallback: titleOut.fallback || titleFallback,
        attempts: titleOut.attempts ?? titleAttempts,
        durationMs: Date.now() - titleStartedAt,
      }),
    );

    // ── 11. Final → финализация PipelineRun (finalTitle + finalBody + durationMs + finishedAt) ──
    const finishedAt = new Date();
    const durationMs = Date.now() - startedAt;
    await updateRun(runId, {
      status: "generated",
      finalTitle: titleOut.title,
      finalBody,
      stepErrors: stepErrors.length > 0 ? stepErrors : null,
      durationMs,
      finishedAt,
    });

    // Пост-шаг Depletion пишется до закрытия SSE-потока; сбой не откатывает успешный PipelineRun.
    if (doDepletion) {
      try {
        const dep = await doDepletion(
          {
            pipelineRunId: runId,
            target: source === "cron" ? "cron" : "dev",
            finalBody,
            bundleChunks: bundle.chunks,
          },
          { signal: deps.signal },
        );
        emit({
          type: "depletion",
          runId,
          depletionRunId: dep.depletionRunId,
          status: dep.status,
          entriesCount: dep.entriesCount,
          error: dep.status === "failed" ? (dep.stepErrors[0]?.message ?? "depletion завершился со статусом failed") : null,
        });
      } catch (de) {
        const message = (de as Error).message;
        console.warn(`[pipeline] depletion error (не роняем прогон): ${message}`);
        emit({
          type: "depletion",
          runId,
          depletionRunId: null,
          status: "failed",
          entriesCount: 0,
          error: message,
        });
      }
    }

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

    return { id: gen.generatedPostId, anchorId, pillar, topic, result, validation, regeneration, punctuation };
  } catch (e) {
    const rawMessage = (e as Error).message;
    const isTimeoutAbort = Boolean(deps.signal?.aborted);
    const message = isTimeoutAbort ? "Превышен общий таймаут прогона" : rawMessage;
    emit({ type: "error", runId, step: lastStep, message });
    const stepPrefix = `[${lastStep}]`;
    const error = message.startsWith(stepPrefix) ? message : `${stepPrefix} ${message}`;

    // Записываем фатальную ошибку в PipelineRun.stepErrors ТОЛЬКО для собственных шагов пайплайна
    // (детали валидации живут исключительно в ValidationRun.stepErrors, без дублирования).
    if (isTimeoutAbort) {
      stepErrors.push(
        createStepError({
          step: "timeout",
          code: "timeout_step",
          message: error,
          fatal: true,
        }),
      );
    } else {
      const errStep = toPipelineErrorStep(lastStep);
      if (errStep && !stepErrors.some((se) => se.step === errStep && se.fatal)) {
        stepErrors.push(
          createStepError({
            step: errStep,
            error: e,
            message: rawMessage,
            fatal: true,
          }),
        );
      }
    }

    const finishedAt = new Date();
    const durationMs = Date.now() - startedAt;
    await updateRun(runId, {
      status: "failed",
      error,
      stepErrors: stepErrors.length > 0 ? stepErrors : null,
      durationMs,
      finishedAt,
    });
    throw e;
  } finally {
    unregisterActive();
  }
}

function readStringFlag(argv: string[], name: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const args = argv.filter((a) => !a.startsWith("--"));
  const pillarArg = (args[0] ?? "").toUpperCase() as Pillar;
  if (!["PROOF", "METHOD", "TRUST", "HUMAN"].includes(pillarArg)) {
    throw new Error(`Укажи pillar: PROOF | METHOD | TRUST | HUMAN (получено: ${args[0] ?? "—"})`);
  }
  const anchorOverride = args[1];
  const rawSource = readStringFlag(argv, "--source");
  const source: RunSource =
    rawSource === "cron" || rawSource === "calibration" || rawSource === "dev" ? rawSource : "dev";
  const rawProfile = readStringFlag(argv, "--profile");
  const profile: ModelProfile = isModelProfile(rawProfile) ? rawProfile : "base";

  const out = await runWithModelProfile(profile, () =>
    runPipeline(pillarArg, { source, modelProfile: profile }, anchorOverride),
  );
  console.log("=== generated post ===");
  console.log(`id: ${out.id}`);
  console.log(`pillar: ${out.pillar}`);
  console.log(`anchorId: ${out.anchorId}`);
  console.log(`topic: ${out.topic ?? "—"}`);
  console.log("");
  console.log(`ЗАГОЛОВОК: ${out.result.title}`);
  console.log("");
  console.log(out.result.body);
  console.log("=== meta ===");
  console.log(
    JSON.stringify(
      {
        model: out.result.model,
        fallback: out.result.fallback,
        source,
        modelProfile: profile,
      },
      null,
      2,
    ),
  );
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
